import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFloor } from './etage.js';
import { visibility, exitCells, Fog, DIM } from './brouillard.js';

const k = (gx, gy) => `${gx},${gy}`;
const roomCells = r => {
  const out = [];
  for (let gy = r.y; gy < r.y + r.h; gy++) for (let gx = r.x; gx < r.x + r.w; gx++) out.push(k(gx, gy));
  return out.sort();
};

/** Étage dessiné : '#' vide, '.' sol ; `rooms` et `corridors` donnés. */
function drawn(rows, rooms, corridors) {
  return { w: rows[0].length, h: rows.length, floor: Uint8Array.from(rows.join(''), c => (c === '.' ? 1 : 0)), rooms, corridors };
}
// Deux salles 4 × 4 séparées par un mur d'une case, reliées par un couloir coudé en bas.
const BEND = drawn([
  '###########',
  '#....#....#',
  '#....#....#',
  '#....#....#',
  '#....#....#',
  '#.######.##',
  '#.######.##',
  '#........##',
  '###########',
], [{ x: 1, y: 1, w: 4, h: 4 }, { x: 6, y: 1, w: 4, h: 4 }],
[[[1, 5], [1, 6], [1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7], [7, 7], [8, 7], [8, 6], [8, 5]]]);

test('dans une salle : toutes ses cases, et rien d\'autre', () => {
  for (const seed of [1, 2, 3]) {
    const floor = generateFloor(seed, 0);
    for (const r of floor.rooms) {
      for (const pos of [{ gx: r.x, gy: r.y }, { gx: r.x + r.w - 1 + 0.29, gy: r.y + r.h - 1 - 0.4 }]) {
        assert.deepEqual([...visibility(floor, pos)].sort(), roomCells(r));
      }
    }
  }
});

test('en couloir : 4 cases au plus, en ligne de vue, jamais à travers un mur', () => {
  const v = visibility(BEND, { gx: 1, gy: 6 });
  assert.ok(v.has(k(1, 6)) && v.has(k(1, 5)) && v.has(k(1, 7)) && v.has(k(1, 2)), 'tout droit, salle comprise');
  assert.ok(!v.has(k(1, 1)), 'pas au-delà de 4 cases');
  assert.ok(!v.has(k(5, 7)) && !v.has(k(4, 7)), 'le coude cache la suite du couloir');
  const low = visibility(BEND, { gx: 4, gy: 7 });
  assert.ok(low.has(k(8, 7)) && !low.has(k(8, 6)));
  for (const c of roomCells(BEND.rooms[0])) assert.ok(!low.has(c), `la salle du dessus est derrière un mur (${c})`);
});

test('en couloir, sur des étages générés : que du sol, à 4 cases au plus', () => {
  for (const seed of [1, 2, 3, 4]) {
    const floor = generateFloor(seed, 1);
    for (const [gx, gy] of floor.corridors.flat()) {
      const v = visibility(floor, { gx, gy });
      assert.ok(v.has(k(gx, gy)));
      for (const c of v) {
        const [x, y] = c.split(',').map(Number);
        assert.equal(floor.floor[y * floor.w + x], 1);
        assert.ok(Math.hypot(x - gx, y - gy) <= 4);
      }
    }
  }
});

test('sorties : depuis une salle, les 2 premières cases de ses couloirs ; rien depuis un couloir', () => {
  assert.deepEqual([...exitCells(BEND, { gx: 2, gy: 2 })].sort(), ['1,5', '1,6']);
  assert.deepEqual([...exitCells(BEND, { gx: 8, gy: 3 })].sort(), ['8,5', '8,6']);
  assert.equal(exitCells(BEND, { gx: 1, gy: 5 }).size, 0);
  const fog = new Fog();
  fog.update(visibility(BEND, { gx: 2, gy: 2 }), exitCells(BEND, { gx: 2, gy: 2 }));
  assert.deepEqual([fog.shade(1, 4), fog.shade(1, 5), fog.shade(1, 6), fog.shade(1, 7)], [1, 0.45, 0.45, 0]);
});

test('brouillard : noir avant d\'être vu, éclairé en vue, 0,45 une fois quitté', () => {
  const fog = new Fog();
  assert.equal(fog.shade(1, 1), 0);
  fog.update(visibility(BEND, { gx: 2, gy: 2 }));
  assert.equal(fog.shade(1, 1), 1);
  assert.equal(fog.shade(6, 1), 0);
  fog.update(visibility(BEND, { gx: 4, gy: 7 }));
  assert.equal(DIM, 0.45);
  assert.equal(fog.shade(1, 1), 0.45);
  assert.equal(fog.shade(5, 7), 1);
  assert.equal(fog.shade(0, 0), 0);
  assert.ok(fog.seen.has('1,1') && fog.seen.has('5,7'));
  fog.update(visibility(BEND, { gx: 2, gy: 2 }));
  assert.equal(fog.shade(1, 1), 1);
});
