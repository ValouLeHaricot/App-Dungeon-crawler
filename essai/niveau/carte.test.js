import { test } from 'node:test';
import assert from 'node:assert/strict';
import './faux-three.js';
import { MINI, project, mapView, fitMap, mapKey, headingOf, TapWatch, ClickGuard, FloorMap } from './carte.js';
import { generateFloor } from './etage.js';
import { Fog, visibility, exitCells } from './brouillard.js';
import { gridToScreen, gridDirection } from '../iso.js';

const { Adventure } = await import('./aventure.js');

const key = (gx, gy) => `${gx},${gy}`;
const look = (floor, fog, pos) => { fog.update(visibility(floor, pos), exitCells(floor, pos)); return fog; };
const at = (floor, pos, more = {}) => ({ floor, fog: look(floor, new Fog(), pos), player: { ...pos, dir: 0 }, foes: [], ...more });

test('orientée comme l’écran : même projection que le sol, à l’échelle', () => {
  for (const half of [4, MINI.half, 10]) {
    for (const [gx, gy] of [[0, 0], [1, 0], [0, 1], [5, 2], [3, 9]]) {
      const s = gridToScreen(gx, gy), m = project(gx, gy, half), k = half / gridToScreen(1, 0).x;
      assert.deepEqual(m, { x: s.x * k, y: s.y * k });
      assert.ok(Number.isInteger(m.x) && Number.isInteger(m.y));
    }
  }
});

test('sens de marche : celui de l’écran, dans les 8 directions', () => {
  for (let dir = 0; dir < 8; dir++) {
    const g = gridDirection(dir), s = gridToScreen(g.gx, g.gy), h = headingOf(dir);
    assert.ok(Math.abs(Math.hypot(h.x, h.y) - 1) < 1e-9 && Math.abs(h.x * s.y - h.y * s.x) < 1e-6 && h.x * s.x + h.y * s.y > 0);
  }
  assert.ok(headingOf(0).y > 0.99 && headingOf(2).x < -0.99 && headingOf(4).y < -0.99 && headingOf(6).x > 0.99);
});

test('au départ : la salle et l’amorce de ses couloirs, rien d’autre ; murs aux bords, pas aux sorties', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const floor = generateFloor(seed, seed % 3), state = at(floor, floor.start), view = mapView(state);
    const room = floor.rooms.find(r => r.kind === 'start'), inRoom = c => c.gx >= room.x && c.gx < room.x + room.w && c.gy >= room.y && c.gy < room.y + room.h;
    assert.deepEqual(new Set(view.cells.map(c => key(c.gx, c.gy))), state.fog.seen);
    for (const c of view.cells) {
      assert.equal(c.lit, inRoom(c));
      const isFloor = (x, y) => floor.floor[y * floor.w + x] === 1;
      assert.deepEqual(c.walls, { north: !isFloor(c.gx, c.gy - 1), west: !isFloor(c.gx - 1, c.gy), south: !isFloor(c.gx, c.gy + 1), east: !isFloor(c.gx + 1, c.gy) });
    }
    assert.deepEqual([view.chests, view.stairs], [[], null]);        // ils sont dans d'autres salles
  }
});

test('la découverte grandit en marchant et ne se perd jamais ; couloirs compris', () => {
  const floor = generateFloor(5, 0), fog = new Fog(), counts = [];
  look(floor, fog, floor.start);
  for (const [gx, gy] of floor.corridors[0]) {
    const before = new Set(mapView({ floor, fog, player: { gx, gy, dir: 0 }, foes: [] }).cells.map(c => key(c.gx, c.gy)));
    look(floor, fog, { gx, gy });
    const after = new Set(mapView({ floor, fog, player: { gx, gy, dir: 0 }, foes: [] }).cells.map(c => key(c.gx, c.gy)));
    assert.ok([...before].every(c => after.has(c)));
    counts.push(after.size);
  }
  assert.ok(counts.at(-1) > counts[0]);
});

test('escalier et coffres : une fois leur case vue, avec leur état', () => {
  const floor = generateFloor(3, 1), chest = floor.chests[0], fog = look(floor, new Fog(), chest);
  const see = () => mapView({ floor, fog, player: { ...floor.start, dir: 0 }, foes: [] });
  assert.deepEqual(see().chests, [{ gx: chest.gx, gy: chest.gy, open: false }]);
  chest.open = true;
  assert.equal(see().chests[0].open, true);
  assert.equal(see().stairs, null);
  look(floor, fog, floor.stairs);
  assert.deepEqual(see().stairs, { gx: floor.stairs.gx, gy: floor.stairs.gy, open: false });
  floor.stairs.open = true;
  assert.equal(see().stairs.open, true);
});

test('carte agrandie : tout ce qui est découvert tient, centré, aussi grand que possible', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const floor = generateFloor(seed, seed % 3), fog = new Fog();
    for (let gy = 0; gy < floor.h; gy++) for (let gx = 0; gx < floor.w; gx++) if (floor.floor[gy * floor.w + gx]) fog.seen.add(key(gx, gy));
    for (const some of [false, true]) {
      const { cells } = mapView(some ? at(floor, floor.start) : { floor, fog, player: { ...floor.start, dir: 0 }, foes: [] });
      for (const [w, h] of [[360, 480], [393, 640], [430, 760]]) {
        const { half, x, y } = fitMap(cells, w, h), xs = [], ys = [];
        for (const c of cells) { const p = project(c.gx, c.gy, half); xs.push(p.x + x - half, p.x + x + half); ys.push(p.y + y - half / 2, p.y + y + half / 2); }
        const [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        assert.ok(half % 2 === 0 && half >= 4 && l >= 0 && r <= w && t >= 0 && b <= h, `graine ${seed} : ${half} ${[l, r, t, b]} dans ${w} × ${h}`);
        assert.ok(Math.abs(l - (w - r)) <= 2 && Math.abs(t - (h - b)) <= 2);
      }
    }
  }
});

test('à redessiner : case ou sens du chevalier, case découverte, coffre, escalier, monstre en vue qui change de case ; sinon non', () => {
  const floor = generateFloor(3, 0), state = at(floor, floor.start), base = mapKey(state);
  const { gx, gy } = floor.start;
  assert.equal(mapKey({ ...state, player: { gx: gx + 0.3, gy: gy - 0.3, dir: 0 } }), base);
  const foes = [{ gx: gx + 1, gy }];
  const others = [
    mapKey({ ...state, player: { gx: gx + 0.6, gy, dir: 0 } }), mapKey({ ...state, player: { gx, gy, dir: 3 } }),
    mapKey({ ...state, foes }), mapKey({ ...state, foes: [{ gx: gx + 1.6, gy }] }),
  ];
  assert.equal(mapKey({ ...state, foes: [{ gx: gx + 1.4, gy }] }), others[2]);
  state.fog.seen.add('1,1'); others.push(mapKey(state));
  floor.chests[0].open = true; others.push(mapKey(state));
  floor.stairs.open = true; others.push(mapKey(state));
  assert.equal(new Set([base, ...others]).size, others.length + 1);
});

test('toucher bref ou glissé', () => {
  const taps = new TapWatch(), tap = (...moves) => {
    taps.down(1, 50, 700, 1000);
    for (const [x, y] of moves) taps.move(1, x, y);
    return taps.up(1, 1150);
  };
  assert.equal(tap(), true);
  assert.equal(tap([54, 705]), true);              // le pouce tremble : dans la zone morte du joystick
  assert.equal(tap([80, 700]), false);
  assert.equal(tap([80, 700], [50, 700]), false);  // parti et revenu : c'était une marche
  taps.down(1, 50, 700, 1000);
  assert.equal(taps.up(1, 1900), false);           // doigt resté posé
  assert.equal(taps.up(1, 1901), false);           // déjà levé
  taps.down(1, 50, 700, 1000);
  assert.equal(taps.up(2, 1100), false);           // un autre doigt
  taps.cancel(1);
  assert.equal(taps.up(1, 1100), false);
});

test('le toucher qui referme la carte : son clic, où qu’il tombe, est avalé ; le toucher suivant est libre', () => {
  // Même élément pour tout : la capture passe avant, comme sur `window` au-dessus de la page.
  const page = new EventTarget(), guard = new ClickGuard(page);
  let clicks = 0;
  page.addEventListener('click', () => { clicks++; });
  const fire = type => page.dispatchEvent(new Event(type, { cancelable: true }));
  const press = closing => { fire('pointerdown'); if (closing) guard.arm(); };
  press(false); fire('click');
  assert.equal(clicks, 1);
  press(true); fire('pointerup'); fire('click');
  assert.equal(clicks, 1);
  fire('click');                                   // un seul est avalé
  assert.equal(clicks, 2);
  press(true); fire('pointerup');                  // glissé : aucun clic n'est venu
  press(false); fire('pointerup'); fire('click');
  assert.equal(clicks, 3);
});

test('sac et carte agrandie ne s’ouvrent jamais ensemble', () => {
  const a = Object.assign(Object.create(Adventure.prototype), { busy: false, bagOpen: false, mapOpen: false });
  assert.deepEqual([a.setMap(true), a.setBag(true), a.bagOpen, a.paused], [true, false, false, true]);
  assert.deepEqual([a.setMap(false), a.setBag(true), a.setMap(true), a.setBag(false), a.paused], [false, true, false, false, false]);
});

/** Élément factice : une toile qui compte ses dessins. */
function fakePage() {
  const canvas = w => {
    const c = { clientWidth: w, clientHeight: w, width: w, height: w, clears: 0, rects: [] };
    const ctx = { fillStyle: '', clearRect() { c.clears++; c.rects = []; }, fillRect(...r) { c.rects.push([this.fillStyle, ...r]); } };
    c.getContext = () => ctx;
    return c;
  };
  const el = w => { const c = canvas(w), title = { textContent: '' }; return { canvas: c, title, hidden: true, querySelector: s => (s === 'canvas' ? c : title), contains: t => t === c }; };
  return { mini: el(90), full: el(300) };
}

test('dessin : une fois par changement, tout en pixels entiers ; grande carte à l’ouverture, seulement si la partie l’accepte', () => {
  const floor = generateFloor(3, 0), page = fakePage(), state = at(floor, floor.start);
  let allowed = true;
  const map = new FloorMap({ ...page, setOpen: open => open && allowed });
  for (let i = 0; i < 50; i++) map.update(state);
  assert.equal(page.mini.canvas.clears, 1);
  assert.ok(page.mini.canvas.rects.length > 20 && page.mini.canvas.rects.flatMap(r => r.slice(1)).every(Number.isInteger));
  state.player.gx += 1;
  map.update(state);
  assert.equal(page.mini.canvas.clears, 2);
  allowed = false;
  map.toggle(true);
  assert.deepEqual([map.open, page.full.hidden], [false, true]);
  allowed = true;
  map.toggle(true);
  map.update(state);
  map.update(state);
  assert.deepEqual([map.open, page.full.hidden, page.full.canvas.clears, page.full.canvas.width], [true, false, 1, 300]);
  map.toggle(false);
  map.update(state);
  assert.deepEqual([map.open, page.full.hidden, page.mini.canvas.clears], [false, true, 2]);     // rien n'a changé dessous
  // Étage suivant : brouillard neuf, même case et même nombre de cases vues par hasard : redessinée quand même.
  map.update({ ...state, fog: Object.assign(new Fog(), { seen: state.fog.seen, visible: state.fog.visible }) });
  assert.equal(page.mini.canvas.clears, 3);
});
