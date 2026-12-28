import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './faux-three.js';
import { newGame, openGame, enterFloor, snapshot } from './partie.js';
import { newSave } from './sauvegarde.js';
import { PIECES } from './butin.js';
const { campViewport, campCorner, campView, forgeView, Forge, HERO_FEET, HERO_ZOOM, FORGE_PAUSE, TOGGLE_PAUSE } = await import('./camp.js');

const picture = JSON.parse(readFileSync(new URL('../../assets/fonds/camp.json', import.meta.url), 'utf8'));

// Écrans vérifiés : largeur, hauteur (pixels CSS), densité, marge basse (barre d'accueil).
const SCREENS = [[320, 568, 2, 0], [360, 640, 3, 0], [375, 667, 2, 0], [390, 844, 3, 34], [393, 659, 3, 0], [393, 852, 3, 34], [414, 896, 2, 34], [412, 915, 2.625, 24], [430, 932, 3, 34]];
const BUTTONS = 140;                                    // pixels CSS des boutons, au-dessus de la marge basse
const HEAD = 112 * HERO_ZOOM, BOOTS = 16 * HERO_ZOOM;   // au-dessus et au-dessous de ses pieds (point d'ancre)

test('sur chaque téléphone : image sur toute la largeur et jusqu’aux boutons, foyer et chevalier entiers, au-dessus des boutons', () => {
  for (const [w, h, dpr, safe] of SCREENS) {
    const view = campViewport(w * dpr, h * dpr), stage = (h - safe - BUTTONS) * dpr / view.scale, name = `${w}×${h}`;
    const { x, y } = campCorner(view, stage);
    assert.ok(x >= 0 && x + view.w <= picture.w && y >= 0, `${name} : bord de l’image`);
    // Les dalles s'éteignent vers la rangée 755 de l'image.
    assert.ok(y + stage <= 765, `${name} : bande noire au-dessus des boutons (rangée ${y + stage})`);
    assert.ok(picture.fire.x - x >= 66, `${name} : foyer coupé`);
    assert.ok(Math.abs(HERO_FEET.x - x - view.w / 2) < 45, `${name} : chevalier au milieu`);
    assert.ok(HERO_FEET.y + BOOTS <= y + stage && HERO_FEET.y - HEAD - y > 40, `${name} : chevalier entier`);
    assert.ok(HEAD / view.h > 0.22, `${name} : chevalier trop petit (${HEAD / view.h})`);
    // La torche gauche et au moins la moitié de la porte, sauf sur le plus petit écran.
    if (w >= 360) assert.ok(picture.torches[0].x > x && picture.torches[0].y > y && x + view.w > 420, `${name} : porte`);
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
  assert.deepEqual([of('epee_longue').now, of('epee_longue').gain], ['Dégâts ×1,35, brûle l’ennemi', 'Dégâts ×1,52']);
  assert.deepEqual([of('plastron_1').button, of('plastron_1').can, of('plastron_1').gain], ['Niveau max', false, '']);
});

/** Forge dans une page factice : `tap(pièce, heure)`. */
function forge(profile) {
  const game = Object.assign(openGame(profile, 1)), log = [], on = {};
  const panel = { hidden: true, innerHTML: '', scrollTop: 0, addEventListener: (type, f) => { on[type] = f; }, querySelector: () => null };
  const f = new Forge({ panel, game, changed: () => log.push(snapshot(game)), later: () => {} });
  f.press(true, 0);
  const tap = (piece, timeStamp) => on.click({ timeStamp, target: { closest: s => (s.includes('data-forge') ? { dataset: { forge: piece } } : null) } });
  const close = timeStamp => on.click({ timeStamp, target: { closest: s => (s.includes('data-fermer') ? {} : null) } });
  return { game, log, tap, panel, close, forge: f };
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

test('double toucher sur « Forge » ou « Fermer » : un seul effet', () => {
  const { panel, close, forge: f } = forge(newSave());
  close(200);                                               // second toucher de l'ouverture
  assert.equal(panel.hidden, false);
  close(TOGGLE_PAUSE);
  assert.equal(panel.hidden, true);
  f.press(true, TOGGLE_PAUSE + 120);                        // second toucher de la fermeture, sur le bouton d'en dessous
  assert.equal(panel.hidden, true);
  f.press(true, 2 * TOGGLE_PAUSE);
  assert.equal(panel.hidden, false);
});
