import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARENA, HERO_CELL, FOE_CELLS, cellToGrid, homeOf, dirOf, frontOf, arenaDecor, FOOT_WIDTH } from './arene.js';
import { directionIndex, gridToScreen } from '../iso.js';

test('arène : sol de 5 × 5 cases, murs du fond, arche et 2 torches', () => {
  const pieces = arenaDecor();
  const floor = pieces.filter(p => p.group === 'floor' && !p.deco);
  assert.equal(ARENA, 5);
  assert.equal(floor.length, 25);
  assert.deepEqual(new Set(floor.map(p => `${p.gx},${p.gy}`)).size, 25);
  assert.ok(floor.every(p => p.gx >= 0 && p.gx < 5 && p.gy >= 0 && p.gy < 5));
  const back = pieces.filter(p => p.group === 'back');
  assert.equal(back.filter(p => p.name === 'arche_grille').length, 1);
  // Les deux variantes de mur à torche cuite (R20).
  assert.equal(back.filter(p => p.name === 'mur_arriere_droit' || p.name === 'mur_arriere_droit_b').length, 2);
  assert.ok(back.some(p => p.name === 'mur_arriere_coin'));
});

test('chevalier à la case (1, 3), k = 5 ; monstres aux cases (3, 1), (4, 2), (2, 0), k = 1', () => {
  assert.deepEqual(HERO_CELL, [1, 3]);
  assert.deepEqual(FOE_CELLS, [[3, 1], [4, 2], [2, 0]]);
  assert.deepEqual(homeOf('hero', 3), cellToGrid(1, 3));
  for (let i = 0; i < 3; i++) assert.deepEqual(homeOf(i, 3), cellToGrid(...FOE_CELLS[i]));
  assert.equal(dirOf('hero'), 5);
  assert.equal(dirOf(0), 1);
});

test('diagonale Pokémon : chevalier en bas à gauche, monstres en haut à droite, face à face', () => {
  const h = homeOf('hero', 1), f = homeOf(0, 1);
  const hs = gridToScreen(h.gx, h.gy), fs = gridToScreen(f.gx, f.gy);
  assert.ok(fs.x > hs.x && fs.y < hs.y, 'le monstre est en haut à droite du chevalier');
  // Sur la grille, le monstre est exactement dans la direction du regard du chevalier, et réciproquement.
  assert.equal(directionIndex(f.gx - h.gx, f.gy - h.gy), dirOf('hero'));
  assert.equal(directionIndex(h.gx - f.gx, h.gy - f.gy), dirOf(0));
  // Tout le monde sur le sol de l'arène.
  for (const a of ['hero', 0, 1, 2]) {
    const p = homeOf(a, 3);
    assert.ok(p.gx >= 0 && p.gx <= ARENA - 1 && p.gy >= 0 && p.gy <= ARENA - 1, `${a} hors de l'arène`);
  }
});

test('3 monstres sans chevauchement (sur la grille et à l\'écran)', () => {
  const ps = [0, 1, 2].map(i => homeOf(i, 3));
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      assert.ok(Math.hypot(ps[i].gx - ps[j].gx, ps[i].gy - ps[j].gy) >= 1, `monstres ${i} et ${j} sur la même case`);
      const a = gridToScreen(ps[i].gx, ps[i].gy), b = gridToScreen(ps[j].gx, ps[j].gy);
      assert.ok(Math.abs(a.x - b.x) >= FOOT_WIDTH, `monstres ${i} et ${j} l'un sur l'autre à l'écran`);
    }
  }
});

test('place d\'attaque : devant la cible, sur l\'axe qui la relie à l\'attaquant', () => {
  const h = homeOf('hero', 3);
  for (const i of [0, 1, 2]) {
    const f = homeOf(i, 3);
    const p = frontOf(f, h, 1);                 // le chevalier vient devant le monstre i
    const d = Math.hypot(p.gx - f.gx, p.gy - f.gy);
    assert.ok(d > 0.6 && d < 1, `distance ${d}`);
    // Aligné : sur le segment monstre → chevalier.
    const cross = (h.gx - f.gx) * (p.gy - f.gy) - (h.gy - f.gy) * (p.gx - f.gx);
    assert.ok(Math.abs(cross) < 1e-9);
  }
  // Une créature plus grande se tient plus loin (facteur de taille de La Crypte).
  const f = homeOf(0, 1);
  const near = frontOf(h, f, 1), far = frontOf(h, f, 1.3);
  assert.ok(Math.hypot(far.gx - h.gx, far.gy - h.gy) > Math.hypot(near.gx - h.gx, near.gy - h.gy));
});

test('sol décoratif devant l\'arène : il comble le plan large jusqu\'à l\'interface, sans toucher aux 5 × 5 cases', () => {
  const pieces = arenaDecor();
  const deco = pieces.filter(p => p.group === 'floor' && p.deco);
  assert.ok(deco.length > 0);
  assert.ok(deco.every(p => p.gx >= ARENA || p.gy >= ARENA), 'décor hors des cases de placement');
  // Au moins 2 rangées devant le chevalier (case (2, 3)) dans les deux axes avant.
  const h = homeOf('hero', 1);
  assert.ok(deco.some(p => p.gx === h.gx && p.gy >= h.gy + 3));
  assert.ok(deco.some(p => p.gy === h.gy && p.gx >= h.gx + 3));
  // Les murs du fond suivent le sol (pas de sol qui dépasse le bout d'un mur).
  const back = pieces.filter(p => p.group === 'back' && p.name !== 'mur_arriere_coin');
  const maxFloor = Math.max(...pieces.filter(p => p.group === 'floor').map(p => p.gx));
  assert.equal(Math.max(...back.map(p => p.gx)), maxFloor);
  assert.equal(Math.max(...back.map(p => p.gy)), maxFloor);
});
