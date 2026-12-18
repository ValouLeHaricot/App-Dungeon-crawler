import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TILE, gridToScreen, screenToGrid, directionIndex, integerScale, drawOrder,
  topLeftFor, decorPlace, decorMount, placePoint, mountPoint, DENSITIES, densityFromHash, setTile,
  litFlames, flameOverride,
} from './iso.js';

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

test('ancre = coin de pixel, la même pour héros et décor, miroir compris', () => {
  // Image de 7 px de large, ancre au coin x = 3 (bord gauche du pixel 3), y = 14 (bord bas).
  assert.deepEqual(topLeftFor({ x: 100, y: 50 }, { x: 3, y: 14 }, 7), { x: 97, y: 36 });
  // En miroir, le pixel 3 devient le pixel 3 (7 − 1 − 3) : son bord droit (x = 4) est le nouveau coin.
  assert.deepEqual(topLeftFor({ x: 100, y: 50 }, { x: 3, y: 14 }, 7, true), { x: 96, y: 36 });
});

test('placement du décor lu dans l\'index, avec valeurs par défaut', () => {
  assert.deepEqual(decorPlace('mur_arriere_droit', { place: [16, 1] }), [16, 1]);
  assert.deepEqual(decorPlace('sol_dalles_a', {}), [0, TILE.h / 2]);
  assert.deepEqual(decorPlace('coffre', {}), [0, Math.round(TILE.h * 3 / 8)]);
  assert.deepEqual(decorMount({ mount: [0, -21] }), [0, -21]);
  assert.deepEqual(decorMount({}), [0, 0]);
  assert.deepEqual(placePoint({ x: 10, y: 20 }, [16, 1]), { x: 26, y: 21 });
  assert.deepEqual(placePoint({ x: 10, y: 20 }, [16, 1], true), { x: -6, y: 21 });
  assert.deepEqual(mountPoint({ x: 10, y: 20 }, [1, -21]), { x: 10 + TILE.w / 4 + 1, y: 20 - TILE.h / 4 - 21 });
  assert.deepEqual(mountPoint({ x: 10, y: 20 }, [1, -21], true), { x: 10 - TILE.w / 4 - 1, y: 20 - TILE.h / 4 - 21 });
});

test('densités : même cadrage, deux fois plus de pixels en « fin », facteurs entiers exacts sur iPhone 15', () => {
  const { gros, fin } = DENSITIES;
  assert.deepEqual([fin.game.w, fin.game.h, fin.tile.w, fin.tile.h], [2 * gros.game.w, 2 * gros.game.h, 2 * gros.tile.w, 2 * gros.tile.h]);
  for (const d of [gros, fin]) assert.equal(d.tile.w, 2 * d.tile.h);              // isométrie 2:1
  assert.equal(integerScale(393, 852, 3, gros.game), 6);
  assert.equal(integerScale(393, 852, 3, fin.game), 3);                         // 340·3 = 1020, 740·3 = 2220
});

test('densité lue dans le fragment d\'URL', () => {
  assert.equal(densityFromHash(''), 'gros');
  assert.equal(densityFromHash('#pixels=fin'), 'fin');
  assert.equal(densityFromHash('#tenue=casque_1&pixels=fin'), 'fin');
  assert.equal(densityFromHash('#pixels=enorme'), 'gros');
});

test('setTile recale toute la géométrie', () => {
  const saved = { ...TILE };
  try {
    setTile(DENSITIES.fin.tile);
    assert.deepEqual(gridToScreen(1, 0), { x: 36, y: 18 });
    assert.deepEqual(screenToGrid(36, 18), { gx: 1, gy: 0 });
  } finally {
    setTile(saved);
  }
  assert.deepEqual(gridToScreen(1, 0), { x: 18, y: 9 });
});

test('flammes éclairantes bornées : une lumière reste au héros, zéro flamme permis', () => {
  const f = n => Array.from({ length: n }, (_, i) => ({ x: i, y: 0 }));
  assert.deepEqual(litFlames(f(0), 6), { kept: [], dropped: 0 });
  assert.deepEqual(litFlames(f(2), 6).kept.length, 2);
  assert.deepEqual(litFlames(f(9), 6), { kept: f(5), dropped: 4 });
});

test('flammes forcées par le fragment d\'URL (test)', () => {
  assert.equal(flameOverride('#pixels=fin'), null);
  assert.equal(flameOverride('#flammes=0'), 0);
  assert.equal(flameOverride('#pixels=gros&flammes=9'), 9);
});
