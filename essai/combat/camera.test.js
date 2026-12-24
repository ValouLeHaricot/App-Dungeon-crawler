import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Camera, SHOTS, STAGE, shotTarget, wideView, combatViewport } from './camera.js';
import { PLAIN, homeOf, toWorld } from './arene.js';
import { gameViewport } from '../iso.js';

const VIEW = { w: 393, h: 852 };                     // iPhone 15, facteur 3
const VIEWS = [[360, 640], [360, 780], [393, 852], [440, 956], [360, 956], [440, 640], [540, 960]].map(([w, h]) => ({ w, h }));
const SHAKE = 12;                                    // plus forte secousse du jeu (pixels de jeu)
const CLOSE = ['final', 'scream'];
const at = (who, box) => ({ ...toWorld(homeOf(who, 3)), ...box });
const hero = at('hero', { w: 60, h: 96 });
const foes = [at(0, { w: 70, h: 100 }), at(1, { w: 60, h: 95 }), at(2, { w: 60, h: 95 })];
const king = at(0, { w: 120, h: 140 });
const ctx = (extra = {}) => ({ view: VIEW, backdrop: PLAIN, hero, foes, attacker: hero, target: foes[0], ...extra });
const camera = (view, extra = {}, random = () => 0.5) =>
  new Camera({ view, backdrop: PLAIN, plan: name => shotTarget(name, ctx({ view, ...extra })), random });

/** Rectangle du monde qu'occupe l'idle d'une planche (toutes images confondues), pieds en `p`. */
function silhouette(sheet, p) {
  const { anchor: [ax, ay], anims } = JSON.parse(readFileSync(new URL(`../../assets/${sheet}.json`, import.meta.url), 'utf8'));
  const r = anims.idle.rects.find(f => f?.length).filter(q => q[2] > 0);
  return {
    x0: p.x - ax + Math.min(...r.map(q => q[4])), x1: p.x - ax + Math.max(...r.map(q => q[4] + q[2])),
    y0: p.y - ay + Math.min(...r.map(q => q[5])), y1: p.y - ay + Math.max(...r.map(q => q[5] + q[3])),
  };
}

test('caméra en arrière : zoom 1 pour tous les plans, 2 pour le coup final et le cri', () => {
  for (const name of SHOTS) assert.equal(shotTarget(name, ctx()).zoom, CLOSE.includes(name) ? 2 : 1, name);
  assert.equal(shotTarget('scream', ctx({ target: king })).zoom, 2);
  // Tous les plans en arrière sont le même : le décor ne glisse pas pendant le combat.
  for (const name of SHOTS.filter(n => !CLOSE.includes(n))) assert.deepEqual(shotTarget(name, ctx({ foes: foes.slice(1), target: foes[2] })), shotTarget('wide', ctx()), name);
});

test('tout écran de 360 à 440 × 640 à 956 : l’image couvre la largeur, marge de secousse comprise, et chacun tient dans la bande d’action', () => {
  // Tous personnages, pièces et images confondus : une seule boîte à garder à l'écran.
  const all = cast().reduce((r, b) => ({ x0: Math.min(r.x0, b.x0), x1: Math.max(r.x1, b.x1), y0: Math.min(r.y0, b.y0), y1: Math.max(r.y1, b.y1) }));
  let smallest = Infinity;
  for (const dpr of [2, 2.625, 3, 3.5]) {
    for (let w = 360; w <= 440; w++) {
      for (let h = 640; h <= 956; h++) {
        const view = combatViewport(Math.round(w * dpr), Math.round(h * dpr)), v = wideView(view, PLAIN);
        const label = `${w} × ${h} à ${dpr} : ${view.w} × ${view.h} au facteur ${view.scale}`;
        if (v.x0 < SHAKE || v.x0 + view.w > PLAIN.w - SHAKE) assert.fail(`bord visible, ${label}`);
        if (all.x0 < v.x0 || all.x1 > v.x0 + view.w || all.y0 < v.y0 + STAGE.top * view.h || all.y1 > v.y0 + STAGE.bottom * view.h) assert.fail(`personnage coupé, ${label}`);
        if (dpr === 3) smallest = Math.min(smallest, view.scale);
      }
    }
  }
  assert.equal(smallest, 3, 'un iPhone garde ses pixels de 3, barres du navigateur comprises');
  assert.deepEqual(combatViewport(1179, 2556), gameViewport(1179, 2556));
  assert.deepEqual(combatViewport(1290, 2217), { scale: 3, w: 430, h: 739 });
});

/** Tout ce qu'un plan large doit montrer : chevalier équipé, et chaque créature à chaque place qu'elle peut avoir. */
const cast = () => [
  silhouette('hero-combat/corps', hero), silhouette('hero-combat/epee_1', hero), silhouette('hero-combat/bouclier_1', hero),
  ...['epee2/corps', 'epee2/epee_longue', 'hache2/corps', 'hache2/hache_double'].map(f => silhouette(`hero-combat-${f}`, hero)),
  ...['ghoul', 'skeleton', 'jailer', 'king'].map(id => silhouette(`monstres/${id}/corps`, foes[0])),
  ...['ghoul', 'skeleton'].flatMap(id => [1, 2].map(i => silhouette(`monstres/${id}/corps`, foes[i]))),
];

test('plan large : chevalier et 3 monstres (roi compris), épée comprise, dans la bande d’action', () => {
  const actors = cast();
  for (const view of VIEWS) {
    const v = wideView(view, PLAIN);
    for (const b of actors) {
      const seen = `${view.w} × ${view.h} : ${JSON.stringify(b)}`;
      assert.ok(b.x0 >= v.x0 && b.x1 <= v.x0 + view.w, `largeur, ${seen}`);
      assert.ok(b.y0 >= v.y0 + STAGE.top * view.h && b.y1 <= v.y0 + STAGE.bottom * view.h, `hauteur, ${seen}`);
    }
  }
});

test('aucun plan, secousse comprise, ne montre un bord de l’image', () => {
  for (const view of [...VIEWS, combatViewport(750, 1334), combatViewport(1290, 2217), combatViewport(1179, 1977)]) {
    for (const name of SHOTS) {
      for (const target of [...foes, king]) {
        for (const [rx, ry] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
          let n = 0;
          const cam = camera(view, { target }, () => (n++ % 2 ? ry : rx));
          cam.shot(name, 5);
          for (let i = 0; i < 90; i++) {
            cam.shake(i % 2 ? 24 : 12);
            cam.update(1 / 30);
            const { x, y } = cam.topLeft, w = view.w / cam.zoom;
            assert.ok(x >= 0 && x + w <= PLAIN.w && y >= 0, `${view.w} × ${view.h}, ${name} : ${x}, ${y}, zoom ${cam.zoom}`);
          }
          assert.ok(cam.offset.x !== 0 || cam.offset.y !== 0, 'la secousse est bien là');
        }
      }
    }
  }
});

test('coup final : chevalier et cible dans le cadre ; cri : la créature entière', () => {
  for (const view of [{ w: 360, h: 780 }, VIEW, { w: 440, h: 956 }]) {
    const seen = (t, x, y) => ({ x: (x - t.x) * t.zoom + view.w / 2, y: (y - t.y) * t.zoom + view.h / 2 });
    const near = { ...hero, x: foes[0].x - 64, y: foes[0].y + 32 };
    const f = shotTarget('final', ctx({ view, hero: near, attacker: near }));
    for (const a of [near, foes[0]]) {
      const p = seen(f, a.x, a.y - a.h / 2);
      assert.ok(p.x > 40 && p.x < view.w - 40 && p.y > view.h * 0.15 && p.y < view.h * STAGE.bottom, JSON.stringify(p));
    }
    const s = shotTarget('scream', ctx({ view, target: king }));
    assert.ok(seen(s, king.x, king.y - king.h).y > view.h * STAGE.top && seen(s, king.x, king.y).y < view.h * 0.67);
  }
});

test('un plan atteint sa cible ; à l\'arrêt le zoom est entier, pendant le mouvement il ne l\'est pas', () => {
  const plan = name => shotTarget(name, ctx());
  const cam = new Camera({ view: VIEW, backdrop: PLAIN, plan, random: () => 0.5 });
  assert.equal(cam.zoom, 1);
  cam.shot('final', 3);
  const zooms = [];
  for (let i = 0; i < 60 * 4; i++) {
    cam.update(1 / 60);
    zooms.push(cam.zoom);
  }
  const t = plan('final');
  assert.equal(cam.zoom, t.zoom);
  assert.deepEqual(cam.pos, { x: t.x, y: t.y });
  assert.equal(cam.moving, false);
  assert.ok(zooms.slice(0, 10).every(z => !Number.isInteger(z)), 'zoom interpolé au début du mouvement');
  // Au zoom entier, le coin de la fenêtre tombe sur un pixel de jeu entier.
  const tl = cam.topLeft;
  assert.ok(Number.isInteger(tl.x * cam.zoom) && Number.isInteger(tl.y * cam.zoom));
});

test('la caméra suit un acteur qui bouge pendant le gros plan', () => {
  const a = { ...foes[0] }, cam = camera(VIEW, { target: a });
  cam.shot('scream', 3);
  for (let i = 0; i < 240; i++) cam.update(1 / 60);
  const x0 = cam.pos.x;
  a.x -= 50;
  for (let i = 0; i < 240; i++) cam.update(1 / 60);
  assert.ok(Math.abs(cam.pos.x - x0 + 50) < 0.5);
});

test('tremblement : décalage entier en pixels de jeu, qui retombe à 0', () => {
  let r = 0;
  const cam = camera(VIEW, {}, () => ((r = (r + 0.37) % 1)));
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
  const cam = camera(VIEW);
  const s = cam.toScreen(10, 20), w = cam.toWorld(s.x, s.y);
  assert.ok(Math.abs(w.x - 10) < 1e-9 && Math.abs(w.y - 20) < 1e-9);
  assert.throws(() => cam.shot('travelling'));
});
