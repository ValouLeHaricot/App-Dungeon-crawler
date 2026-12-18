import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TILE, gridToScreen, screenToGrid, directionIndex, integerScale, drawOrder } from './iso.js';

test('aller-retour grille/écran', () => {
  for (const [gx, gy] of [[0,0],[3,7],[10,2]]) assert.deepEqual(screenToGrid(...Object.values(gridToScreen(gx, gy))), {gx, gy});
});

test('screenToGrid arrondit à la case sous le point', () => {
  // Un point à l'intérieur du losange de la case (2, 3), légèrement décentré.
  const c = gridToScreen(2, 3);
  assert.deepEqual(screenToGrid(c.x + TILE.w / 4 - 1, c.y + 1), { gx: 2, gy: 3 });
  assert.deepEqual(screenToGrid(c.x - TILE.w / 4 + 1, c.y - 1), { gx: 2, gy: 3 });
});

test('échelle entière iPhone 15 portrait', () => {
  assert.equal(integerScale(393, 852, 3), 6);           // 170*6=1020 ≤ 1179 ; 370*6=2220 ≤ 2556
});

test('échelle entière minimum 1', () => {
  assert.equal(integerScale(100, 100, 1), 1);
});

test('directions', () => {
  assert.equal(directionIndex(1, 1), 0); assert.equal(directionIndex(-1, -1), 4);
});

test('directions : sens horaire à l\'écran (k=2 gauche, k=6 droite)', () => {
  // Grille → écran : x = (gx-gy)·w/2, y = (gx+gy)·h/2.
  assert.equal(directionIndex(0, 1), 1);   // bas-gauche
  assert.equal(directionIndex(-1, 1), 2);  // gauche
  assert.equal(directionIndex(-1, 0), 3);  // haut-gauche
  assert.equal(directionIndex(0, -1), 5);  // haut-droite
  assert.equal(directionIndex(1, -1), 6);  // droite
  assert.equal(directionIndex(1, 0), 7);   // bas-droite
});

test('ordre de dessin', () => {
  const o = drawOrder([{gx:2,gy:2,layer:0},{gx:0,gy:1,layer:1},{gx:0,gy:1,layer:0}]);
  assert.deepEqual(o.map(i => [i.gx+i.gy, i.layer]), [[1,0],[1,1],[4,0]]);
});
