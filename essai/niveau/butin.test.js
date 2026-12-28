import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PIECES, NAMES, lootName, rollLoot, takeLoot, equip, rarityOf, rarityColor, bonusText, changes, bagRows, handsNote, dress, LOOT_GOLD,
} from './butin.js';
import { newGame, openGame, nextRun, snapshot, maxHpOf, onVictory, GUARD } from './partie.js';
import { ITEM_FOR } from '../regles/equipement.js';
import { ENEMIES } from '../regles/data.js';
import { slotOf } from '../memoire.js';
import { STYLES, styleOf } from '../combat/styles.js';
import { makeRng } from '../regles/util.js';

const json = path => JSON.parse(readFileSync(new URL(`../../assets/${path}`, import.meta.url), 'utf8'));
const draws = (n, opts) => Array.from({ length: n }, (_, i) => rollLoot(makeRng(i + 1), { owned: start(), ...opts }));
const start = () => new Set(['epee_1']);

test('les 11 pièces : celles des planches du héros, liées à un objet, nommées, avec une icône', () => {
  assert.deepEqual([...PIECES].sort(), [...new Set(['hero', 'hero-epee2', 'hero-hache2'].flatMap(d => json(`${d}/index.json`).calques))].filter(n => n !== 'corps').sort());
  assert.deepEqual([...PIECES].sort(), Object.keys(ITEM_FOR).sort());
  assert.deepEqual(Object.keys(NAMES).sort(), [...PIECES].sort());
  assert.deepEqual(json('icones/pieces.json').names.slice(0, PIECES.length), PIECES);
});

test('fréquences sur 20 000 tirages, à 1 point près : coffre 50 %, monstre 10 %, gardien toujours', () => {
  for (const [source, chance] of [['chest', 0.5], ['monster', 0.1], ['guard', 1]]) {
    const rng = makeRng(17);
    let pieces = 0, gold = 0;
    for (let i = 0; i < 20000; i++) {
      const game = { owned: start(), levels: { epee_1: 1 }, worn: ['epee_1'], gold: 0, floorIndex: 0 }, r = takeLoot(game, source, rng);
      if (r?.piece) pieces++;
      else if (r?.gold) gold++;
    }
    assert.ok(Math.abs(pieces / 20000 - chance) <= 0.01, `${source} : ${pieces}`);
    assert.equal(gold, source === 'chest' ? 20000 - pieces : 0);      // coffre sans pièce : de l'or ; monstre : rien
  }
});

/** `finds` pièces trouvées de suite, une partie neuve, deux par étage ; appelle `each(butin, étage, dernière, possédées avant)`. */
function firstRun(rng, finds, each = () => {}) {
  const g = { owned: start(), levels: { epee_1: 1 }, worn: ['epee_1'], gold: 0, floorIndex: 0, lastFound: null };
  for (let k = 0; k < finds;) {
    g.floorIndex = Math.min(2, k >> 1);
    const last = g.lastFound, had = new Set(g.owned), loot = takeLoot(g, 'chest', rng);
    if (!loot.piece) continue;
    k++;
    each(loot, g.floorIndex, last, had);
  }
  return g;
}

test('l’Épée rouillée ne tombe jamais, d’aucune source, même au sac de personne', () => {
  for (const source of ['chest', 'guard', 'monster']) {
    const rng = makeRng(5);
    for (let i = 0; i < 20000; i++) {
      const owned = new Set(i % 2 ? PIECES : []);
      assert.notEqual(rollLoot(rng, { source, floorIndex: i % 3, owned }), 'epee_1');
    }
  }
});

test('tant qu’il manque des pièces, une trouvaille est nouvelle dans au moins deux cas sur trois, quel que soit le sac', () => {
  const others = PIECES.filter(p => p !== 'epee_1'), n = 20000;
  for (const source of ['chest', 'guard']) {
    for (let have = 0; have < others.length; have++) {
      const rng = makeRng(100 + have);
      let fresh = 0, pieces = 0;
      while (pieces < n) {
        const owned = new Set(['epee_1', ...rng.shuffle(others).slice(0, have)]), last = [...owned].at(-1);
        const piece = rollLoot(rng, { source, floorIndex: pieces % 3, owned, last });
        if (!piece) continue;
        pieces++;
        if (!owned.has(piece)) fresh++;
      }
      assert.ok(fresh / n >= 2 / 3 - 0.005, `${source}, ${have} pièces : ${fresh / n}`);
      if (have === 0) assert.equal(fresh, n);
    }
  }
});

test('jamais deux fois de suite la même pièce ; d’une partie à l’autre et page rechargée comprises', () => {
  const rng = makeRng(9);
  let g = newGame(3), last = null, finds = 0;
  for (let i = 0; i < 20000; i++) {
    const loot = takeLoot(g, rng.pick(['chest', 'monster', 'guard']), rng);
    if (loot?.piece) {
      assert.notEqual(loot.piece, last, `trouvaille ${finds}`);
      last = loot.piece;
      finds++;
      if (g.levels[last] === 5) g.levels[last] = 1;          // qu'il en reste toujours à trouver
    }
    if (i % 7 === 0) nextRun(g);
    if (i % 11 === 0) g = openGame(JSON.parse(JSON.stringify(snapshot(g))), i);
  }
  assert.ok(finds > 5000);
});

test('gardien, une seule pièce encore sous le niveau 5 et c’est la dernière trouvée : il la donne quand même', () => {
  const levels = Object.fromEntries(PIECES.map(p => [p, p === 'casque_2' ? 2 : 5]));
  for (let seed = 1; seed < 200; seed++) assert.equal(rollLoot(makeRng(seed), { source: 'guard', floorIndex: 0, levels, owned: new Set(PIECES), last: 'casque_2' }), 'casque_2');
});

test('première partie, 6 trouvailles, 20 000 fois : 5 pièces nouvelles en moyenne, 3 au moins dans 99 % des cas', () => {
  const rng = makeRng(21), counts = [], epics = [0, 0, 0], n = 20000;
  for (let i = 0; i < n; i++) {
    const g = firstRun(rng, 6, ({ piece }, floor) => { if (rarityOf(piece) === 'epique') epics[floor] += 1 / (2 * n); });
    counts.push(g.owned.size - 1);
  }
  counts.sort((a, b) => a - b);
  assert.ok(counts.reduce((a, b) => a + b) / n >= 5, `${counts.reduce((a, b) => a + b) / n}`);
  assert.ok(counts[n / 100] >= 3, `${counts[n / 100]}`);
  assert.ok(epics[0] < 0.13 && epics[0] < epics[1] && epics[1] < epics[2], `${epics}`);
});

test('raretés épuisées : les épiques ne se multiplient pas tant qu’il manque une pièce plus commune', () => {
  const rares = PIECES.filter(p => rarityOf(p) === 'rare'), n = 20000;
  for (const have of [rares.slice(1), rares, PIECES.filter(p => rarityOf(p) === 'commun')]) {
    for (const [floorIndex, weight] of [0.10, 0.17, 0.24].entries()) {
      const rng = makeRng(31), owned = new Set(['epee_1', ...have]);
      let epics = 0;
      for (let i = 0; i < n; i++) if (rarityOf(rollLoot(rng, { source: 'guard', floorIndex, owned, last: have[0] })) === 'epique') epics++;
      assert.ok(Math.abs(epics / n - weight) < 0.015, `${have} étage ${floorIndex} : ${epics / n}`);
    }
  }
});

test('raretés : 60 / 30 / 10 à l’étage 0, plus de rares et d’épiques à chaque étage', () => {
  const share = floorIndex => {
    const n = { commun: 0, rare: 0, epique: 0 };
    for (const p of draws(4000, { source: 'guard', floorIndex })) n[rarityOf(p)] += 1 / 4000;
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

test('Review Focus 3 — deux mains : une telle arme retire le bouclier, le bouclier remet la dernière arme à une main', () => {
  for (const two of ['epee_longue', 'hache_double']) {
    assert.deepEqual(equip(['epee_1', 'bouclier_1', 'casque_1'], two), ['casque_1', two]);
    assert.deepEqual(equip([two, 'casque_1'], 'bouclier_1', 'hache_bucheron'), ['casque_1', 'bouclier_1', 'hache_bucheron']);
    assert.deepEqual(equip([two], 'bouclier_1'), ['bouclier_1', 'epee_1']);
    assert.deepEqual(equip([two], 'epee_1'), ['epee_1']);
  }
  assert.deepEqual(equip(['epee_longue'], 'hache_double'), ['hache_double']);
  assert.deepEqual(equip(['hache_bucheron'], 'bouclier_1', 'epee_1'), ['hache_bucheron', 'bouclier_1']);
  // Au hasard, dans tous les sens : jamais un bouclier avec une arme à deux mains, et l'arme à une main revient.
  const rng = makeRng(8), g = newGame(1);
  let last = 'epee_1';
  for (let i = 0; i < 3000; i++) {
    const piece = rng.pick(PIECES), had = g.worn;
    dress(g, equip(g.worn, piece, g.oneHanded));
    const weapon = g.worn.find(n => slotOf(n) === 'epee'), shield = g.worn.includes('bouclier_1');
    assert.ok(weapon && !(shield && ['epee_longue', 'hache_double'].includes(weapon)));
    if (piece === 'bouclier_1' && !had.includes(piece)) assert.ok(shield && weapon === last, `${had} → ${g.worn}`);
    if (['epee_1', 'hache_bucheron'].includes(weapon)) last = weapon;
    assert.equal(g.oneHanded, last);
  }
});

test('bouclier trouvé, arme à deux mains en main : il va au sac, l’arme reste', () => {
  let found = 0;
  for (let seed = 1; seed < 400; seed++) {
    const g = newGame(1);
    g.owned.add('hache_double');
    dress(g, ['hache_double']);
    const r = takeLoot(g, 'guard', makeRng(seed));
    if (r.piece !== 'bouclier_1') continue;
    found++;
    assert.deepEqual([r.worn, g.worn, g.owned.has('bouclier_1')], [false, ['hache_double'], true]);
  }
  assert.ok(found > 0);
});

test('le sac dit d’avance ce que devient l’autre main, et l’écart compte les deux effets', () => {
  const plain = t => t.replaceAll('\u00a0', ' '), texts = (...a) => changes(...a).map(c => plain(c.text));
  assert.equal(handsNote(['epee_1', 'bouclier_1'], 'epee_longue'), 'À deux mains : retire le bouclier');
  assert.equal(handsNote(['epee_1'], 'hache_double'), 'À deux mains');
  assert.equal(handsNote(['epee_longue'], 'bouclier_1', 'hache_bucheron'), 'Reprend la Hache de bûcheron');
  for (const [worn, piece] of [[['epee_1'], 'bouclier_1'], [['epee_longue'], 'epee_longue'], [['epee_longue'], 'epee_1'], [['epee_longue'], 'casque_1']]) assert.equal(handsNote(worn, piece, 'epee_1'), '', piece);
  assert.deepEqual(texts(['epee_1', 'bouclier_1'], 'hache_double'), ['−42 % blocage']);
  assert.deepEqual(texts(['hache_double'], 'bouclier_1', {}, 'hache_bucheron'), ['+42 % blocage']);
  // Dans les rangées : l'arme gardée est celle de la partie.
  const g = newGame(1);
  g.owned = new Set(PIECES);
  dress(g, ['hache_bucheron']);
  dress(g, ['epee_longue']);
  const shield = bagRows(g)[3].pieces[0];
  assert.deepEqual([shield.note, shield.changes], ['Reprend la Hache de bûcheron', []]);
});

test('d’un style à l’autre : ce que fait le style, jamais un écart de dégâts ; dans un même style, les pourcentages', () => {
  const plain = t => t.replaceAll('\u00a0', ' '), all = ['epee_1', 'hache_bucheron', 'epee_longue', 'hache_double'];
  for (const worn of [['epee_1', 'bouclier_1'], ['hache_bucheron'], ['epee_longue'], ['hache_double']]) {
    const g = newGame(1);
    g.owned = new Set(PIECES);
    dress(g, worn);
    for (const p of bagRows(g)[2].pieces) {
      const said = plain([p.bonus, ...p.changes.map(c => c.text)].join(' ; ')), same = STYLES[styleOf([p.piece])] === STYLES[styleOf(worn)];
      assert.equal(/dégâts/i.test(said), same, `${worn} → ${p.piece} : ${said}`);
      if (!same) assert.ok(p.bonus.startsWith(STYLES[styleOf([p.piece])].says), said);
    }
  }
  const g = newGame(1), cell = p => bagRows(g)[2].pieces.find(q => q.piece === p);
  g.owned = new Set(all);
  dress(g, ['epee_longue']);
  assert.deepEqual([cell('hache_double').bonus, cell('hache_double').changes], ['2 coups puissants, le lourd sur tous, garde faible', []]);
  assert.equal(cell('hache_bucheron').bonus, 'À une main, étourdit parfois');
  dress(g, ['epee_1']);
  assert.equal(cell('epee_longue').bonus, '3 coups rapides, parade parfaite : riposte, brûle l’ennemi');
  // Dans un même style : l'écart de dégâts, quand la pièce ne le dit pas déjà.
  assert.deepEqual(changes(['hache_bucheron'], 'epee_1').map(c => plain(c.text)), ['−11 % dégâts']);
});

test('trouvaille : pièce nouvelle au niveau 1, portée si l’emplacement est vide, sinon au sac ; sans soigner', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const g = newGame(1), rng = makeRng(seed);
    g.run.hp = 40;
    while (g.owned.size < PIECES.length) {
      const before = [...g.worn], had = new Set(g.owned), r = takeLoot(g, 'guard', rng);
      if (!r.piece || had.has(r.piece)) { assert.deepEqual(g.worn, before); continue; }
      const empty = !before.some(n => slotOf(n) === slotOf(r.piece));
      assert.deepEqual(r, { piece: r.piece, level: 1, levelUp: false, worn: empty, gold: 0 });
      assert.ok(g.owned.has(r.piece) && g.levels[r.piece] === 1);
      assert.deepEqual(g.worn, empty ? [...before, r.piece] : before);
      assert.equal(g.run.hp, 40);
    }
  }
});

test('pièce déjà possédée : un niveau de plus, jusqu’à 5 ; au-delà, de l’or', () => {
  const g = newGame(1), rng = makeRng(2);
  g.owned = new Set(PIECES);
  g.levels = Object.fromEntries(PIECES.map(p => [p, 1]));
  let ups = 0, gold = 0;
  for (let i = 0; i < 2000; i++) {
    const levels = { ...g.levels }, r = takeLoot(g, 'guard', rng);
    if (r.piece) {
      ups++;
      assert.deepEqual(r, { piece: r.piece, level: levels[r.piece] + 1, levelUp: true, worn: g.worn.includes(r.piece), gold: 0 });
      assert.deepEqual(g.levels, { ...levels, [r.piece]: r.level });
      assert.ok(r.level <= 5);
    } else {
      assert.ok(r.gold > 0);
      assert.deepEqual(g.levels, levels);
      gold += r.gold;
    }
  }
  assert.deepEqual([ups, g.gold, g.owned.size, g.levels.epee_1], [4 * (PIECES.length - 1), gold, PIECES.length, 1]);
});

test('gardien : toujours une pièce qui peut encore progresser ; de l’or seulement quand toutes celles qui tombent sont au niveau 5', () => {
  const commons = PIECES.filter(p => rarityOf(p) === 'commun'), all = Object.fromEntries(PIECES.map(p => [p, 1]));
  const maxed = names => ({ ...all, ...Object.fromEntries(names.map(p => [p, 5])) });
  const draw = (levels, seed, source = 'guard') => takeLoot({ owned: new Set(PIECES), levels: { ...levels }, worn: ['epee_1'], gold: 0, floorIndex: 0 }, source, makeRng(seed));
  assert.equal(commons.length, 3);
  for (const full of [['epee_1'], commons, PIECES.filter(p => p !== 'casque_1')]) {
    for (let seed = 1; seed <= 1000; seed++) {
      const r = draw(maxed(full), seed);
      assert.ok(r.piece && !full.includes(r.piece) && r.level === 2 && r.gold === 0, `${full} ${seed}`);
    }
  }
  for (let seed = 1; seed <= 100; seed++) assert.ok(draw(maxed(PIECES), seed).gold > 0);
  // Coffre et monstre : une pièce déjà au niveau 5 peut sortir, elle donne de l'or.
  const share = levels => Array.from({ length: 4000 }, (_, i) => draw(levels, i + 1, 'chest')).filter(r => r.piece).length / 4000;
  assert.ok(share(maxed(commons)) < 0.25 && share(all) > 0.45);
  // L'Épée rouillée ne compte pas : restée au niveau 1, elle ne promet rien.
  for (let seed = 1; seed <= 100; seed++) assert.ok(draw({ ...maxed(PIECES), epee_1: 1 }, seed).gold > 0);
});

test('nom d’une trouvaille : le niveau est dit quand il monte', () => {
  assert.equal(lootName({ piece: 'casque_1', level: 3, levelUp: true }), 'Heaume à plumet, niveau 3');
  assert.equal(lootName({ piece: 'casque_1', level: 1, levelUp: false }), 'Heaume à plumet');
});

test('or : coffre et gardien, comme un ou deux monstres ; un monstre, un peu, une fois sur dix', () => {
  const g = newGame(1);
  g.owned = new Set(PIECES);
  g.levels = Object.fromEntries(PIECES.map(p => [p, 5]));
  let given = 0;
  for (const [floorIndex, k] of [[0, 1], [2, 1.6]]) {
    g.floorIndex = floorIndex;
    for (let seed = 1; seed < 300; seed++) {
      const before = g.gold, r = takeLoot(g, seed % 2 ? 'chest' : 'guard', makeRng(seed));
      assert.ok(r.piece === null && r.gold >= Math.round(20 * k) && r.gold <= Math.round(30 * k), `${r.gold}`);
      assert.equal(g.gold, before + r.gold);
      const small = takeLoot(g, 'monster', makeRng(seed));
      if (small) { given++; assert.ok(small.piece === null && small.gold >= Math.round(5 * k) && small.gold <= Math.round(10 * k)); }
    }
  }
  assert.ok(given > 30 && given < 95, `${given}`);
  assert.ok(LOOT_GOLD.chest[0] > ENEMIES.skeleton.gold[1] && LOOT_GOLD.chest[1] < ENEMIES.jailer.gold[1] && LOOT_GOLD.monster[1] < LOOT_GOLD.chest[0]);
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

test('niveaux : bonus et écarts du sac au niveau de chaque pièce', () => {
  assert.deepEqual([bonusText('casque_1', 2), bonusText('plastron_templier', 5), bonusText('epee_longue', 3)].map(t => t.replaceAll('\u00a0', ' ')),
    ['+2 % de temps par geste', '+62 vie, 9 % d’armure', 'Dégâts ×1,7, brûle l’ennemi']);
  const g = newGame(1), cell = p => bagRows(g).flatMap(r => r.pieces).find(q => q.piece === p);
  g.owned = new Set(['epee_1', 'plastron_2', 'plastron_templier']);
  Object.assign(g, { levels: { epee_1: 1, plastron_2: 5, plastron_templier: 1 }, worn: ['epee_1', 'plastron_templier'] });
  assert.equal(cell('plastron_2').bonus.replaceAll('\u00a0', ' '), '+52 vie');
  assert.deepEqual(cell('plastron_2').changes.map(c => c.text.replaceAll('\u00a0', ' ')), ['+22 vie', '−5 % armure']);
  g.worn = ['epee_1', 'plastron_2'];
  assert.equal(maxHpOf(g), 152);
});

test('écart avec la pièce portée, dans les deux sens ; torse nu compris (+1 souffle)', () => {
  const texts = (worn, p) => changes(worn, p).map(c => [c.text.replaceAll('\u00a0', ' '), c.better]);
  assert.deepEqual(texts(['epee_1'], 'plastron_2'), [['+20 vie', true], ['−1 souffle', false]]);
  assert.deepEqual(texts(['epee_1', 'plastron_1'], 'plastron_templier'), [['−15 vie', false], ['−5 % armure', false]]);
  assert.deepEqual(texts(['hache_bucheron'], 'epee_1'), [['−11 % dégâts', false]]);
  assert.deepEqual(texts(['epee_1'], 'epee_1'), []);
});

test('le sac ne répète pas le bonus dans l’écart ; il montre ce que le bonus ne dit pas', () => {
  const g = newGame(1), shown = p => bagRows(g).flatMap(r => r.pieces).find(q => q.piece === p).changes.map(c => c.text.replaceAll('\u00a0', ' '));
  g.owned = new Set(PIECES);
  assert.deepEqual(['casque_2', 'plastron_2', 'epee_longue', 'bouclier_1'].map(shown), [[], ['−1 souffle'], [], []]);
  g.worn = ['epee_longue', 'casque_2', 'plastron_1'];
  assert.deepEqual(['casque_capuche', 'plastron_2', 'hache_double'].map(shown), [['−10 vie', '+4 % temps'], ['−25 vie', '−10 % armure'], []]);
});

test('noms d’après l’image (N27) ; couleur des raretés lisible (contraste ≥ 4,5), pièce portée comprise', () => {
  assert.deepEqual([NAMES.casque_1, NAMES.casque_2], ['Heaume à plumet', 'Chapel de fer']);
  const lum = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  for (const p of PIECES) for (const back of ['#15141f', '#2e1a19']) assert.ok((lum(rarityColor(p)) + 0.05) / (lum(back) + 0.05) >= 4.5, `${p} ${back}`);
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
