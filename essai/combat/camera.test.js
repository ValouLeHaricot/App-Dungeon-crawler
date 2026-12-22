import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Camera, SHOTS, STAGE, shotTarget, boundsOf } from './camera.js';

const VIEW = { w: 393, h: 852 };                     // iPhone 15, facteur 3
const hero = { x: -80, y: 200, w: 60, h: 112 };
const foes = [{ x: 80, y: 120, w: 70, h: 120 }, { x: 160, y: 160, w: 60, h: 125 }, { x: 0, y: 80, w: 70, h: 120 }];
const ctx = (extra = {}) => ({ view: VIEW, hero, foes, attacker: hero, target: foes[0], ...extra });

/** La boîte des acteurs, à l'écran, est-elle dans la bande d'action (au-dessus de l'interface) ? */
function onStage(t, actors) {
  const b = boundsOf(actors);
  const sx = x => (x - t.x) * t.zoom + VIEW.w / 2, sy = y => (y - t.y) * t.zoom + VIEW.h / 2;
  return sx(b.x0) >= 0 && sx(b.x1) <= VIEW.w && sy(b.y0) >= STAGE.top * VIEW.h - 0.5 && sy(b.y1) <= STAGE.bottom * VIEW.h + 0.5;
}

test('chaque plan a un zoom entier', () => {
  for (const name of SHOTS) assert.ok(Number.isInteger(shotTarget(name, ctx()).zoom), name);
});

test('plan large : tout l\'affrontement (héros + 3 monstres) dans la bande d\'action', () => {
  const t = shotTarget('wide', ctx());
  assert.ok(onStage(t, [hero, ...foes]));
  assert.equal(t.zoom, 1);
  // Un seul monstre : tout tient encore, au plus grand zoom entier possible.
  const one = shotTarget('wide', ctx({ foes: foes.slice(0, 1) }));
  assert.ok(onStage(one, [hero, foes[0]]));
});

test('poussée : plus serrée que le plan large, l\'attaquant plus près du centre que sa cible', () => {
  const wide = shotTarget('wide', ctx()), push = shotTarget('push', ctx());
  assert.ok(push.zoom > wide.zoom);
  const dist = a => Math.abs(a.x - push.x);
  assert.ok(dist(hero) < dist(foes[0]));
  assert.ok(Math.abs((dist(hero) / (dist(hero) + dist(foes[0]))) - 0.4) < 0.01);
});

test('coup final et cri : gros plan (zoom ≥ celui de la poussée)', () => {
  const push = shotTarget('push', ctx()).zoom;
  assert.ok(shotTarget('final', ctx()).zoom > push);
  assert.ok(shotTarget('scream', ctx()).zoom >= push);
  // Le roi, plus grand, est cadré moins serré mais toujours entier.
  const king = { x: 80, y: 120, w: 120, h: 250 };
  const z = shotTarget('scream', ctx({ target: king })).zoom;
  assert.ok(Number.isInteger(z) && z <= shotTarget('scream', ctx()).zoom);
});

test('un plan atteint sa cible ; à l\'arrêt le zoom est entier, pendant le mouvement il ne l\'est pas', () => {
  const plan = name => shotTarget(name, ctx());
  const cam = new Camera({ view: VIEW, plan, random: () => 0.5 });
  assert.equal(cam.zoom, 1);
  cam.shot('push', 3);
  const zooms = [];
  for (let i = 0; i < 60 * 4; i++) {
    cam.update(1 / 60);
    zooms.push(cam.zoom);
  }
  const t = plan('push');
  assert.equal(cam.zoom, t.zoom);
  assert.deepEqual(cam.pos, { x: t.x, y: t.y });
  assert.equal(cam.moving, false);
  assert.ok(zooms.slice(0, 10).every(z => !Number.isInteger(z)), 'zoom interpolé au début du mouvement');
  // Au zoom entier, le coin de la fenêtre tombe sur un pixel de jeu entier.
  const tl = cam.topLeft;
  assert.ok(Number.isInteger(tl.x * cam.zoom) && Number.isInteger(tl.y * cam.zoom));
});

test('la caméra suit un acteur qui bouge pendant le plan', () => {
  const a = { ...hero };
  const cam = new Camera({ view: VIEW, plan: name => shotTarget(name, ctx({ hero: a, attacker: a })), random: () => 0.5 });
  cam.shot('push', 3);
  for (let i = 0; i < 240; i++) cam.update(1 / 60);
  const x0 = cam.pos.x;
  a.x += 100;
  for (let i = 0; i < 240; i++) cam.update(1 / 60);
  assert.ok(Math.abs(cam.pos.x - x0 - 60) < 0.5);   // l'attaquant pèse 60 %
});

test('tremblement : décalage entier en pixels de jeu, qui retombe à 0', () => {
  let r = 0;
  const cam = new Camera({ view: VIEW, plan: name => shotTarget(name, ctx()), random: () => ((r = (r + 0.37) % 1)) });
  cam.shake(12);
  cam.update(1 / 60);
  assert.ok(Number.isInteger(cam.offset.x) && Number.isInteger(cam.offset.y));
  assert.ok(Math.abs(cam.offset.x) + Math.abs(cam.offset.y) > 0);
  cam.shake(3, { atLeast: true });
  assert.ok(cam.shakeK > 3);
  for (let i = 0; i < 120; i++) cam.update(1 / 60);
  assert.deepEqual(cam.offset, { x: 0, y: 0 });
});

test('toScreen et toWorld sont réciproques', () => {
  const cam = new Camera({ view: VIEW, plan: name => shotTarget(name, ctx()), random: () => 0.5 });
  const s = cam.toScreen(10, 20), w = cam.toWorld(s.x, s.y);
  assert.ok(Math.abs(w.x - 10) < 1e-9 && Math.abs(w.y - 20) < 1e-9);
  assert.throws(() => cam.shot('travelling'));
});
