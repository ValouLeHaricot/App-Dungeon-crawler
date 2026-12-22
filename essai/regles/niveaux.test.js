import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xpFor, xpToNext, gainXp, newDescent } from './niveaux.js';

test('courbe : environ un niveau par combat au début', () => {
  let s = newDescent(100);
  ({ state: s } = gainXp(s, xpFor('ghoul', {}))); assert.equal(s.level, 2);
  ({ state: s } = gainXp(s, xpFor('skeleton', {}))); assert.equal(s.level, 3);
  assert.ok(xpToNext(10) > xpToNext(2));
});

test('niveau gagné : +30 % de vie max, plafonnée', () => {
  const { state } = gainXp({ level: 1, xp: 0, hp: 40, maxHp: 100 }, xpToNext(1));
  assert.equal(state.hp, 70);
  assert.equal(gainXp({ level: 1, xp: 0, hp: 95, maxHp: 100 }, xpToNext(1)).state.hp, 100);
});

test('plusieurs niveaux d\'un coup', () => {
  assert.equal(gainXp(newDescent(100), xpToNext(1) + xpToNext(2)).levelsGained, 2);
});

test('expérience : base par ennemi, élite ×2, boss ×4', () => {
  assert.deepEqual(['ghoul', 'skeleton', 'jailer', 'king'].map((id) => xpFor(id)), [10, 12, 14, 20]);
  assert.equal(xpFor('jailer', { elite: true }), 28);
  assert.equal(xpFor('king', { boss: true }), 80);
});

test('le surplus d\'expérience est gardé, l\'état reçu n\'est pas modifié', () => {
  const before = { ...newDescent(100), skills: { fer: 1 } };
  const { state, levelsGained } = gainXp(before, xpToNext(1) + 3);
  assert.equal(levelsGained, 1);
  assert.equal(state.xp, 3);
  assert.deepEqual(state.skills, { fer: 1 });
  assert.equal(before.level, 1);
  assert.equal(before.xp, 0);
});

test('nouvelle descente : tout repart à zéro, vie pleine', () => {
  assert.deepEqual(newDescent(120), { level: 1, xp: 0, hp: 120, maxHp: 120, skills: {} });
});
