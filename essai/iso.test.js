import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TILE, gridToScreen, screenToGrid, directionIndex, gameViewport, drawOrder,
  topLeftFor, decorPlace, decorMount, placePoint, mountPoint, GAME, GAME_MIN,
  flameOverride, stickInput, stickDirection, gridDirection, moveWithCollision, followCamera,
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

test('R37 : la fenêtre de jeu remplit tout l\'écran de l\'iPhone 15 (×3 → 393 × 852)', () => {
  assert.deepEqual(gameViewport(393 * 3, 852 * 3), { scale: 3, w: 393, h: 852 });
});

test('R37 : écran non divisible : arrondi au pixel de jeu supérieur, jamais de bande noire', () => {
  const v = gameViewport(1170, 2532);                  // iPhone 13 : 390 × 844 pt, dpr 3
  assert.deepEqual(v, { scale: 3, w: 390, h: 844 });
  const odd = gameViewport(1001, 2300);
  assert.equal(odd.scale, 2);                           // 340 × 3 = 1020 > 1001
  assert.ok(odd.w * odd.scale >= 1001 && (odd.w - 1) * odd.scale < 1001);
  assert.ok(odd.h * odd.scale >= 2300 && (odd.h - 1) * odd.scale < 2300);
  assert.ok(odd.w >= GAME_MIN.w && odd.h >= GAME_MIN.h);
});

test('R37 : facteur minimum 1 sur un petit écran', () => {
  assert.deepEqual(gameViewport(100, 100), { scale: 1, w: 100, h: 100 });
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

test('fenêtre fine minimale (R26) et case du sol et des objets 160 × 80 (R35) en isométrie 2:1', () => {
  assert.deepEqual(GAME_MIN, { w: 340, h: 740 });
  assert.deepEqual(TILE, { w: 160, h: 80 });
  assert.deepEqual(gridToScreen(1, 0), { x: 80, y: 40 });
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

test('collision R36 : un objet bloque son empreinte au sol, pas toute sa case', () => {
  const props = (gx, gy) => (gx === 3 && gy === 2 ? 0.25 : false);
  let p = { gx: 2, gy: 2 };
  for (let i = 0; i < 40; i++) p = moveWithCollision(p, { gx: 0.05, gy: 0 }, props, 0.2);
  // Arrêté au bord de l'empreinte (3 − 0,25 − 0,2 = 2,55), pas au bord de la case (2,3).
  assert.ok(p.gx > 2.5 && p.gx <= 2.55 + 1e-9, `${p.gx}`);
});

test('images lentes : à 1,5 case par seconde et 10 images par seconde, arrêté au ras du mur et de l’objet, jamais au travers', () => {
  for (const [what, edge] of [[0.178, 2.622], [true, 2.3]]) {
    const props = gx => (gx === 3 ? what : false);
    for (const fps of [10, 20, 60]) {
      let p = { gx: 0.013, gy: 2 };
      for (let i = 0; i < 6 * fps; i++) p = moveWithCollision(p, { gx: 1.5 / fps, gy: 0 }, props, 0.2);
      assert.ok(p.gx <= edge + 1e-9 && p.gx > edge - 0.051, `${what}, ${fps} images/s : ${p.gx}`);
    }
  }
});

test('caméra : suit la cible en douceur, position au pixel entier', () => {
  let cam = { x: 0, y: 0 };
  cam = followCamera(cam, { x: 100, y: -50 }, 1 / 60);
  assert.ok(cam.x > 0 && cam.x < 100 && Number.isInteger(cam.px) && Number.isInteger(cam.py));
  for (let i = 0; i < 300; i++) cam = followCamera(cam, { x: 100, y: -50 }, 1 / 60);
  assert.deepEqual([cam.px, cam.py], [100, -50]);
});
