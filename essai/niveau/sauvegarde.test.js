import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSave, openSlot, repair, load, store } from './sauvegarde.js';
import { startRun, resumeRun, snapshot, enterFloor, onVictory, onDefeat, onKingFallen, grant, living, stairsOpen, statsOf, GUARD } from './partie.js';
import { takeLoot, PIECES } from './butin.js';
import { makeRng } from '../regles/util.js';

/** Stockage du navigateur, en mémoire. */
const memory = () => {
  const data = new Map();
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, String(v)); } };
};
const saveWith = more => ({ ...newSave(), ...more });
const runWith = more => ({ seed: 5, floorIndex: 1, hp: 60, level: 2, xp: 3, skills: { fer: 1 }, taken: [0, 'guard'], ...more });

test('première visite : épée rouillée de niveau 1, ni or ni partie en cours', () => {
  assert.deepEqual(newSave(), { v: 1, gold: 0, owned: ['epee_1'], levels: { epee_1: 1 }, worn: ['epee_1'], oneHanded: 'epee_1', lastFound: null, cycle: 0, run: null });
  assert.deepEqual(load(memory()), newSave());
});

test('Review Focus 1 — n’importe quoi à la place de la sauvegarde : une sauvegarde neuve', () => {
  for (const data of [null, undefined, 3, 'or', [], {}, true, { v: 99 }]) assert.deepEqual(repair(data), newSave());
  for (const raw of ['', '{', 'null', '[1]', '{"gold":']) {
    const s = memory();
    s.getItem = () => raw;
    assert.deepEqual(load(s), newSave());
  }
});

test('Review Focus 1 — sauvegarde saine : inchangée ; d’une version inconnue : ce qui se lit est gardé', () => {
  const save = saveWith({ gold: 12, owned: ['epee_1', 'casque_2'], levels: { epee_1: 2, casque_2: 5 }, worn: ['casque_2', 'epee_1'], cycle: 1, run: runWith() });
  const copy = structuredClone(save);
  assert.deepEqual(repair(save), save);
  assert.deepEqual(save, copy);
  assert.deepEqual(repair({ ...save, v: 7, nouveau: 1 }), save);
  const { cycle, run, ...old } = save;
  assert.deepEqual(repair(old), { ...save, cycle: 0, run: null });
});

test('Review Focus 1 — chaque valeur absurde est réparée, le reste est gardé', () => {
  for (const bad of [-5, NaN, Infinity, 'x', null, {}, []]) {
    const r = repair(saveWith({ gold: bad, cycle: bad, owned: ['epee_1', 'casque_1'], levels: { casque_1: bad } }));
    assert.deepEqual([r.gold, r.cycle, r.levels], [0, 0, { epee_1: 1, casque_1: 1 }], String(bad));
  }
  assert.deepEqual(repair(saveWith({ gold: 12.7, levels: { epee_1: 99 } })), saveWith({ gold: 12, levels: { epee_1: 5 } }));
  assert.ok(Number.isSafeInteger(repair(saveWith({ gold: 1e300 })).gold));
  for (const bad of [null, 3, 'epee_1', {}]) assert.deepEqual(repair(saveWith({ owned: bad, levels: bad, worn: bad })), newSave());
});

test('Review Focus 1 — cycle et niveau hors de portée : ramenés à une partie jouable, pas au maximum', () => {
  const cycle = c => repair(saveWith({ cycle: c })).cycle, run = more => repair(saveWith({ run: runWith(more) })).run;
  assert.deepEqual([0, 1, 99].map(cycle), [0, 1, 99]);
  for (const bad of [100, 999, 1e12, -1, 1.5, NaN, Infinity, '3', null]) assert.equal(cycle(bad), 0, String(bad));
  assert.deepEqual([1, 99].map(level => run({ level }).level), [1, 99]);
  for (const bad of [100, 1e12, 0, -1, 2.5, NaN, '3', null]) assert.deepEqual([run({ level: bad }).level, run({ level: bad }).xp], [1, 0], String(bad));
  // Au dernier cycle, une victoire de plus n'efface pas le compte.
  const game = startRun(saveWith({ cycle: 99 }), 1);
  enterFloor(game, 2);
  game.guardAlive = false;
  assert.deepEqual([snapshot(game).cycle, onKingFallen(game).cycle, game.cycle], [99, 99, 99]);
});

test('Review Focus 1 — pièces disparues du jeu, en double, non possédées, d’un même emplacement ; jamais sans arme', () => {
  const r = repair(saveWith({
    owned: ['casque_1', 'casque_1', 'epee_perdue', 7, null, 'casque_2'], levels: { epee_perdue: 3, casque_1: 4 },
    worn: ['epee_perdue', 'casque_1', 'casque_2', 'plastron_1', null],
  }));
  assert.deepEqual([[...r.owned].sort(), r.levels, r.worn],
    [['casque_1', 'casque_2', 'epee_1'], { casque_1: 4, casque_2: 1, epee_1: 1 }, ['casque_1', 'epee_1']]);
  // Liste des pièces abîmée, niveaux intacts : aucune pièce perdue.
  assert.deepEqual([...repair(saveWith({ owned: null, levels: { epee_1: 2, bouclier_1: 3 } })).owned].sort(), ['bouclier_1', 'epee_1']);
});

test('arme à deux mains : jamais de bouclier avec ; dernière arme à une main gardée si elle est possédée', () => {
  const owned = ['epee_1', 'hache_bucheron', 'epee_longue', 'bouclier_1'], of = more => { const r = repair(saveWith({ owned, ...more })); return [r.worn, r.oneHanded]; };
  assert.deepEqual(of({ worn: ['epee_longue', 'bouclier_1'], oneHanded: 'hache_bucheron' }), [['epee_longue'], 'hache_bucheron']);
  assert.deepEqual(of({ worn: ['bouclier_1', 'epee_longue'], oneHanded: 'hache_double' }), [['epee_longue'], 'epee_1']);
  for (const bad of [undefined, null, 3, 'epee_longue', 'casque_1', {}]) assert.deepEqual(of({ worn: ['epee_longue'], oneHanded: bad }), [['epee_longue'], 'epee_1'], String(bad));
  assert.deepEqual(of({ worn: ['hache_bucheron', 'bouclier_1'], oneHanded: 'epee_1' }), [['hache_bucheron', 'bouclier_1'], 'hache_bucheron']);
  // Aller-retour par la partie.
  const game = startRun(repair(saveWith({ owned, worn: ['epee_longue'], oneHanded: 'hache_bucheron' })), 3);
  assert.deepEqual([game.oneHanded, snapshot(game).oneHanded, snapshot(game).worn], ['hache_bucheron', 'hache_bucheron', ['epee_longue']]);
});

test('dernière pièce trouvée : gardée d’une partie à l’autre ; absente (ancienne sauvegarde), inconnue ou pas au sac : aucune', () => {
  const owned = ['epee_1', 'casque_2'], of = lastFound => repair(saveWith({ owned, lastFound })).lastFound;
  assert.equal(of('casque_2'), 'casque_2');
  for (const bad of [undefined, null, 3, '', 'epee_perdue', 'casque_1', ['casque_2'], {}, '__proto__']) assert.equal(of(bad), null, String(bad));
  const { lastFound, ...old } = saveWith({ gold: 7, owned, run: runWith() });
  assert.deepEqual(repair(old), repair(saveWith({ gold: 7, owned, run: runWith() })));
  const game = startRun(repair(saveWith({ owned, lastFound: 'casque_2' })), 3);
  assert.deepEqual([game.lastFound, snapshot(game).lastFound, onDefeat(game).lastFound], ['casque_2', 'casque_2', 'casque_2']);
  assert.equal(resumeRun(saveWith({ owned, lastFound: 'casque_2', run: runWith() })).lastFound, 'casque_2');
});

test('Review Focus 1 — partie en cours : réparée, ou oubliée si l’étage ne peut pas être refait ; le profil reste', () => {
  const run = more => repair(saveWith({ gold: 9, run: runWith(more) })).run;
  assert.deepEqual(run({}), runWith());
  for (const bad of [{ seed: 'x' }, { seed: -1 }, { seed: 1.5 }, { seed: 2 ** 32 }, { floorIndex: 3 }, { floorIndex: -1 }, { floorIndex: null }]) assert.equal(run(bad), null, JSON.stringify(bad));
  for (const bad of [3, 'x', [], {}]) assert.deepEqual(repair(saveWith({ gold: 9, run: bad })), saveWith({ gold: 9 }));
  assert.deepEqual(run({ hp: -4, level: 0, xp: 1e9, skills: { fer: 99, inconnue: 2, regen: 'x', vampire: 1.5 }, taken: ['guard', 'guard', -1, 0.5, 'x', 2] }),
    runWith({ hp: 1, level: 1, xp: 0, skills: { fer: 3, vampire: 1 }, taken: ['guard', 2] }));
  assert.deepEqual(run({ hp: null, level: null, xp: null, skills: null, taken: null }), runWith({ hp: 100, level: 1, xp: 0, skills: {}, taken: [] }));
  // Roi déjà vaincu : rien à reprendre.
  assert.equal(run({ floorIndex: 2, taken: ['guard'] }), null);
});

test('Review Focus 1 — toute sauvegarde réparée se joue', () => {
  const rng = makeRng(3), junk = [undefined, null, -1, 0, 2, 1e12, 0.5, 'epee_1', '', [], ['casque_1', 4], {}, { epee_1: 9 }, true];
  for (let i = 0; i < 400; i++) {
    const any = keys => Object.fromEntries(keys.map(k => [k, rng.pick(junk)]));
    const save = repair({ ...any(['v', 'gold', 'owned', 'levels', 'worn', 'cycle']), run: { ...runWith(), ...(i % 2 ? any(['hp', 'level', 'xp', 'skills', 'taken']) : any(['seed', 'floorIndex'])) } });
    assert.deepEqual(repair(save), save);
    const game = resumeRun(save) ?? startRun(save, 1), { maxHp, atk } = statsOf(game);
    assert.ok(game.run.hp > 0 && maxHp >= 100 && atk >= 1 && game.gold >= 0 && living(game).length);
  }
});

test('Review Focus 1 — stockage absent, interdit ou plein : le jeu continue', () => {
  const refuse = () => { throw new Error('SecurityError'); };
  const closed = { getItem: refuse, setItem: refuse };
  assert.deepEqual(load(closed), newSave());
  assert.equal(store(newSave(), closed), false);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    // Safari, cookies bloqués : lire `localStorage` lève déjà une erreur.
    for (const get of [refuse, () => undefined, () => null]) {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, get });
      assert.deepEqual(load(), newSave());
      assert.equal(store(newSave()), false);
    }
    const s = memory();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => s });
    assert.equal(store(saveWith({ gold: 4 })), true);
    assert.equal(load().gold, 4);
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  }
});

test('Review Focus 2 — aller-retour : reprise au début de l’étage, or et pièces acquis depuis gardés', () => {
  const s = memory(), game = startRun(saveWith({ gold: 30, cycle: 2 }), 77), rng = makeRng(5);
  game.run = { level: 3, xp: 4, hp: 71, skills: { regen: 1 } };
  enterFloor(game, 1);
  grant(game, ['plastron_1']);
  game.worn = ['epee_1', 'plastron_1'];
  game.floor.chests[0].open = true;
  takeLoot(game, 'chest', rng);
  onVictory(game, 0, { won: true, hp: 20, xp: 50, gold: 11 });     // combat, niveau gagné : perdus, sauf l'or
  assert.equal(store(snapshot(game), s), true);
  const save = load(s), back = resumeRun(save);
  assert.deepEqual(save, snapshot(game));
  assert.deepEqual([back.seed, back.floorIndex, back.cycle, back.run], [77, 1, 2, { level: 3, xp: 4, hp: 71, skills: { regen: 1 } }]);
  assert.deepEqual([back.gold, [...back.owned], back.levels, back.worn], [game.gold, [...game.owned], game.levels, game.worn]);
  assert.ok(back.gold >= 41 && back.owned.has('plastron_1'));
  assert.ok(back.monsters.every(m => m.alive) && !stairsOpen(back));
  // La partie reprise n'est pas liée à la sauvegarde.
  back.levels.epee_1 = 5; back.owned.add('casque_1'); back.worn.push('casque_1');
  assert.deepEqual(save, snapshot(game));
  assert.equal(resumeRun(newSave()), null);
});

test('Review Focus 3 — étage repris dix fois : chaque coffre et le gardien ne donnent qu’une fois, l’escalier reste ouvert', () => {
  const s = memory(), rng = makeRng(8);
  let game = startRun(newSave(), 11), got = 0;
  const chests = game.floor.chests.length;
  for (let i = 0; i < 10; i++) {
    const shut = game.floor.chests.find(c => !c.open);
    if (shut) { shut.open = true; got++; }
    else if (game.guardAlive) { onVictory(game, GUARD, { won: true, hp: 50, xp: 0, gold: 0 }); takeLoot(game, 'guard', rng); got++; }
    store(snapshot(game), s);
    game = resumeRun(load(s));
  }
  assert.equal(got, chests + 1);
  assert.deepEqual([game.floor.chests.every(c => c.open), stairsOpen(game), game.floor.stairs.open, living(game).some(f => f.index === GUARD)], [true, true, true, false]);
  assert.ok(game.monsters.every(m => m.alive));
  // L'étage suivant repart de zéro, dans la sauvegarde aussi.
  enterFloor(game, 1);
  assert.deepEqual([snapshot(game).run.taken, snapshot(game).run.floorIndex, stairsOpen(game)], [[], 1, false]);
});

test('les 11 pièces au niveau 5 tiennent un aller-retour', () => {
  const s = memory(), save = saveWith({ owned: [...PIECES], levels: Object.fromEntries(PIECES.map(p => [p, 5])) });
  store(save, s);
  assert.deepEqual(load(s), save);
});

// --- deux onglets --------------------------------------------------------------------------------------

/** Stockage partagé par plusieurs onglets. */
const shared = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: k => { m.delete(k); } }; };

test('deux onglets : celui qui n’a pas lu la dernière sauvegarde ne l’écrase pas', () => {
  const disk = shared(), a = openSlot(disk), b = openSlot(disk);
  a.load(); b.load();
  assert.equal(b.store({ ...newSave(), gold: 70 }), 'ok');
  assert.equal(a.stale(), true);
  assert.equal(a.store({ ...newSave(), gold: 1 }), 'stale');
  assert.equal(openSlot(disk).load().gold, 70);
  assert.equal(a.load().gold, 70);                           // relue : il peut écrire de nouveau
  assert.deepEqual([a.stale(), a.store({ ...newSave(), gold: 40 }), b.stale(), a.stale()], [false, 'ok', true, false]);
});

test('sauvegarde effacée ailleurs : l’onglet ouvert, qui a la plus récente, la récrit', () => {
  const disk = shared(), a = openSlot(disk);
  a.store({ ...newSave(), gold: 5 });
  disk.removeItem('donjon.sauvegarde');
  assert.deepEqual([a.stale(), a.store({ ...newSave(), gold: 6 }), a.load().gold], [false, 'ok', 6]);
});

test('stockage interdit ou plein : rien n’est écrit, c’est su dès le lancement', () => {
  const full = { ...shared(), setItem() { throw new Error('plein'); } }, banned = { getItem() { throw new Error('interdit'); }, setItem() { throw new Error('interdit'); } };
  for (const disk of [full, banned]) {
    const slot = openSlot(disk);
    assert.deepEqual([slot.load(), slot.works(), slot.stale(), slot.store(newSave())], [newSave(), false, false, 'failed']);
  }
  const disk = shared();
  assert.equal(openSlot(disk).works(), true);
  assert.equal(disk.getItem('donjon.essai'), null);
});
