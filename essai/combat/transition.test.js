import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLASH, WIPE, blockFor, cellOrder, coverAt, phaseAt, covered } from './transition.js';

test('durées : flash blanc 0,15 s, volet 0,6 s', () => {
  assert.equal(FLASH, 0.15);
  assert.equal(WIPE, 0.6);
});

test('entrée : flash qui retombe, puis volet qui couvre tout ; fin à 0,75 s', () => {
  assert.deepEqual(phaseAt('enter', 0), { flash: 1, cover: 0, done: false });
  assert.equal(phaseAt('enter', FLASH * 0.45).flash, 1);   // blanc plein la première moitié
  const mid = phaseAt('enter', FLASH * 0.75);
  assert.ok(mid.flash > 0 && mid.flash < 1 && mid.cover === 0);
  const w = phaseAt('enter', FLASH + WIPE / 2);
  assert.equal(w.flash, 0);
  assert.ok(Math.abs(w.cover - 0.5) < 1e-9);
  assert.deepEqual(phaseAt('enter', FLASH + WIPE), { flash: 0, cover: 1, done: true });
});

test('sortie : le volet couvre l’écran de combat, puis se retire sur la salle (inverse)', () => {
  assert.deepEqual(phaseAt('cover', 0), { flash: 0, cover: 0, done: false });
  assert.deepEqual(phaseAt('cover', WIPE), { flash: 0, cover: 1, done: true });
  assert.deepEqual(phaseAt('uncover', 0), { flash: 0, cover: 1, done: false });
  assert.deepEqual(phaseAt('uncover', WIPE), { flash: 0, cover: 0, done: true });
});

test('damier : ordre de chaque case dans [0, 1[, rien couvert à 0, tout à 1', () => {
  assert.equal(blockFor(393), 6);
  assert.equal(blockFor(197), 3, 'au combat, même taille à l’écran');
  const cols = Math.ceil(393 / 6), rows = Math.ceil(852 / 6);
  const order = cellOrder(cols, rows);
  assert.equal(order.length, cols * rows);
  assert.ok(order.every(v => v >= 0 && v < 1));
  assert.equal(order.filter(v => covered(v, 0)).length, 0);
  assert.equal(order.filter(v => covered(v, 1)).length, cols * rows);
});

test('damier : à mi-volet, des cases voisines alternent (motif en damier) et la couverture suit l’avancée', () => {
  const cols = 66, rows = 142, order = cellOrder(cols, rows);
  let prev = -1;
  for (const p of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    const n = order.filter(v => covered(v, p)).length / order.length;
    assert.ok(n > prev);
    prev = n;
  }
  // Rangée du milieu à mi-volet : changements fréquents entre cases voisines.
  const y = rows / 2, p = coverAt(0.5);
  let flips = 0;
  for (let x = 1; x < cols; x++) if (covered(order[y * cols + x], p) !== covered(order[y * cols + x - 1], p)) flips++;
  assert.ok(flips > 4, `${flips} alternances`);
});
