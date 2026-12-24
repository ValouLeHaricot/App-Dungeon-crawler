import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { backdropFor, BACKDROP_NAMES, PLAIN, HERO_FEET, FOE_FEET, homeOf, gazeOf, frontOf, entranceOf, asideFor, toWorld as at, toGrid } from './arene.js';
import { wideView } from './camera.js';

const index = JSON.parse(readFileSync(new URL('../../assets/fonds/index.json', import.meta.url), 'utf8'));
/** `b` est-il, depuis `a` (grille), dans la direction du regard `g` ? */
const facing = (a, b, g) => {
  const p = at(a), q = at(b), d = Math.hypot(q.x - p.x, q.y - p.y);
  return (q.x - p.x) / d * g.x + (q.y - p.y) / d * g.y > 0.9999;
};

test('un décor par étage ; la crypte tant que celui de l’étage n’est pas livré', () => {
  const all = { crypte: {}, geoles: {}, trone: {} };
  assert.deepEqual([0, 1, 2].map(f => backdropFor(f, all)), ['crypte', 'geoles', 'trone']);
  assert.deepEqual([0, 1, 2].map(f => backdropFor(f, { crypte: {} })), ['crypte', 'crypte', 'crypte']);
  assert.deepEqual([0, 1, 2].map(f => backdropFor(f, { crypte: {}, trone: {} })), ['crypte', 'crypte', 'trone']);
  assert.deepEqual([0, 1, 2].map(f => backdropFor(f)), ['crypte', 'geoles', 'trone']);
  assert.equal(backdropFor(9, all), 'crypte');
});

test('l’index livré : crypte présente, noms connus ; sans lui, un fond uni à la même mesure', () => {
  assert.ok(index.crypte && Object.keys(index).every(n => BACKDROP_NAMES.includes(n)));
  for (const b of Object.values(index)) assert.deepEqual([b.w, b.h, b.top], [PLAIN.w, PLAIN.h, PLAIN.top]);
  assert.equal(PLAIN.fill, index.crypte.fill);
  assert.ok(PLAIN.torches.length > 0);
});

test('pieds de la maquette à ± 6 px, dans la vue de 393 × 852', () => {
  const v = wideView({ w: 393, h: 852 }, index.crypte);
  const seen = who => { const p = at(homeOf(who, 3)); return [p.x - v.x0, p.y - v.y0]; };
  const mockup = { hero: [95, 500], 0: [285, 395], 1: [215, 360], 2: [345, 358] };
  for (const [who, [x, y]] of Object.entries(mockup)) {
    const p = seen(who === 'hero' ? who : +who);
    assert.ok(Math.abs(p[0] - x) <= 6 && Math.abs(p[1] - y) <= 6, `${who} : ${p}`);
  }
  assert.throws(() => homeOf(1, 1));
});

test('face à face : la créature principale est dans la direction du regard du chevalier, et réciproquement', () => {
  const h = homeOf('hero', 1), f = homeOf(0, 1);
  assert.ok(facing(h, f, gazeOf('hero')) && facing(f, h, gazeOf(0)));
  const p = { x: 123, y: 45 }, back = at(toGrid(p));
  assert.ok(Math.abs(back.x - p.x) < 1e-9 && Math.abs(back.y - p.y) < 1e-9, 'grille ↔ écran');
});

test('place d’attaque : face à la cible, sur l’axe des regards, quel que soit le monstre', () => {
  for (const i of [0, 1, 2]) {
    const t = homeOf(i, 3), p = frontOf(t, 'hero', 1), a = at(t), b = at(p);
    assert.ok(facing(p, t, gazeOf('hero')));
    assert.ok(b.x < a.x && b.y > a.y, 'le chevalier frappe d’en bas à gauche, dessiné devant sa cible');
    assert.ok(a.x - b.x > 45 && a.x - b.x < 85, `à portée d’épée, sans recouvrir la cible (${a.x - b.x} px)`);
  }
  const h = homeOf('hero', 1), near = at(frontOf(h, 0, 1)), far = at(frontOf(h, 0, 1.3)), me = at(h);
  assert.ok(near.x > me.x && near.y < me.y, 'la créature frappe d’en haut à droite, derrière le chevalier');
  assert.ok(Math.hypot(far.x - me.x, far.y - me.y) > Math.hypot(near.x - me.x, near.y - me.y), 'une grande créature se tient plus loin');
});

test('un monstre sur la place d’attaque du chevalier s’écarte ; les autres ne bougent pas', () => {
  const moved = [];
  for (const target of [0, 1, 2]) {
    const spot = frontOf(homeOf(target, 3), 'hero', 1);
    for (const other of [0, 1, 2].filter(i => i !== target)) {
      const aside = asideFor(spot, homeOf(other, 3));
      if (!aside) continue;
      moved.push([target, other]);
      const s = at(spot), a = at(aside);
      assert.ok(Math.abs(a.x - s.x) >= 45 && Math.abs(a.y - s.y) >= 30, `il laisse la place (${a.x - s.x}, ${a.y - s.y})`);
      // Il reste à l'écran du plus étroit (360 px) et ne cache pas la cible.
      assert.ok(a.x + 20 <= wideView({ w: 360, h: 780 }, PLAIN).x0 + 360);
      assert.ok(a.y - 70 > at(homeOf(target, 3)).y);
    }
  }
  assert.deepEqual(moved, [[2, 0]]);
});

test('le chevalier entre par le bas à gauche, hors de l’écran, dans la direction de son regard', () => {
  const from = entranceOf(), home = homeOf('hero', 1);
  assert.ok(facing(from, home, gazeOf('hero')));
  for (const w of [360, 393, 440]) assert.ok(at(from).x + 30 < wideView({ w, h: 852 }, PLAIN).x0, `${w} px`);
});

test('pieds : pixels entiers du décor', () => {
  for (const p of [HERO_FEET, ...FOE_FEET]) assert.ok(Number.isInteger(p.x) && Number.isInteger(p.y));
});
