import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { generateFloor } from './etage.js';
import { textureBytes } from '../memoire.js';
import { gridToScreen, topLeftFor } from '../iso.js';

// Three.js vient de la carte d'import du navigateur : ici, une scène factice, sans GPU, avec le peu que
// le rendu en utilise.
const FAKE_THREE = `
class Vec { constructor(...v) { this.set(...v); } set(x = 0, y = 0, z = 0, w = 0) { Object.assign(this, { x, y, z, w }); return this; } }
export class Vector2 extends Vec {} export class Vector3 extends Vec {} export class Vector4 extends Vec {}
export class Color { constructor(r, g, b) { Object.assign(this, { r, g, b }); } copy(c) { return Object.assign(this, c); } }
export class Group { constructor() { this.children = []; } add(o) { this.children.push(o); } remove(o) { this.children = this.children.filter(c => c !== o); } }
export class Scene extends Group {}
export class Mesh { constructor(geometry, material) { Object.assign(this, { geometry, material, visible: true, renderOrder: 0, position: new Vec(), scale: new Vec() }); } updateMatrix() {} }
export class ShaderMaterial { constructor(o) { Object.assign(this, o); this.disposed = false; } dispose() { this.disposed = true; } }
export class PlaneGeometry {} export class TextureLoader {}
export const GLSL3 = '300 es', NearestFilter = 0;`;
registerHooks({
  resolve: (name, context, next) => (name === 'three'
    ? { url: `data:text/javascript,${encodeURIComponent(FAKE_THREE)}`, shortCircuit: true } : next(name, context)),
});
const { Scene, Vector4 } = await import('three');
const { makeLightUniforms } = await import('../rendu.js');
const { buildFloor, floorPieces, collision, isBehind, FLOOR_DECOR_NAMES, MAX_TORCHES } = await import('./rendu-etage.js');

const ASSETS = new URL('../../assets/decor/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', ASSETS), 'utf8'));
const decor = Object.fromEntries(FLOOR_DECOR_NAMES.map(n => [n, { meta: index[n], texture: {} }]));
const FLOORS = [1, 2, 3, 4, 5, 6].flatMap(seed => [0, 1, 2].map(i => generateFloor(seed, i)));
const isFloor = (f, gx, gy) => f.floor[gy * f.w + gx] === 1;
const cellsOf = f => Array.from(f.floor, (v, i) => (v ? [[i % f.w, Math.floor(i / f.w)]] : [])).flat();
const active = u => u.lights.value.filter(l => l.w > 0).length;

test('un mur du fond par arête nord ou ouest de bord, aucun entre deux cases de sol', () => {
  for (const f of FLOORS) {
    const walls = floorPieces(f).filter(p => p.kind === 'wall');
    const at = new Map();
    for (const p of walls) {
      const key = `${p.gx},${p.gy},${p.flip ? 'ouest' : 'nord'}`;
      assert.ok(!at.has(key), `mur en double en ${key}`);
      at.set(key, p);
    }
    let edges = 0;
    for (const [gx, gy] of cellsOf(f)) {
      for (const [side, x, y] of [['nord', gx, gy - 1], ['ouest', gx - 1, gy]]) {
        assert.equal(at.has(`${gx},${gy},${side}`), !isFloor(f, x, y), `${side} de ${gx},${gy}`);
        if (!isFloor(f, x, y)) edges++;
      }
    }
    assert.equal(walls.length, edges);
  }
});

test('murs bas : seulement sur des arêtes sud et est de bord', () => {
  for (const f of FLOORS) {
    const low = floorPieces(f).filter(p => p.kind === 'low');
    assert.ok(low.length > 0);
    for (const p of low) assert.ok(!(p.flip ? isFloor(f, p.gx + 1, p.gy) : isFloor(f, p.gx, p.gy + 1)), `${p.gx},${p.gy}`);
  }
});

test('salle : une arête avant sans mur bas est toujours une sortie, et une sortie n\'en a jamais', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const f = generateFloor(seed, seed % 3);
    const low = new Set(floorPieces(f).filter(p => p.kind === 'low').map(p => `${p.gx},${p.gy},${p.flip}`));
    for (const r of f.rooms) {
      for (let x = r.x; x < r.x + r.w; x++) assert.equal(low.has(`${x},${r.y + r.h - 1},false`), !isFloor(f, x, r.y + r.h), `graine ${seed}`);
      for (let y = r.y; y < r.y + r.h; y++) assert.equal(low.has(`${r.x + r.w - 1},${y},true`), !isFloor(f, r.x + r.w, y), `graine ${seed}`);
    }
  }
});

test('un pilier d\'angle ferme le début de chaque rangée de murs, sauf contre une arche', () => {
  for (const f of FLOORS) {
    const pieces = floorPieces(f), posts = new Set(pieces.filter(p => p.kind === 'corner').map(p => `${p.gx},${p.gy}`));
    const at = new Set(pieces.filter(p => p.kind === 'wall' || p.kind === 'arch').map(p => `${p.gx},${p.gy},${p.flip}`));
    assert.equal(posts.size, pieces.filter(p => p.kind === 'corner').length);
    for (const p of pieces.filter(q => q.kind === 'wall')) {
      const before = p.flip ? `${p.gx},${p.gy - 1},true` : `${p.gx - 1},${p.gy},false`;
      assert.ok(at.has(before) || posts.has(`${p.gx},${p.gy}`), `${p.gx},${p.gy}`);
    }
  }
});

test('une arche par entrée de couloir percée dans un mur du fond de salle', () => {
  for (const f of FLOORS) {
    const inRoom = (x, y) => f.rooms.some(r => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
    const wanted = cellsOf(f).filter(([x, y]) => inRoom(x, y)).flatMap(([x, y]) => [
      ...(isFloor(f, x, y - 1) && !inRoom(x, y - 1) ? [`${x},${y},false`] : []),
      ...(isFloor(f, x - 1, y) && !inRoom(x - 1, y) ? [`${x},${y},true`] : []),
    ]);
    const arches = floorPieces(f).filter(p => p.kind === 'arch').map(p => `${p.gx},${p.gy},${p.flip}`);
    assert.deepEqual(arches.sort(), wanted.sort());
  }
});

test('sol sous chaque case, l\'escalier à la place de sa dalle, marches vers le mur du fond', () => {
  for (const f of FLOORS) {
    const pieces = floorPieces(f);
    const ground = pieces.filter(p => p.kind === 'ground' || p.name === 'escalier');
    assert.equal(new Set(ground.map(p => `${p.gx},${p.gy}`)).size, ground.length);
    assert.equal(ground.length, cellsOf(f).length);
    const [s, open, ...more] = pieces.filter(p => p.kind === 'stairs');
    assert.deepEqual([s.gx, s.gy, more.length], [f.stairs.gx, f.stairs.gy, 0]);
    assert.deepEqual([s.name, open.name, open.gx, open.gy, open.flip], ['escalier_ferme', 'escalier', s.gx, s.gy, s.flip]);
    assert.ok(s.flip ? !isFloor(f, s.gx - 1, s.gy) : !isFloor(f, s.gx, s.gy - 1));
    for (const c of f.chests) assert.ok(pieces.some(p => p.kind === 'chest' && p.gx === c.gx && p.gy === c.gy));
  }
});

test('au plus 4 torches allumées, les plus proches, sans dépasser 4 pendant un changement', () => {
  for (const f of FLOORS.slice(0, 6)) {
    const uniforms = makeLightUniforms();
    const view = buildFloor(decor, new Scene(), uniforms, f);
    assert.equal(view.flames.length, f.torches.length);
    for (const flame of view.flames) view.fog.seen.add(`${flame.gx},${flame.gy}`);
    const path = [f.start, ...f.corridors.flat().map(([gx, gy]) => ({ gx, gy }))];
    let most = 0;
    for (const p of path) {
      for (const dt of [0.05, 0.05, 0.05, 1, 1]) {
        view.update(p, { dt });
        most = Math.max(most, active(uniforms));
      }
      const d = view.flames.map(l => Math.hypot(l.gx - p.gx, l.gy - p.gy)).sort((a, b) => a - b);
      const nearest = view.torches.active[0]?.flame;
      if (nearest) assert.ok(view.torches.active.some(a => Math.hypot(a.flame.gx - p.gx, a.flame.gy - p.gy) <= d[0] + 4 + 1e-9));
    }
    assert.equal(MAX_TORCHES, 4);
    assert.ok(most >= 1 && most <= 4, `${most} lumières`);
  }
});

test('salle jamais vue : rien n\'y est dessiné, ses torches n\'éclairent pas', () => {
  const f = FLOORS[0], uniforms = makeLightUniforms();
  const view = buildFloor(decor, new Scene(), uniforms, f);
  view.update(f.start, { dt: 1 });
  view.update(f.start, { dt: 1 });
  for (const p of view.pieces) {
    assert.equal(p.sprite.mesh.visible, view.fog.shade(p.gx, p.gy) > 0, `${p.name} ${p.gx},${p.gy}`);
  }
  for (const { flame, level } of view.torches.active) assert.ok(level === 0 || view.fog.shade(flame.gx, flame.gy) > 0);
  assert.equal(active(uniforms), view.flames.filter(l => view.fog.shade(l.gx, l.gy) > 0).length);
});

test('le brouillard change en douceur, et tout de suite avec dt infini', () => {
  const f = FLOORS[0], view = buildFloor(decor, new Scene(), makeLightUniforms(), f);
  const far = f.corridors[0][0], tile = view.pieces.find(p => p.kind === 'ground' && p.gx === far[0] && p.gy === far[1]);
  view.update(f.start, { dt: Infinity });
  assert.equal(tile.sprite.mesh.visible, false);
  view.update({ gx: far[0], gy: far[1] }, { dt: 0.05 });
  assert.ok(tile.sprite.opacity > 0 && tile.sprite.opacity < 1, `${tile.sprite.opacity}`);
  view.update({ gx: far[0], gy: far[1] }, { dt: Infinity });
  assert.deepEqual([tile.sprite.opacity, tile.sprite.shade], [1, 1]);
  view.update(f.stairs, { dt: Infinity });
  assert.deepEqual([tile.sprite.opacity, tile.sprite.shade], [1, 0.45]);
});

test('seuls les sprites à l\'écran sont dessinés', () => {
  const f = FLOORS[0], view = buildFloor(decor, new Scene(), makeLightUniforms(), f);
  const c = gridToScreen(f.start.gx, f.start.gy), screen = { x: c.x - 40, y: c.y - 40, w: 80, h: 80 };
  view.update(f.start, { dt: Infinity, screen });
  const shown = view.pieces.filter(p => p.sprite.mesh.visible);
  assert.ok(shown.length > 0 && shown.length < 15, `${shown.length}`);
  for (const { sprite: s } of shown) {
    assert.ok(s.x < screen.x + screen.w && s.x + s.w > screen.x && s.y < screen.y + screen.h && s.y + s.h > screen.y);
  }
});

const actorAt = (gx, gy) => {
  const mesh = { renderOrder: 0, visible: true }, p = topLeftFor(gridToScreen(gx, gy), { x: 40, y: 112 }, 80);
  return { gx, gy, half: 26, h: 112, sprite: { mesh, x: p.x, y: p.y, w: 80, h: 112 } };
};

test('ordre du peintre : décor derrière ou devant un acteur selon le sol, partout dans l\'étage', () => {
  const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  for (const f of FLOORS.slice(0, 9)) {
    const view = buildFloor(decor, new Scene(), makeLightUniforms(), f);
    const standing = view.pieces.filter(p => p.box);
    // Entre pièces : tout ce qui se recouvre à l'écran est dessiné de l'arrière vers l'avant.
    for (const a of standing) {
      for (const b of standing) {
        if (a !== b && overlap(a.sprite, b.sprite) && isBehind(a.box, b.box) && !isBehind(b.box, a.box)) {
          assert.ok(view.pieces.indexOf(a) < view.pieces.indexOf(b), `${a.name} ${a.gx},${a.gy} avant ${b.name} ${b.gx},${b.gy}`);
        }
      }
    }
    for (const [x, y] of cellsOf(f)) {
      for (const [dx, dy] of [[0, 0], [0.29, -0.29], [-0.29, 0.29], [-0.29, -0.29], [0.29, 0.29]]) {
        const hero = actorAt(x + dx, y + dy);
        view.update(hero, { dt: Infinity, actors: [hero] });
        for (const p of standing) {
          const b = p.box;
          if (!p.sprite.mesh.visible || !overlap(p.sprite, hero.sprite)) continue;
          if (collision(f, decor)(x, y)) continue;
          const front = b.x0 >= hero.gx || b.y0 >= hero.gy, back = b.x1 <= hero.gx || b.y1 <= hero.gy;
          if (front === back) continue;
          assert.equal(p.sprite.mesh.renderOrder > hero.sprite.mesh.renderOrder, front,
            `${p.name} ${p.gx},${p.gy} ${p.flip} et héros ${hero.gx},${hero.gy}`);
        }
      }
    }
  }
});

test('un mur haut devant le chevalier ou un monstre devient translucide, puis redevient plein', () => {
  const f = FLOORS[0], view = buildFloor(decor, new Scene(), makeLightUniforms(), f);
  // Couloir qui part vers le sud : son mur ouest cache la case de salle en haut à gauche.
  const wall = floorPieces(f).find(p => p.kind === 'wall' && p.flip && isFloor(f, p.gx - 1, p.gy - 1) && isFloor(f, p.gx, p.gy - 1)
    && !collision(f, decor)(p.gx - 1, p.gy - 1));
  assert.ok(wall, 'un tel couloir existe');
  const piece = view.pieces.find(p => p.kind === 'wall' && p.flip && p.gx === wall.gx && p.gy === wall.gy);
  const hidden = actorAt(wall.gx - 1, wall.gy - 1);
  view.fog.seen.add(`${wall.gx},${wall.gy}`);
  view.update(hidden, { dt: Infinity, actors: [hidden] });
  assert.ok(piece.sprite.opacity <= 0.2 + 1e-9);
  view.update(f.start, { dt: Infinity, actors: [actorAt(f.start.gx, f.start.gy)] });
  assert.equal(piece.sprite.opacity, 1);
  view.update(f.start, { dt: Infinity, actors: [actorAt(f.start.gx, f.start.gy), hidden] });
  assert.ok(piece.sprite.opacity <= 0.2 + 1e-9, 'aussi pour un monstre visible');
  view.update(f.start, { dt: Infinity, actors: [{ ...hidden, sprite: { ...hidden.sprite, mesh: { visible: false } } }] });
  assert.equal(piece.sprite.opacity, 1, 'pas pour un monstre caché par le brouillard');
});

test('escalier et coffres en vue : aucun mur haut opaque devant eux', () => {
  let cases = 0;
  for (const f of FLOORS) {
    const view = buildFloor(decor, new Scene(), makeLightUniforms(), f);
    for (const [gx, gy] of cellsOf(f)) view.fog.seen.add(`${gx},${gy}`);
    for (const g of [f.stairs, ...f.chests]) {
      view.update(g, { dt: Infinity });
      const c = gridToScreen(g.gx, g.gy);
      // Mur dont la face passe devant le centre de la case : il est plus près de nous, et le recouvre.
      for (const p of view.pieces.filter(q => q.kind === 'wall' || q.kind === 'arch')) {
        const { x, y, w, h } = p.sprite, col = p.flip ? x + w - c.x : c.x - x;
        const covers = col > 0 && col < 81 && c.y < y + h - (81 - col) / 2 && c.y > y + 45 - col / 2 + 45
          && (p.flip ? p.gx - 0.5 >= g.gx : p.gy - 0.5 >= g.gy);
        if (!covers) continue;
        cases++;
        assert.ok(p.sprite.opacity <= 0.2 + 1e-9, `${p.kind} ${p.gx},${p.gy} devant ${g.gx},${g.gy}`);
      }
      for (const p of view.pieces.filter(q => q.kind === 'low' && q.gx === g.gx && q.gy === g.gy)) assert.equal(p.sprite.opacity, 0.45);
    }
  }
  assert.ok(cases > 0);
});

test('plusieurs murs devant le chevalier : ensemble, ils ne le cachent pas plus qu\'un seul', () => {
  let stacked = 0;
  for (const f of FLOORS.slice(0, 9)) {
    const view = buildFloor(decor, new Scene(), makeLightUniforms(), f);
    for (const [gx, gy] of f.corridors.flat()) {
      const hero = actorAt(gx, gy);
      view.update(hero, { dt: Infinity, actors: [hero] });
      const planes = new Map(view.pieces.filter(p => (p.kind === 'wall' || p.kind === 'arch') && p.fade < 1 && p.sprite.mesh.visible)
        .map(p => [p.flip ? `x${p.gx}` : `y${p.gy}`, p.fade]));
      if (planes.size > 1) stacked++;
      if (planes.size) assert.ok(Math.abs([...planes.values()].reduce((t, o) => t * (1 - o), 1) - 0.8) < 1e-9);
    }
  }
  assert.ok(stacked > 0);
});

test('opacité selon le décor : pilier 0,3, tonneau et mur bas 0,45', () => {
  for (const [name, want] of [['pilier', 0.3], ['tonneau', 0.45], ['mur_avant_ruine', 0.45]]) {
    const [f, p] = FLOORS.flatMap(o => floorPieces(o).filter(q => q.name === name && !q.flip
      && collision(o, decor)(q.gx, q.gy - 1) === false).map(q => [o, q]))[0];
    const view = buildFloor(decor, new Scene(), makeLightUniforms(), f);
    const hero = name === 'mur_avant_ruine' ? actorAt(p.gx, p.gy + 0.25) : actorAt(p.gx, p.gy - 0.45);
    view.update(hero, { dt: Infinity, actors: [hero] });
    const piece = view.pieces.find(q => q.name === name && q.gx === p.gx && q.gy === p.gy && !q.flip);
    assert.equal(piece.sprite.opacity, want, name);
  }
});

test('le halo d\'une torche s\'efface avec son mur', () => {
  let faded = 0;
  for (const f of FLOORS) {
    const uniforms = makeLightUniforms(), view = buildFloor(decor, new Scene(), uniforms, f), flicker = [1, 1, 1, 1];
    for (const [gx, gy] of cellsOf(f)) {
      if (collision(f, decor)(gx, gy)) continue;
      const hero = actorAt(gx, gy), glows = uniforms.lights.value.map(() => new Vector4());
      view.update(hero, { dt: Infinity, actors: [hero], glows, flicker });
      view.torches.active.forEach(({ flame, level }, i) => {
        assert.ok(Math.abs(glows[i].w - 0.9 * level * view.levelAt(flame.gx, flame.gy) * flame.piece.fade) < 1e-9);
        if (flame.piece.fade <= 0.2 + 1e-9) faded++;
      });
    }
  }
  assert.ok(faded > 0);
});

test('collision : empreinte des accessoires, squelette franchissable, escalier fermé, coffre même ouvert', () => {
  const f = generateFloor(1, 1), blocked = collision(f, decor);
  for (const p of f.props) {
    const want = f.props.find(o => o.gx === p.gx && o.gy === p.gy && o.name !== 'banniere_rouge' && o.name !== 'squelette_sol');
    assert.equal(blocked(p.gx, p.gy), want ? index[want.name].footprint : false);
  }
  assert.equal(blocked(f.start.gx, f.start.gy), false);
  assert.equal(blocked(0, 0), true);
  assert.equal(blocked(-1, 500), true);
  assert.equal(blocked(f.stairs.gx, f.stairs.gy), true);
  const c = f.chests[0];
  assert.equal(blocked(c.gx, c.gy), index.coffre.footprint);
  c.open = true;
  assert.equal(blocked(c.gx, c.gy), index.coffre.footprint, 'on ne se tient pas dans un coffre ouvert');
});

test('coffre ouvert : son image change', () => {
  const f = generateFloor(2, 0), view = buildFloor(decor, new Scene(), makeLightUniforms(), f);
  const c = f.chests[0], shown = () => view.pieces.filter(p => p.kind === 'chest' && p.gx === c.gx && p.gy === c.gy && p.sprite.mesh.visible).map(p => p.name);
  view.update(c, { dt: Infinity });
  assert.deepEqual(shown(), ['coffre']);
  c.open = true;
  view.update(c, { dt: Infinity });
  assert.deepEqual(shown(), ['coffre_ouvert']);
});

test('dispose : le groupe quitte la scène, les matériaux sont libérés, pas les textures partagées', () => {
  const scene = new Scene(), view = buildFloor(decor, scene, makeLightUniforms(), FLOORS[0]);
  assert.deepEqual(scene.children, [view.group]);
  view.dispose();
  assert.equal(scene.children.length, 0);
  assert.ok(view.pieces.every(p => p.sprite.mesh.material.disposed));
});

test('mémoire : toutes les planches de décor < 10 Mo, côtés ≤ 4096', () => {
  let bytes = 0;
  for (const name of Object.keys(index)) {
    const b = readFileSync(new URL(`${name}.png`, ASSETS)), w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    assert.deepEqual([w, h], [index[name].width, index[name].height], name);
    assert.ok(Math.max(w, h) <= 4096);
    bytes += textureBytes(w, h);
  }
  assert.ok(bytes < 10 * 2 ** 20, `${bytes}`);
});

test('escalier : fermé sous sa grille et infranchissable ; ouvert, marches visibles, lueur, on y entre', () => {
  const f = generateFloor(5, 0), { gx, gy } = f.stairs, u = makeLightUniforms();
  const view = buildFloor(decor, new Scene(), u, f), blocked = collision(f, decor);
  const shown = () => view.pieces.filter(p => p.kind === 'stairs' && p.sprite.mesh.visible).map(p => p.name);
  const room = f.rooms.find(r => r.kind === 'stairs');
  const near = { gx: room.x + 1, gy: room.y + 1 };
  view.update(near);
  assert.deepEqual([shown(), blocked(gx, gy), u.lights.value[5].w], [['escalier_ferme'], true, 0]);
  f.stairs.open = true;
  view.update(near);
  assert.deepEqual([shown(), blocked(gx, gy)], [['escalier'], false]);
  assert.ok(u.lights.value[5].w > 1);
  view.update(f.start);                        // salle quittée : la lueur s'assombrit avec elle
  assert.ok(u.lights.value[5].w < 1);
});
