import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Camera, SHOTS, STAGE, shotTarget, wideView, combatViewport } from './camera.js';
import { PLAIN, homeOf, frontOf, toWorld, toGrid } from './arene.js';
import { gameViewport } from '../iso.js';

const VIEW = { w: 197, h: 426, scale: 6 };           // iPhone 15 : 1179 × 2556 au facteur 6
const VIEWS = [[360, 640, 2], [360, 780, 3], [393, 852, 3], [440, 956, 3], [360, 956, 3], [440, 640, 2.625], [412, 915, 2.625], [540, 960, 2]]
  .map(([w, h, dpr]) => combatViewport(Math.round(w * dpr), Math.round(h * dpr)));
const SHAKE = 6;                                     // plus forte secousse du jeu (pixels de jeu)
const CLOSE = ['final', 'scream'];
// Mesurés dans la page (pixels CSS, zone sûre) : bas de la barre du monstre et du message, hauteur des boutons et de la vie.
// check_backdrops (verifier.py) compare les personnages à l'interface réelle.
const BAR = 40, TOAST = 42, INTERFACE = 89, LIFE = 33;
// Avec des compétences : deux rangées de boutons, sauf sur un écran court, où tout tient sur une (index.html).
const TWO_ROWS = 162;
const SHORT = Number(/@media \(max-height: (\d+)px\) \{\s*\/\* Écran court/.exec(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))?.[1] ?? 0);
const at = (who, box) => ({ ...toWorld(homeOf(who, 3)), ...box });
const sheet = path => JSON.parse(readFileSync(new URL(`../../assets/${path}.json`, import.meta.url), 'utf8'));

/** Rectangle qu'occupe le clip d'une planche (toutes images confondues), depuis les pieds. */
function extent(path, clip) {
  const { anchor: [ax, ay], anims } = sheet(path), r = anims[clip].rects.find(f => f?.length).filter(q => q[2] > 0);
  return {
    x0: Math.min(...r.map(q => q[4])) - ax, x1: Math.max(...r.map(q => q[4] + q[2])) - ax,
    y0: Math.min(...r.map(q => q[5])) - ay, y1: Math.max(...r.map(q => q[5] + q[3])) - ay,
  };
}
const silhouette = (path, p) => {
  const e = extent(path, 'idle');
  return { x0: p.x + e.x0, x1: p.x + e.x1, y0: p.y + e.y0, y1: p.y + e.y1 };
};

const hero = at('hero', { w: 60, h: 96 });
const foes = [0, 1, 2].map(i => at(i, { w: 50, h: 100, cry: extent('monstres/ghoul/corps', 'scream') }));
const king = at(0, { w: 106, h: 168, cry: extent('monstres/king/corps', 'scream') });
const jailer = at(0, { w: 88, h: 126, cry: extent('monstres/jailer/corps', 'scream') });
const ctx = (extra = {}) => ({ view: VIEW, backdrop: PLAIN, hero, target: foes[0], ...extra });
const camera = (view, extra = {}, random = () => 0.5) =>
  new Camera({ view, backdrop: PLAIN, plan: name => shotTarget(name, ctx({ view, ...extra })), random });

// Tout ce qu'un plan large doit montrer : le chevalier équipé, avec chaque gardien seul ou un groupe de 3.
const HERO = [
  ...['corps', 'epee_1', 'hache_bucheron', 'bouclier_1'].map(f => `hero-combat/${f}`),
  ...['epee2/corps', 'epee2/epee_longue', 'hache2/corps', 'hache2/hache_double'].map(f => `hero-combat-${f}`),
].map(f => silhouette(f, hero));
const CASTS = Object.entries({
  roi: [silhouette('monstres/king/corps', foes[0])],
  geôlier: [silhouette('monstres/jailer/corps', foes[0])],
  'groupe de 3': ['ghoul', 'skeleton'].flatMap(id => foes.map(p => silhouette(`monstres/${id}/corps`, p))),
}).map(([name, list]) => ({ name, crown: Math.min(...list.map(b => b.y0)), boxes: [...HERO, ...list] }));

test('caméra en arrière : un seul plan, au zoom 1 ; le coup final et le cri s’en rapprochent d’un tiers au plus', () => {
  for (const view of VIEWS) {
    for (const name of SHOTS) {
      for (const target of [foes[0], jailer, king]) {
        const t = shotTarget(name, ctx({ view, target })), px = t.zoom * view.scale;
        assert.ok(Math.abs(px - Math.round(px)) < 1e-9, `${name} : ${px} pixels d’écran par pixel du monde`);
        if (!CLOSE.includes(name)) assert.deepEqual(t, shotTarget('wide', ctx({ view })), name);
        else assert.ok(t.zoom >= 1 && t.zoom <= 1.41, `${name} : zoom ${t.zoom}`);
      }
    }
    if (view.h > 400) assert.ok(shotTarget('final', ctx({ view })).zoom >= 1.25);
  }
  assert.equal(shotTarget('wide', ctx()).zoom, 1);
  assert.equal(shotTarget('final', ctx()).zoom, 8 / 6);
});

test('iPhone 15 : un pixel du jeu fait 6 pixels de l’écran, deux fois plus gros que l’étage', () => {
  assert.deepEqual(combatViewport(1179, 2556), { scale: 6, w: 197, h: 426 });
  assert.equal(combatViewport(1179, 2556).scale, 2 * gameViewport(1179, 2556).scale);
});

test('tout écran de 360 à 440 × 640 à 956 : personnages aussi gros, décor couvrant, chacun entier entre la barre et l’interface', () => {
  for (const dpr of [2, 2.625, 3, 3.5]) {
    for (let w = 360; w <= 440; w++) {
      for (let h = 640; h <= 956; h++) {
        const view = combatViewport(Math.round(w * dpr), Math.round(h * dpr)), css = dpr / view.scale;     // pixels du monde par pixel CSS
        const label = `${w} × ${h} à ${dpr} : ${view.w} × ${view.h} au facteur ${view.scale}`;
        if (view.scale / dpr < 5 / 3) assert.fail(`plus petit que la taille 2, ${label}`);
        const tall = 112 / view.w;                    // chevalier, en part de la largeur : 0,57 sur la maquette
        if (tall < 0.48 || tall > 0.63) assert.fail(`chevalier à ${tall.toFixed(2)} de la largeur, ${label}`);
        // Barre du monstre et boutons (pixels CSS) ; encoche et barre d'accueil sur les écrans qui en ont.
        const [notch, home] = h >= 659 ? [59, 34] : [0, 0];
        for (const { name, crown, boxes } of CASTS) {
          const v = wideView(view, PLAIN, crown);
          if (v.x0 < SHAKE || v.x0 + view.w > PLAIN.w - SHAKE || v.y0 < SHAKE) assert.fail(`bord visible, ${label}`);
          if (name === 'groupe de 3' && crown < v.y0 + (notch + TOAST) * css) assert.fail(`message sur une tête, ${label}`);
          const top = v.y0 + (notch + BAR) * css, bottom = v.y0 + (h - home - (h <= SHORT ? INTERFACE : TWO_ROWS)) * css;
          for (const b of boxes) {
            if (b.x0 < v.x0 || b.x1 > v.x0 + view.w || b.y0 < top || b.y1 > bottom) assert.fail(`${name}, coupé : ${JSON.stringify(b)}, ${JSON.stringify(v)}, ${label}`);
          }
        }
      }
    }
  }
});

test('aucun plan, secousse comprise, ne montre un bord de l’image', () => {
  for (const view of [...VIEWS, combatViewport(750, 1334), combatViewport(1290, 2217), combatViewport(1179, 1977)]) {
    for (const name of SHOTS) {
      for (const target of [...foes, jailer, king]) {
        for (const [rx, ry] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
          let n = 0;
          const cam = camera(view, { target }, () => (n++ % 2 ? ry : rx));
          cam.shot(name, 5);
          for (let i = 0; i < 90; i++) {
            cam.shake(i % 2 ? 12 : 6);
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

test('coup final : chevalier et cible dans le cadre ; cri : la créature entière, bras ouverts', () => {
  for (const view of VIEWS) {
    const seen = (t, x, y) => ({ x: (x - t.x) * t.zoom + view.w / 2, y: (y - t.y) * t.zoom + view.h / 2 });
    for (const foe of [...foes, king]) {
      const near = { ...hero, ...toWorld(frontOf(toGrid(foe), 'hero', foe === king ? 1.3 : 1)) };
      const f = shotTarget('final', ctx({ view, hero: near, target: foe }));
      for (const a of [near, foe]) {
        const p = seen(f, a.x, a.y - a.h / 2);
        assert.ok(p.x > 20 && p.x < view.w - 20 && p.y > view.h * 0.12 && p.y < view.h * STAGE.bottom, JSON.stringify(p));
      }
    }
    for (const foe of [jailer, king]) {
      const s = shotTarget('scream', ctx({ view, target: foe })), a = seen(s, foe.x + foe.cry.x0, foe.y + foe.cry.y0), b = seen(s, foe.x + foe.cry.x1, foe.y);
      assert.ok(a.x >= 0 && b.x <= view.w && a.y > view.h * 0.08 && b.y < view.h * 0.8, JSON.stringify([view, a, b]));
    }
  }
});

test('coup final sur tout écran : bond, arme et têtes sous la barre de vie, pieds au-dessus de la vie du chevalier', () => {
  const leap = Math.max(...[['hero-combat', 'finish', ['epee_1', 'hache_bucheron']], ['hero-combat-epee2', 'down', ['epee_longue']], ['hero-combat-hache2', 'final', ['hache_double']]]
    .flatMap(([folder, clip, arms]) => ['corps', ...arms].map(n => -extent(`${folder}/${n}`, clip).y0)));
  const group = Math.min(...foes.map(f => f.y - f.h));
  for (const [w, h, dpr] of [[360, 640, 3], [360, 780, 3], [393, 659, 3], [412, 732, 2.625], [393, 852, 3], [440, 956, 3], [440, 640, 2.625]]) {
    const view = combatViewport(Math.round(w * dpr), Math.round(h * dpr)), css = dpr / view.scale, [notch, home] = h >= 659 ? [59, 34] : [0, 0];
    for (const [target, crown] of [[king, king.y - king.h], [jailer, jailer.y - jailer.h], [foes[0], foes[0].y - foes[0].h], ...foes.map(f => [f, group])]) {
      const near = { ...hero, leap, ...toWorld(frontOf(toGrid(target), 'hero', target === king ? 1.3 : target === jailer ? 1.18 : 1)) };
      const t = shotTarget('final', ctx({ view, hero: near, target, crown })), y = v => (v - (t.y - view.h / 2 / t.zoom)) * t.zoom / css;
      const label = `${w} × ${h}, cible ${target.h}`;
      assert.ok(y(Math.min(crown, near.y - leap)) >= notch + BAR, `${label} : haut à ${y(Math.min(crown, near.y - leap)).toFixed(0)}`);
      assert.ok(y(near.y + 4) <= h - home - LIFE, `${label} : pieds à ${y(near.y + 4).toFixed(0)}`);
    }
  }
});

test('image dessinée : pixels entiers du monde, autour de ce que la caméra montre', () => {
  const cam = camera(VIEW);
  cam.shot('final', 3);
  for (let i = 0; i < 120; i++) {
    cam.update(1 / 60);
    const { base, topLeft: tl, zoom } = cam;
    assert.ok(Number.isInteger(base.x) && Number.isInteger(base.y));
    assert.ok(tl.x >= base.x && tl.y >= base.y && tl.x + VIEW.w / zoom <= base.x + VIEW.w + 1 && tl.y + VIEW.h / zoom <= base.y + VIEW.h + 1);
  }
});

test('un plan atteint sa cible ; à l\'arrêt, pixels du monde égaux à l’écran', () => {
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
  assert.ok(zooms.slice(0, 10).every((z, i) => z > 1 && z < t.zoom && z > (zooms[i - 1] ?? 1)), 'zoom interpolé au début du mouvement');
  // À l'arrêt, le coin de la fenêtre tombe sur un pixel d'écran entier.
  const tl = cam.topLeft, px = cam.zoom * VIEW.scale;
  for (const v of [tl.x * px, tl.y * px]) assert.ok(Math.abs(v - Math.round(v)) < 1e-6);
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
