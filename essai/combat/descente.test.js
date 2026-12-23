import { test } from 'node:test';
import assert from 'node:assert/strict';
import { winBattle, chooseSkill, offerFor } from './descente.js';
import { xpToNext } from '../regles/niveaux.js';
import { SKILLS } from '../regles/data.js';
import { makeRng } from '../regles/util.js';

const MAX = 100;
const RUN = { level: 1, xp: 0, hp: MAX, skills: {} };
const won = (hp, xp = 0) => ({ won: true, hp, perfects: 0, xp, gold: 5 });

test('la vie se garde d’un combat à l’autre (sans niveau gagné)', () => {
  let { run } = winBattle(RUN, won(63), MAX);
  assert.deepEqual(run, { level: 1, xp: 0, hp: 63, skills: {} });
  ({ run } = winBattle(run, won(41), MAX));
  assert.equal(run.hp, 41);
});

test('un niveau gagné rend 30 % de la vie maximale, plafonné au maximum', () => {
  let r = winBattle(RUN, won(50, xpToNext(1)), MAX);
  assert.deepEqual([r.levelsGained, r.run], [1, { level: 2, xp: 0, hp: 80, skills: {} }]);
  r = winBattle(RUN, won(90, xpToNext(1) + xpToNext(2)), MAX);
  assert.deepEqual([r.levelsGained, r.run.hp], [2, MAX]);
});

test('goule seule : un niveau au premier combat (courbe des niveaux)', () => {
  assert.equal(winBattle(RUN, won(MAX, 10), MAX).levelsGained, 1);
});

test('« Prière des morts » : +8 PV par rang après chaque combat, avant les niveaux, plafonné', () => {
  const run = chooseSkill(chooseSkill(RUN, 'regen'), 'regen');
  let r = winBattle(run, won(40), MAX);
  assert.deepEqual([r.regen, r.run.hp], [16, 56]);
  r = winBattle(run, won(95), MAX);
  assert.deepEqual([r.regen, r.run.hp], [16, MAX]);
  assert.equal(winBattle(RUN, won(40), MAX).regen, 0);
});

test('compétences : une de plus par choix, rang plafonné au max ; l’offre exclut les compétences au max', () => {
  let run = RUN;
  for (let i = 0; i < 5; i++) run = chooseSkill(run, 'souffle');
  assert.equal(run.skills.souffle, SKILLS.souffle.max);
  const offer = offerFor(run, makeRng(3));
  assert.equal(new Set(offer).size, 3);
  assert.ok(!offer.includes('souffle'));
});
