import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  newGame, openGame, beginRun, toCamp, startRun, nextRun, snapshot, statsOf, enterFloor, onVictory, onDefeat, onKingFallen, stairsOpen, isOver, living, foeAt, settle, maxHpOf, grant, restHero,
  nearbyTypes, opponentsOf, AtlasBudget, GUARD, SPAWN_CALM, LAST_FLOOR,
} from './partie.js';
import { generateFloor, isBlocked } from './etage.js';
import { stepMonster, sees } from '../monstre.js';
import { GPU_BUDGET, textureBytes, heaviestOutfit, slotOf } from '../memoire.js';
import { xpToNext } from '../regles/niveaux.js';
import { newSave } from './sauvegarde.js';
import { visibility } from './brouillard.js';

const won = (hp, xp = 0, gold = 5) => ({ won: true, hp, perfects: 0, xp, gold });
const shut = floor => { const b = isBlocked(floor); return (x, y) => (x === floor.stairs.gx && y === floor.stairs.gy) || b(x, y); };
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 1);

test('nouvelle partie : étage 0, niveau 1, épée rouillée seule, torse nu, vie pleine, gardien vivant', () => {
  const g = newGame(42);
  assert.deepEqual([g.floorIndex, g.run, g.gold, [...g.owned], g.worn, g.guardAlive],
    [0, { level: 1, xp: 0, hp: 100, skills: {} }, 0, ['epee_1'], ['epee_1'], true]);
  assert.deepEqual(g.floor, generateFloor(42, 0));
  assert.equal(g.monsters.length, g.floor.monsters.length);
  g.monsters.forEach((m, i) => {
    assert.ok(m.alive);
    assert.deepEqual(m.encounter, g.floor.monsters[i].encounter);
    assert.equal(m.id, m.encounter.foes[0].id);
  });
  assert.equal(living(g).length, g.monsters.length + 1);
  assert.equal(foeAt(g, GUARD).id, 'jailer');
  assert.deepEqual([foeAt(g, GUARD).ai.gx, foeAt(g, GUARD).ai.gy], [g.floor.guard.gx, g.floor.guard.gy]);
});

test('étages : même graine de partie → mêmes étages ; roi au dernier', () => {
  const g = newGame(9);
  enterFloor(g, 2);
  assert.deepEqual(g.floor, generateFloor(9, 2));
  assert.equal(foeAt(g, GUARD).id, 'king');
  assert.equal(LAST_FLOOR, 2);
  enterFloor(g, 1, 77);
  assert.deepEqual(g.floor, generateFloor(77, 1));
});

test('l\'escalier reste fermé tant que le gardien vit, et s\'ouvre à sa mort', () => {
  const g = newGame(3);
  onVictory(g, 0, won(80));
  assert.deepEqual([stairsOpen(g), !!g.floor.stairs.open, g.monsters[0].alive], [false, false, false]);
  const r = onVictory(g, GUARD, won(70));
  assert.deepEqual([stairsOpen(g), g.floor.stairs.open, isOver(g), r.levelsGained], [true, true, false, 0]);
  assert.ok(!living(g).some(f => f.index === GUARD));
  enterFloor(g, 1);
  assert.deepEqual([stairsOpen(g), !!g.floor.stairs.open], [false, false]);
});

test('victoire : seul le monstre combattu disparaît ; les autres gardent leur place, calmes 2,5 s', () => {
  const g = newGame(3), before = g.monsters.map(m => ({ ...m.ai }));
  g.monsters[1].ai = { ...g.monsters[1].ai, mode: 'chase', contact: true, calm: 0 };
  onVictory(g, 0, won(80));
  assert.equal(living(g).length, g.monsters.length);
  for (const { ai } of living(g)) { assert.ok(ai.calm >= SPAWN_CALM); assert.equal(ai.contact, false); }
  g.monsters.forEach((m, i) => assert.deepEqual([m.ai.gx, m.ai.gy, m.alive], [before[i].gx, before[i].gy, i !== 0]));
});

test('vie gardée d\'un combat à l\'autre, +30 % par niveau gagné, « Prière des morts », or', () => {
  const g = newGame(3);
  let r = onVictory(g, 0, won(63, 0, 7));
  assert.deepEqual([g.run.hp, g.gold, r.levelsGained, r.regen], [63, 7, 0, 0]);
  r = onVictory(g, 1, won(40, xpToNext(1), 5));
  assert.deepEqual([g.run.hp, g.run.level, g.run.xp, g.gold, r.levelsGained], [70, 2, 0, 12, 1]);
  g.run.skills = { regen: 2 };
  r = onVictory(g, 2, won(50));
  assert.deepEqual([g.run.hp, r.regen], [66, 16]);
  r = onVictory(g, GUARD, won(95, xpToNext(2)));
  assert.equal(g.run.hp, maxHpOf(g));
  // La vie passe d'un étage au suivant.
  g.run.hp = 31;
  enterFloor(g, 1);
  assert.deepEqual([g.run.hp, g.run.level], [31, 3]);
});

test('Review Focus 4 — mort au 3e étage : étage 0, tout à zéro ; or et pièces gardés, tenue valide', () => {
  const g = newGame(5);
  enterFloor(g, 2);
  grant(g, ['casque_1', 'plastron_1']);
  Object.assign(g, { gold: 88, worn: ['epee_1', 'casque_1', 'casque_2', 'hache_double', 'plastron_1'], run: { level: 6, xp: 3, hp: 4, skills: { fer: 2 } } });
  const old = g.seed, save = onDefeat(g);
  assert.deepEqual([save.run, save.gold, save.cycle, snapshot(g)], [null, 88, 0, save]);      // écran de mort : la partie est déjà finie
  nextRun(g);
  assert.equal(g.floorIndex, 0);
  assert.notEqual(g.seed, old);
  assert.ok(Number.isInteger(g.seed) && g.seed >= 0 && g.seed < 2 ** 32);
  assert.deepEqual(g.floor, generateFloor(g.seed, 0));
  assert.deepEqual(g.worn, ['epee_1', 'casque_1', 'plastron_1']);                  // pas possédés : ôtés
  assert.equal(new Set(g.worn.map(slotOf)).size, g.worn.length);
  assert.deepEqual([g.gold, [...g.owned].sort()], [88, ['casque_1', 'epee_1', 'plastron_1']]);
  assert.deepEqual(g.run, { level: 1, xp: 0, hp: maxHpOf(g), skills: {} });
  assert.equal(maxHpOf(g), 145);
  assert.ok(g.guardAlive && g.monsters.every(m => m.alive));
  // Deux pièces du même emplacement, toutes deux possédées : une seule reste.
  grant(g, ['casque_2']);
  g.worn = ['casque_1', 'casque_2'];
  nextRun(g);
  assert.deepEqual(g.worn, ['casque_1', 'epee_1']);       // et jamais sans arme
});

test('la graine de la partie suivante est reproductible', () => {
  const a = newGame(5), b = newGame(5);
  nextRun(a); nextRun(b);
  assert.equal(a.seed, b.seed);
});

test('roi vaincu : partie finie, puis nouvelle partie qui garde or et pièces', () => {
  const g = newGame(5);
  enterFloor(g, 2);
  onVictory(g, GUARD, won(12, 80, 150));
  assert.ok(isOver(g));
  grant(g, ['epee_longue']);
  // Page fermée dès le coup final : la victoire compte déjà.
  const early = snapshot(g), save = onKingFallen(g);
  assert.deepEqual([early, save.cycle, save.run], [save, 1, null]);
  assert.deepEqual([onKingFallen(g).cycle, snapshot(g).cycle], [1, 1]);
  nextRun(g);
  assert.deepEqual([g.floorIndex, g.gold, g.run.level, isOver(g), g.owned.has('epee_longue'), g.cycle], [0, 150, 1, false, true, 1]);
  assert.equal(snapshot(g).run.floorIndex, 0);
  onDefeat(g);
  nextRun(g);
  assert.equal(g.cycle, 1);                                // une mort ne change pas de cycle
});

test('nouvelle partie depuis une sauvegarde : niveaux et cycle repris, vie pleine de la tenue ; la sauvegarde reste intacte', () => {
  const save = { ...newSave(), gold: 7, owned: ['epee_1', 'plastron_2'], levels: { epee_1: 3, plastron_2: 2 }, worn: ['epee_1', 'plastron_2'], cycle: 2 };
  const copy = structuredClone(save), g = startRun(save, 4);
  assert.deepEqual([g.gold, g.cycle, g.levels, g.run, maxHpOf(g), g.seed], [7, 2, save.levels, { level: 1, xp: 0, hp: 128, skills: {} }, 128, 4]);
  assert.ok(Math.abs(statsOf(g).atk - 1.16) < 1e-9);
  grant(g, ['casque_1', 'epee_1']);
  assert.deepEqual(g.levels, { epee_1: 3, plastron_2: 2, casque_1: 1 });
  assert.deepEqual(save, copy);
});

test('Review Focus 2 — à l\'arrivée, aucun monstre ne voit le chevalier ni ne l\'engage pendant 2,5 s', () => {
  for (const seed of SEEDS) {
    for (const i of [0, 1, 2]) {
      const g = newGame(seed);
      enterFloor(g, i);
      const blocked = shut(g.floor);
      for (const f of living(g)) {
        let ai = f.ai;
        assert.ok(!sees(ai, g.floor.start, blocked), `graine ${seed}, étage ${i}`);
        for (let t = 0; t < 2.45; t += 0.05) {
          ai = stepMonster(ai, g.floor.start, 0.05, blocked);
          assert.ok(ai.mode === 'patrol' && !ai.contact);
        }
      }
    }
  }
});

test('le gardien reste à sa place, immobile, et engage par la même règle de vue', () => {
  const g = newGame(11), blocked = shut(g.floor), { gx, gy } = g.floor.guard;
  let ai = foeAt(g, GUARD).ai;
  for (let t = 0; t < 6; t += 0.05) ai = stepMonster(ai, g.floor.start, 0.05, blocked);
  assert.deepEqual([ai.gx, ai.gy, ai.anim, ai.mode], [gx, gy, 'idle', 'patrol']);
  const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => ({ gx: gx + x, gy: gy + y })).find(p => !blocked(p.gx, p.gy));
  ai = stepMonster(ai, near, 0.05, blocked);
  assert.equal(ai.mode, 'chase');
});

test('après un combat : le chevalier reste où il est, sauf si un monstre voisin le verrait', () => {
  const g = newGame(3), blocked = shut(g.floor), foe = g.monsters[1].ai;
  assert.equal(settle(g, g.floor.start, blocked), false);
  // Au bout de la ronde du monstre 1 : il le verrait → retour au départ, où personne ne le voit.
  assert.equal(settle(g, { gx: foe.gx, gy: foe.gy }, blocked), true);
  // Un poursuivant arrivé jusqu'au départ retourne à sa ronde.
  g.monsters[1].ai = { ...foe, gx: g.floor.start.gx + 0.8, gy: g.floor.start.gy };
  assert.equal(settle(g, g.floor.start, blocked), true);
  assert.ok(living(g).every(f => !sees(f.ai, g.floor.start, blocked)));
  assert.ok(g.monsters[1].ai.calm >= SPAWN_CALM);
});

// --- mémoire ----------------------------------------------------------------------------------------

const ASSETS = new URL('../../assets/', import.meta.url);
const pngBytes = path => { const b = readFileSync(new URL(path, ASSETS)); return textureBytes(b.readUInt32BE(16), b.readUInt32BE(20)); };
const json = path => JSON.parse(readFileSync(new URL(path, ASSETS), 'utf8'));
const heroBytes = heaviestOutfit(Object.fromEntries(json('hero/index.json').calques.map(n => [n, pngBytes(`hero/${n}.png`)]))).bytes
  + Object.keys(json('decor/index.json')).reduce((s, n) => s + pngBytes(`decor/${n}.png`), 0) + textureBytes(393, 852) + textureBytes(210, 201);
const SIZES = Object.fromEntries(['ghoul', 'skeleton', 'jailer', 'king'].map(id => [id, pngBytes(`monstres/${id}/exploration/corps.png`)]));

test('AtlasBudget : refuse ce qui dépasserait 120 Mo avec le chevalier, le plus proche d\'abord', () => {
  const MB = 2 ** 20;
  // Planches d'avant (couleur + profondeur) : le roi, la goule et le squelette ne tiennent pas ensemble.
  const budget = new AtlasBudget({ ghoul: 14.3 * MB, skeleton: 16.8 * MB, king: 47.3 * MB });
  assert.deepEqual(budget.want(['king', 'skeleton', 'ghoul'], 54 * MB), ['king', 'skeleton']);
  assert.deepEqual(budget.want(['ghoul', 'skeleton', 'king'], 54 * MB), ['ghoul', 'skeleton']);
  assert.deepEqual(budget.want(['king'], 80 * MB), []);
  assert.deepEqual(budget.want([], 54 * MB), []);
});

test('Review Focus 3 — marche de l\'entrée à la salle du roi : < 120 Mo, rien de refusé, tout ce qui est en vue est chargé d\'avance', () => {
  const budget = new AtlasBudget(SIZES);
  let peak = 0, big = 0;
  for (const seed of SEEDS) {
    for (const i of [1, 2]) {
      const g = newGame(seed);
      enterFloor(g, i);
      const f = g.floor, blocked = shut(f);
      // Chaque case de l'étage, dans l'ordre d'un parcours : planches en place après chaque pas.
      let loaded = [];
      const queue = [f.start], seen = new Set([`${f.start.gx},${f.start.gy}`]);
      for (const c of queue) {
        const near = nearbyTypes(g, c, []), lit = visibility(f, c);
        const kept = budget.want(nearbyTypes(g, c, loaded), heroBytes);
        assert.ok(near.every(t => kept.includes(t)), `refusé : ${near} → ${kept}`);
        loaded = kept;
        peak = Math.max(peak, heroBytes + kept.reduce((s, t) => s + SIZES[t], 0));
        for (const m of living(g)) if (lit.has(`${m.ai.gx},${m.ai.gy}`)) assert.ok(near.includes(m.id), `${m.id} en vue, pas chargé`);
        // Gros monstre : seulement près de sa salle.
        const guard = foeAt(g, GUARD);
        if (near.includes(guard.id)) big++;
        for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const n = { gx: c.gx + x, gy: c.gy + y }, k = `${n.gx},${n.gy}`;
          if (!seen.has(k) && !blocked(n.gx, n.gy)) { seen.add(k); queue.push(n); }
        }
      }
      assert.ok(!nearbyTypes(g, f.start, []).includes(foeAt(g, GUARD).id), 'gros monstre chargé dès l\'entrée');
    }
  }
  assert.ok(big > 0 && peak < GPU_BUDGET, `${(peak / 2 ** 20).toFixed(1)} Mo`);
});

test('nearbyTypes : à 10 cases au plus, le plus proche d\'abord ; une planche chargée reste jusqu\'à 13 cases ; un poursuivant toujours', () => {
  const g = newGame(3);
  g.monsters = g.monsters.slice(0, 2);
  const at = (m, gx, gy, more = {}) => { m.ai = { ...m.ai, gx, gy, ...more }; };
  const hero = { ...g.floor.start }, [a, b] = g.monsters;
  Object.assign(a, { id: 'ghoul' }); Object.assign(b, { id: 'skeleton' });
  at(a, hero.gx + 9.9, hero.gy); at(b, hero.gx, hero.gy + 5);
  assert.deepEqual(nearbyTypes(g, hero, []), ['skeleton', 'ghoul']);
  at(a, hero.gx + 11, hero.gy);
  assert.deepEqual(nearbyTypes(g, hero, []), ['skeleton']);
  assert.deepEqual(nearbyTypes(g, hero, ['ghoul']), ['skeleton', 'ghoul']);
  at(a, hero.gx + 14, hero.gy);
  assert.deepEqual(nearbyTypes(g, hero, ['ghoul']), ['skeleton']);
  b.alive = false;
  assert.deepEqual(nearbyTypes(g, hero, ['skeleton']), []);
  // Le gardien sorti de sa salle à la poursuite du chevalier garde sa planche.
  g.guard.ai = { ...g.guard.ai, gx: hero.gx + 4, gy: hero.gy, mode: 'chase' };
  assert.deepEqual(nearbyTypes(g, hero, []), ['jailer']);
});

test('restHero : vie pleine, jamais au-dessus du maximum de la tenue', () => {
  const g = newGame(1);
  grant(g, ['plastron_2']);
  g.worn = ['epee_1', 'plastron_2'];
  restHero(g);
  assert.equal(g.run.hp, 120);
});

test('espèces à préparer pour un combat : toutes celles des rencontres menées par l’espèce, vivantes', () => {
  const g = newGame(3), enc = (...ids) => ({ foes: ids.map(id => ({ id })), floorIndex: 0 });
  g.monsters = [
    { id: 'ghoul', ai: {}, encounter: enc('ghoul', 'skeleton'), alive: true },
    { id: 'ghoul', ai: {}, encounter: enc('ghoul', 'king'), alive: false },
    { id: 'skeleton', ai: {}, encounter: enc('skeleton'), alive: true },
  ];
  assert.deepEqual(opponentsOf(g, 'ghoul'), ['ghoul', 'skeleton']);
  assert.deepEqual(opponentsOf(g, 'jailer'), ['jailer']);
  assert.deepEqual(opponentsOf(g, 'king'), []);
});

// --- au camp ------------------------------------------------------------------------------------------

test('au lancement sans partie : la première attend au camp, hors de la sauvegarde ; elle commence vie pleine de la tenue du moment', () => {
  const g = openGame({ ...newSave(), gold: 9, owned: ['epee_1', 'plastron_2'] }, 4);
  assert.deepEqual([g.waiting, g.seed, g.floorIndex, snapshot(g).run, snapshot(g).gold], [true, 4, 0, null, 9]);
  g.worn = ['epee_1', 'plastron_2'];                       // habillé au camp
  beginRun(g);
  assert.deepEqual([g.waiting, g.run.hp, snapshot(g).run], [false, 120, { seed: 4, floorIndex: 0, hp: 120, level: 1, xp: 0, skills: {}, taken: [] }]);
  assert.deepEqual(g.floor, generateFloor(4, 0));
});

test('au lancement avec une partie en cours : elle reprend telle quelle, sans soin', () => {
  const g = newGame(8);
  Object.assign(g.run, { hp: 31, level: 3 });
  enterFloor(g, 1);
  const save = snapshot(g), back = openGame(save, 99);
  assert.ok(!back.waiting);
  assert.deepEqual([back.seed, back.floorIndex, snapshot(back)], [8, 1, save]);
  beginRun(back);
  assert.deepEqual(snapshot(back), save);
});

test('retour au camp après la mort : partie suivante prête, rien dans la sauvegarde avant de redescendre', () => {
  const g = newGame(5);
  g.gold = 40;
  const save = onDefeat(g);
  toCamp(g);
  assert.deepEqual([g.waiting, g.floorIndex, g.ended, snapshot(g)], [true, 0, false, save]);
  beginRun(g);
  assert.equal(snapshot(g).run.seed, g.seed);
  assert.notEqual(g.seed, 5);
});
