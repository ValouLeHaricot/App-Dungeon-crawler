import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TILE, gridToScreen, screenToGrid, directionIndex, integerScale, drawOrder,
  topLeftFor, decorPlace, decorMount, placePoint, mountPoint, GAME,
  litFlames, flameOverride, stickInput, stickDirection, gridDirection, moveWithCollision, followCamera,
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
  assert.equal(integerScale(393, 852, 3), 3);           // 340·3 = 1020 ≤ 1179 ; 740·3 = 2220 ≤ 2556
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

test('fenêtre fine (R26) et case du décor ×3 (R27 puis R33 : ×1,5) en isométrie 2:1', () => {
  assert.deepEqual(GAME, { w: 340, h: 740 });
  assert.deepEqual(TILE, { w: 216, h: 108 });
  assert.deepEqual(gridToScreen(1, 0), { x: 108, y: 54 });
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

test('joystick : zone morte, puis vitesse proportionnelle jusqu\'au rayon max', () => {
  assert.equal(stickInput(6, 5).amount, 0);                       // < 10 px
  const half = stickInput(35, 0);
  assert.equal(half.amount, 0.5);
  assert.deepEqual([half.x, half.y], [1, 0]);
  assert.equal(stickInput(0, 200).amount, 1);                      // borné au rayon max
});

test('joystick : direction du doigt à l\'écran → direction de sprite la plus proche (R3)', () => {
  assert.equal(stickDirection(0, 1), 0);       // vers le bas de l'écran : face caméra
  assert.equal(stickDirection(-1, 0), 2);      // gauche
  assert.equal(stickDirection(0, -1), 4);      // haut : de dos
  assert.equal(stickDirection(1, 0), 6);       // droite
  // Diagonale écran vers le bas à droite (arête de case, +gx) : k = 7.
  const s = gridToScreen(1, 0);
  assert.equal(stickDirection(s.x, s.y), 7);
  // La marche dans la direction choisie va bien dans le sens du doigt à l'écran.
  for (const [x, y] of [[1, 0.2], [-0.3, 1], [-1, -0.6], [0.4, -1]]) {
    const g = gridDirection(stickDirection(x, y)), m = gridToScreen(g.gx, g.gy);
    assert.ok(m.x * x + m.y * y > 0.8 * Math.hypot(m.x, m.y) * Math.hypot(x, y), `${x},${y}`);
  }
});

test('collision : bloqué par une case pleine, glisse le long du mur', () => {
  const wall = (gx, gy) => gx < 0 || gy < 0 || gx > 5 || gy > 5 || (gx === 3 && gy === 2);
  // Droit dans la case bloquée : arrêté devant (rayon 0,25 : x ≤ 2,25).
  let p = { gx: 2, gy: 2 };
  for (let i = 0; i < 20; i++) p = moveWithCollision(p, { gx: 0.05, gy: 0 }, wall);
  assert.ok(p.gx <= 2.25 + 1e-9 && p.gx > 2.2, `${p.gx}`);
  // En diagonale contre le mur du fond (gy < 0) : glisse le long en x.
  p = { gx: 2, gy: 0.3 };
  for (let i = 0; i < 20; i++) p = moveWithCollision(p, { gx: 0.04, gy: -0.04 }, wall);
  assert.ok(p.gy >= -0.25 - 1e-9 && p.gy < -0.2, `${p.gy}`);
  assert.ok(p.gx > 2.7, `glisse en x : ${p.gx}`);
});

test('caméra : suit la cible en douceur, position au pixel entier', () => {
  let cam = { x: 0, y: 0 };
  cam = followCamera(cam, { x: 100, y: -50 }, 1 / 60);
  assert.ok(cam.x > 0 && cam.x < 100 && Number.isInteger(cam.px) && Number.isInteger(cam.py));
  for (let i = 0; i < 300; i++) cam = followCamera(cam, { x: 100, y: -50 }, 1 / 60);
  assert.deepEqual([cam.px, cam.py], [100, -50]);
});
