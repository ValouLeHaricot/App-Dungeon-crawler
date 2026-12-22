import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DESCENTE, FLOOR_OF, newRun, nextEncounter, winBattle, loseBattle, chooseSkill, offerFor, isComplete,
} from './descente.js';
import { xpToNext } from '../regles/niveaux.js';
import { SKILLS } from '../regles/data.js';
import { makeRng } from '../regles/util.js';

const MAX = 100;
const won = (hp, xp = 0, gold = 5) => ({ won: true, hp, perfects: 0, xp, gold });

test('la descente : six combats dans l’ordre de la spec, étages 0, 0, 1, 1, 1, 2', () => {
  assert.deepEqual(DESCENTE, [['ghoul'], ['skeleton'], ['ghoul', 'skeleton'], [{ id: 'jailer', elite: true }],
    ['ghoul', 'skeleton', 'ghoul'], [{ id: 'king', boss: true }]]);
  assert.deepEqual(FLOOR_OF, [0, 0, 1, 1, 1, 2]);
  let s = newRun(MAX);
  const seen = [];
  for (let e = nextEncounter(s); e; e = nextEncounter(s)) {
    seen.push([e.index, e.floorIndex, e.foes.map(f => f.id + (f.elite ? '*' : '') + (f.boss ? '!' : ''))]);
    s = winBattle(s, won(MAX), MAX).state;
  }
  assert.deepEqual(seen, [
    [0, 0, ['ghoul']], [1, 0, ['skeleton']], [2, 1, ['ghoul', 'skeleton']], [3, 1, ['jailer*']],
    [4, 1, ['ghoul', 'skeleton', 'ghoul']], [5, 2, ['king!']],
  ]);
  assert.ok(isComplete(s));
  assert.equal(nextEncounter(s), null);
});

test('ruling C9 : aucun combat ne met le roi avec deux autres créatures ; jamais plus de 3', () => {
  for (const fight of DESCENTE) {
    assert.ok(fight.length >= 1 && fight.length <= 3);
    const ids = fight.map(f => (typeof f === 'string' ? f : f.id));
    if (ids.includes('king')) assert.ok(ids.length <= 2, `roi + ${ids.length - 1}`);
  }
});

test('nextEncounter rend des créatures sous forme d’objets, sans toucher à DESCENTE', () => {
  const e = nextEncounter({ ...newRun(MAX), index: 3 });
  assert.deepEqual(e.foes, [{ id: 'jailer', elite: true }]);
  e.foes[0].id = 'x';
  assert.equal(DESCENTE[3][0].id, 'jailer');
  assert.deepEqual(nextEncounter(newRun(MAX)).foes, [{ id: 'ghoul' }]);
});

test('la vie se garde d’un combat à l’autre (sans niveau gagné)', () => {
  let s = newRun(MAX);
  s = winBattle(s, won(63, 0), MAX).state;
  assert.equal(s.hp, 63);
  assert.equal(s.index, 1);
  s = winBattle(s, won(41, 0), MAX).state;
  assert.equal(s.hp, 41);
  assert.equal(nextEncounter(s).index, 2);
});

test('un niveau gagné rend 30 % de la vie maximale, plafonné au maximum', () => {
  let r = winBattle(newRun(MAX), won(50, xpToNext(1)), MAX);
  assert.equal(r.levelsGained, 1);
  assert.equal(r.state.level, 2);
  assert.equal(r.state.xp, 0);
  assert.equal(r.state.hp, 80);
  r = winBattle(newRun(MAX), won(90, xpToNext(1) + xpToNext(2)), MAX);
  assert.equal(r.levelsGained, 2);
  assert.equal(r.state.hp, MAX);
});

test('goule seule : environ un niveau au premier combat (courbe de la tâche 1)', () => {
  const r = winBattle(newRun(MAX), won(MAX, 10), MAX);
  assert.equal(r.levelsGained, 1);
});

test('« Prière des morts » : +8 PV par rang après chaque combat, avant les niveaux, plafonné', () => {
  let s = chooseSkill(newRun(MAX), 'regen');
  s = chooseSkill(s, 'regen');
  let r = winBattle(s, won(40, 0), MAX);
  assert.equal(r.regen, 16);
  assert.equal(r.state.hp, 56);
  r = winBattle(s, won(95, 0), MAX);
  assert.equal(r.state.hp, MAX);
  assert.equal(r.regen, 16);
  assert.equal(winBattle(newRun(MAX), won(40), MAX).regen, 0);
});

test('l’or s’ajoute à celui de la descente ; la vie maximale suit la tenue du combat', () => {
  let s = newRun(MAX);
  s = winBattle(s, won(60, 0, 7), MAX).state;
  s = winBattle(s, won(60, 0, 5), 120).state;
  assert.equal(s.gold, 12);
  assert.equal(s.maxHp, 120);
});

test('compétences : une de plus par choix, rang plafonné au max ; l’offre exclut les compétences au max', () => {
  let s = newRun(MAX);
  for (let i = 0; i < 5; i++) s = chooseSkill(s, 'souffle');
  assert.equal(s.skills.souffle, SKILLS.souffle.max);
  const offer = offerFor(s, makeRng(3));
  assert.equal(offer.length, 3);
  assert.ok(!offer.includes('souffle'));
  assert.equal(new Set(offer).size, 3);
});

test('la mort remet tout à zéro : niveau 1, expérience 0, aucune compétence, vie pleine, premier combat ; l’or reste', () => {
  let s = newRun(MAX);
  s = winBattle(s, won(30, 25, 9), MAX).state;
  s = chooseSkill(s, 'fureur');
  assert.ok(s.level > 1);
  const d = loseBattle(s, 110);
  assert.deepEqual(d, { level: 1, xp: 0, hp: 110, maxHp: 110, skills: {}, index: 0, gold: 9 });
  assert.equal(nextEncounter(d).index, 0);
});

test('newRun : descente neuve (tâche 1) au premier combat, or de départ optionnel', () => {
  assert.deepEqual(newRun(MAX), { level: 1, xp: 0, hp: MAX, maxHp: MAX, skills: {}, index: 0, gold: 0 });
  assert.equal(newRun(MAX, 40).gold, 40);
});
