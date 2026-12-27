import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './faux-three.js';
import { newGame, openGame, enterFloor, snapshot } from './partie.js';
import { newSave } from './sauvegarde.js';
import { PIECES } from './butin.js';
const { campViewport, campCorner, campView, forgeView, Forge, HERO_FEET, FORGE_PAUSE } = await import('./camp.js');

const picture = JSON.parse(readFileSync(new URL('../../assets/fonds/camp.json', import.meta.url), 'utf8'));

// Écrans vérifiés : largeur, hauteur (pixels CSS), densité.
const SCREENS = [[320, 568, 2], [360, 640, 3], [375, 667, 2], [390, 844, 3], [393, 852, 3], [414, 896, 2], [412, 915, 2.625], [430, 932, 3]];

test('sur chaque téléphone : l’image couvre la largeur, le feu et le chevalier entiers sont à l’écran', () => {
  for (const [w, h, dpr] of SCREENS) {
    const view = campViewport(w * dpr, h * dpr), { x, y } = campCorner(view), name = `${w}×${h}`;
    assert.ok(view.w <= picture.w, `${name} : fenêtre de ${view.w} px, image de ${picture.w}`);
    assert.ok(x >= 0 && x + view.w <= picture.w && y === 0, name);
    assert.ok(picture.fire.x - x >= 45, `${name} : foyer coupé`);
    assert.ok(Math.abs(HERO_FEET.x - x - view.w / 2) < 60 && HERO_FEET.y < view.h * 0.7, `${name} : chevalier`);
    // Les deux torches de la porte, sauf sur le plus petit écran.
    if (w >= 360) assert.ok(picture.torches.every(t => t.x > x && t.x < x + view.w), name);
  }
});

test('bouton principal : descendre, ou reprendre l’étage quitté ; cycle dit dès le deuxième', () => {
  assert.deepEqual(campView(openGame(newSave(), 3)), { go: 'Descendre', detail: 'Nouvelle partie', cycle: '' });
  assert.equal(campView(openGame({ ...newSave(), cycle: 1 }, 3)).cycle, 'Cycle 2');
  const g = newGame(8);
  Object.assign(g.run, { hp: 31, level: 3 });
  enterFloor(g, 1);
  assert.deepEqual(campView(openGame(snapshot(g), 3)), { go: 'Reprendre l’étage 2', detail: 'Niveau 3 · 31 / 100 PV', cycle: '' });
});

test('forge : pièces portées d’abord ; prix, manque ou niveau max sur le bouton ; seul ce qui change est annoncé', () => {
  const rows = forgeView({ gold: 50, owned: new Set(PIECES), worn: ['epee_longue', 'casque_2'], levels: { casque_2: 2, plastron_1: 5 } });
  assert.deepEqual(rows.slice(0, 2).map(r => r.piece), ['casque_2', 'epee_longue']);
  assert.equal(rows.length, PIECES.length);
  const of = piece => rows.find(r => r.piece === piece);
  assert.deepEqual([of('epee_1').button, of('epee_1').price, of('epee_1').can], ['Améliorer', '30 or', true]);
  assert.deepEqual([of('epee_longue').button, of('epee_longue').price, of('epee_longue').can], ['Il manque 20 or', '70 or', false]);
  assert.deepEqual([of('epee_longue').now, of('epee_longue').gain], ['Dégâts ×1,35, brûle l’ennemi', 'Dégâts ×1,54']);
  assert.deepEqual([of('plastron_1').button, of('plastron_1').can, of('plastron_1').gain], ['Niveau max', false, '']);
});

/** Forge dans une page factice : `tap(pièce, heure)`. */
function forge(profile) {
  const game = Object.assign(openGame(profile, 1)), log = [], on = {};
  const panel = { hidden: true, innerHTML: '', scrollTop: 0, addEventListener: (type, f) => { on[type] = f; }, querySelector: () => null };
  const f = new Forge({ panel, game, changed: () => log.push(snapshot(game)), later: () => {} });
  f.toggle(true);
  const tap = (piece, timeStamp) => on.click({ timeStamp, target: { closest: s => (s.includes('data-forge') ? { dataset: { forge: piece } } : null) } });
  return { game, log, tap, panel };
}

test('Review Focus 4 — double toucher sur « Améliorer » : un seul achat ; plus tard, un second ; l’or n’est jamais négatif', () => {
  const { game, log, tap } = forge({ ...newSave(), gold: 130 });
  tap('epee_1', 1000); tap('epee_1', 1120);
  assert.deepEqual([game.levels.epee_1, game.gold, log.length], [2, 100, 1]);
  assert.deepEqual([log[0].gold, log[0].levels.epee_1, log[0].owned], [100, 2, ['epee_1']]);       // la sauvegarde, pas le profil de la forge
  assert.ok(game.owned instanceof Set);
  tap('epee_1', 1120 + FORGE_PAUSE);
  assert.deepEqual([game.levels.epee_1, game.gold], [3, 10]);
  tap('epee_1', 9000); tap('casque_1', 9900);
  assert.deepEqual([game.levels.epee_1, game.gold, log.length], [3, 10, 2]);
});
