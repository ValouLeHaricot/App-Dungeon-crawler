import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PIECES, NAMES, rollLoot, takeLoot, equip, rarityOf, bonusText, changes, bagRows, LOOT_GOLD,
} from './butin.js';
import { newGame, maxHpOf, onVictory, GUARD } from './partie.js';
import { ITEM_FOR } from '../regles/equipement.js';
import { ENEMIES } from '../regles/data.js';
import { slotOf } from '../memoire.js';
import { makeRng } from '../regles/util.js';

const json = path => JSON.parse(readFileSync(new URL(`../../assets/${path}`, import.meta.url), 'utf8'));
const draws = (n, opts) => Array.from({ length: n }, (_, i) => rollLoot(makeRng(i + 1), opts));
const start = () => new Set(['epee_1']);

test('les 11 pièces : celles des planches du héros, liées à un objet, nommées, avec une icône', () => {
  assert.deepEqual([...PIECES].sort(), json('hero/index.json').calques.filter(n => n !== 'corps').sort());
  assert.deepEqual([...PIECES].sort(), Object.keys(ITEM_FOR).sort());
  assert.deepEqual(Object.keys(NAMES).sort(), [...PIECES].sort());
  assert.deepEqual(json('icones/pieces.json').names.slice(0, PIECES.length), PIECES);
});

test('coffre et gardien : toujours une pièce nouvelle ; monstre : environ une fois sur quatre', () => {
  for (const source of ['chest', 'guard']) {
    for (const p of draws(300, { owned: start(), source, floorIndex: 0 })) assert.ok(PIECES.includes(p) && p !== 'epee_1');
  }
  const found = draws(2000, { owned: start(), source: 'monster', floorIndex: 0 }).filter(Boolean).length / 2000;
  assert.ok(found > 0.21 && found < 0.29, `${found}`);
});

test('jamais de doublon : les coffres donnent les 10 pièces manquantes, puis plus rien', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const rng = makeRng(seed), owned = start();
    for (let i = 1; i < PIECES.length; i++) {
      const p = rollLoot(rng, { owned, source: 'chest', floorIndex: 0 });
      assert.ok(p && !owned.has(p));
      owned.add(p);
    }
    for (const source of ['chest', 'guard', 'monster']) assert.equal(rollLoot(rng, { owned, source, floorIndex: 2 }), null);
  }
});

test('raretés : 60 / 30 / 10 à l’étage 0, plus de rares et d’épiques à chaque étage', () => {
  const share = floorIndex => {
    const n = { commun: 0, rare: 0, epique: 0 };
    for (const p of draws(4000, { owned: new Set(), source: 'chest', floorIndex })) n[rarityOf(p)] += 1 / 4000;
    return n;
  };
  const [a, b, c] = [0, 1, 2].map(share);
  assert.ok(Math.abs(a.commun - 0.6) < 0.03 && Math.abs(a.rare - 0.3) < 0.03 && Math.abs(a.epique - 0.1) < 0.02, JSON.stringify(a));
  assert.ok(a.rare < b.rare && b.rare < c.rare && a.epique < b.epique && b.epique < c.epique, JSON.stringify([a, b, c]));
});

test('équiper : une pièce par emplacement, retoucher retire, jamais sans arme', () => {
  assert.deepEqual(equip(['epee_1'], 'casque_1'), ['epee_1', 'casque_1']);
  assert.deepEqual(equip(['casque_1', 'epee_1'], 'casque_2'), ['epee_1', 'casque_2']);
  assert.deepEqual(equip(['casque_1', 'epee_1'], 'casque_1'), ['epee_1']);
  assert.deepEqual(equip(['casque_1', 'epee_1'], 'hache_double'), ['casque_1', 'hache_double']);
  assert.deepEqual(equip(['epee_1'], 'epee_1'), ['epee_1']);
  const rng = makeRng(4);
  let worn = ['epee_1'];
  for (let i = 0; i < 500; i++) {
    worn = equip(worn, rng.pick(PIECES));
    const slots = worn.map(slotOf);
    assert.equal(new Set(slots).size, slots.length);
    assert.ok(slots.includes('epee'));
  }
});

test('trouvaille : portée si l’emplacement est vide, sinon au sac ; sans soigner', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const g = newGame(1), rng = makeRng(seed);
    g.run.hp = 40;
    while (g.owned.size < PIECES.length) {
      const before = [...g.worn], r = takeLoot(g, 'chest', rng), empty = !before.some(n => slotOf(n) === slotOf(r.piece));
      assert.ok(g.owned.has(r.piece));
      assert.equal(r.gold, 0);
      assert.equal(r.worn, empty);
      assert.deepEqual(g.worn, empty ? [...before, r.piece] : before);
      assert.equal(g.run.hp, 40);
    }
  }
});

test('tout possédé : coffre et gardien donnent de l’or, comme un ou deux monstres ; un monstre, rien', () => {
  const g = newGame(1);
  g.owned = new Set(PIECES);
  for (const [floorIndex, k] of [[0, 1], [2, 1.6]]) {
    g.floorIndex = floorIndex;
    for (let seed = 1; seed < 100; seed++) {
      const before = g.gold, r = takeLoot(g, seed % 2 ? 'chest' : 'guard', makeRng(seed));
      assert.ok(r.piece === null && r.gold >= Math.round(LOOT_GOLD[0] * k) && r.gold <= Math.round(LOOT_GOLD[1] * k), `${r.gold}`);
      assert.equal(g.gold, before + r.gold);
      assert.equal(takeLoot(g, 'monster', makeRng(seed)), null);
    }
  }
  assert.ok(LOOT_GOLD[0] > ENEMIES.skeleton.gold[1] && LOOT_GOLD[1] < ENEMIES.jailer.gold[1]);
});

test('changer d’armure : la vie ne monte jamais, et un aller-retour ne coûte rien', () => {
  const g = newGame(1);
  g.owned = new Set(PIECES);
  g.worn = equip(g.worn, 'plastron_1');
  assert.deepEqual([g.run.hp, maxHpOf(g)], [100, 145]);
  g.run.hp = 130;
  g.worn = equip(g.worn, 'plastron_1');
  assert.equal(Math.min(g.run.hp, maxHpOf(g)), 100);
  g.worn = equip(g.worn, 'plastron_1');
  assert.equal(Math.min(g.run.hp, maxHpOf(g)), 130);
  // Un combat gagné sans l'armure ramène la vie à ce qu'elle était dans ce combat.
  g.worn = equip(g.worn, 'plastron_1');
  onVictory(g, GUARD, { won: true, hp: 90, xp: 0, gold: 0 });
  g.worn = equip(g.worn, 'plastron_1');
  assert.equal(g.run.hp, 90);
});

test('bonus en français, tirés de l’objet lié', () => {
  assert.deepEqual(['plastron_templier', 'epee_longue', 'bouclier_1', 'casque_1', 'epee_1'].map(p => bonusText(p).replaceAll('\u00a0', ' ')),
    ['+30 vie, 5 % d’armure', 'Dégâts ×1,35, brûle l’ennemi', 'Bloque 42 %', 'Aucun bonus', 'Dégâts ×1']);
  for (const p of PIECES) assert.ok(!/undefined|NaN/.test(bonusText(p)), p);
});

test('écart avec la pièce portée, dans les deux sens ; torse nu compris (+1 souffle)', () => {
  const texts = (worn, p) => changes(worn, p).map(c => [c.text.replaceAll('\u00a0', ' '), c.better]);
  assert.deepEqual(texts(['epee_1'], 'plastron_2'), [['+20 vie', true], ['−1 souffle', false]]);
  assert.deepEqual(texts(['epee_1', 'plastron_1'], 'plastron_templier'), [['−15 vie', false], ['−5 % armure', false]]);
  assert.deepEqual(texts(['epee_longue'], 'epee_1'), [['−26 % dégâts', false]]);
  assert.deepEqual(texts(['epee_1'], 'epee_1'), []);
});

test('rangées du sac : 4 emplacements dans l’ordre, pièces possédées seulement', () => {
  const g = newGame(1);
  assert.deepEqual(bagRows(g).map(r => [r.slot, r.pieces.map(p => p.piece)]), [['casque', []], ['plastron', []], ['epee', ['epee_1']], ['bouclier', []]]);
  g.owned = new Set(PIECES);
  const rows = bagRows(g);
  assert.deepEqual(rows.map(r => r.pieces.length), [3, 3, 4, 1]);
  const [rusty, long] = rows[2].pieces;
  assert.deepEqual([rusty.worn, long.worn, long.name, long.rarity], [true, false, 'Épée longue', 'epique']);
});
