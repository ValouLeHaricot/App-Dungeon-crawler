// La carte de l'étage : mini-carte en bas à gauche, centrée sur le chevalier, et la même agrandie sur tout l'écran.
// Même vue de biais que le sol : le haut de l'écran est en haut de la carte. Elle ne montre que ce que le brouillard
// (brouillard.js) a découvert. D'abord les fonctions pures, puis le dessin (toile 2D, rien sur le GPU du jeu).
import { TILE, gridToScreen, gridDirection } from '../iso.js';

/** Mini-carte : demi-largeur d'une case, en pixels de carte (un pixel CSS, soit un pixel du jeu sur iPhone). */
export const MINI = { half: 6 };
const FULL = { min: 4, max: 16, margin: 8 };      // carte agrandie : demi-largeurs permises, marge autour
const TAP = { move: 10, ms: 600 };                // toucher bref : pas plus loin que la zone morte du joystick ; un pouce lent compte

const tile = v => Math.floor(v + 0.5);
const key = (gx, gy) => `${gx},${gy}`;

/** Centre de la case (gx, gy) sur la carte, comme gridToScreen ; `half` (pair) : demi-largeur d'une case. */
export function project(gx, gy, half) {
  const s = gridToScreen(gx, gy), k = 2 * half / TILE.w;
  return { x: s.x * k, y: s.y * k };
}

/** Sens de marche à l'écran (vecteur unitaire, y vers le bas) de la direction de sprite `dir`. */
export function headingOf(dir) {
  const g = gridDirection(dir), s = gridToScreen(g.gx, g.gy), n = Math.hypot(s.x, s.y);
  return { x: s.x / n, y: s.y / n };
}

/**
 * Ce que montre la carte. `state` : { floor, fog, player: { gx, gy, dir }, foes: monstres en vue [{ gx, gy }] }.
 * → { cells: [{ gx, gy, lit, walls: { north, west, south, east } }], chests, stairs (ou null), foes, hero }.
 */
export function mapView({ floor, fog, player, foes }) {
  const isFloor = (gx, gy) => gx >= 0 && gy >= 0 && gx < floor.w && gy < floor.h && floor.floor[gy * floor.w + gx] === 1;
  const cells = [], seen = c => fog.seen.has(key(c.gx, c.gy)), mark = ({ gx, gy, open }) => ({ gx, gy, open: !!open });
  for (let gy = 0; gy < floor.h; gy++) {
    for (let gx = 0; gx < floor.w; gx++) {
      if (!isFloor(gx, gy) || !seen({ gx, gy })) continue;
      cells.push({ gx, gy, lit: fog.shade(gx, gy) === 1,
        walls: { north: !isFloor(gx, gy - 1), west: !isFloor(gx - 1, gy), south: !isFloor(gx, gy + 1), east: !isFloor(gx + 1, gy) } });
    }
  }
  return {
    cells, chests: floor.chests.filter(seen).map(mark), stairs: seen(floor.stairs) ? mark(floor.stairs) : null,
    foes: foes.map(f => ({ gx: tile(f.gx), gy: tile(f.gy) })), hero: { gx: tile(player.gx), gy: tile(player.gy), dir: player.dir },
  };
}

/** Tout ce qui, en changeant, oblige à redessiner la carte de cet étage. */
export function mapKey({ floor, fog, player, foes }) {
  return [tile(player.gx), tile(player.gy), player.dir, fog.seen.size, !!floor.stairs.open, floor.chests.filter(c => c.open).length,
    ...foes.map(f => key(tile(f.gx), tile(f.gy)))].join(' ');
}

/** Plus grande échelle à laquelle `cells` tient dans `w` × `h`, centré : { half, x, y } (décalage de `project`). */
export function fitMap(cells, w, h) {
  const across = cells.map(c => c.gx - c.gy), down = cells.map(c => c.gx + c.gy);
  const [l, r, t, b] = [Math.min(...across) - 1, Math.max(...across) + 1, Math.min(...down) - 1, Math.max(...down) + 1];
  const room = Math.min((w - 2 * FULL.margin) / (r - l), 2 * (h - 2 * FULL.margin) / (b - t));
  const half = Math.min(FULL.max, Math.max(FULL.min, 2 * Math.floor(room / 2)));
  return { half, x: Math.round((w - (l + r) * half) / 2), y: Math.round((h - (t + b) * half / 2) / 2) };
}

/** Distingue un toucher bref d'un glissé (le joystick) ou d'un doigt qui reste posé. Temps en ms, positions en pixels CSS. */
export class TapWatch {
  constructor() { this.press = null; }

  down(id, x, y, time) { this.press = { id, x, y, time, still: true }; }

  move(id, x, y) {
    const p = this.press;
    if (p?.id === id && Math.hypot(x - p.x, y - p.y) > TAP.move) p.still = false;
  }

  cancel(id) { if (this.press?.id === id) this.press = null; }

  /** Le doigt `id` se lève : vrai si c'était un toucher bref. */
  up(id, time) {
    const p = this.press;
    if (p?.id !== id) return false;
    this.press = null;
    return p.still && time - p.time <= TAP.ms;
  }
}

/**
 * Avale le `click` du toucher qui referme la carte : elle n'est plus là, il tomberait sur ce qu'elle cachait (le sac).
 * `arm()` pendant son `pointerdown` ; le `pointerdown` suivant désarme (un glissé ne donne pas de clic). En capture sur
 * `root` (window) : peu importe quand le clic arrive et sur quel élément.
 */
export class ClickGuard {
  constructor(root) {
    this.armed = false;
    root.addEventListener('pointerdown', () => { this.armed = false; }, true);
    root.addEventListener('click', e => {
      if (!this.armed) return;
      this.armed = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);
  }

  arm() { this.armed = true; }
}

// --- dessin -----------------------------------------------------------------------------------------

// Couleurs de la palette (assets/palette.json). En vue, puis déjà vu.
const INK = '#03030b';
const GROUND = ['#6e5349', '#453635'], BACK_WALL = ['#d6bba6', '#80675f'], FRONT_WALL = ['#95807f', '#5a453f'];
const COLORS = { o: '#f29936', c: '#f9e3a4', g: '#b5a09e', b: '#c86b2b', d: '#80675f', r: '#95291e', w: '#faf4de' };
// Repères, un caractère par pixel ; point : vide. Un liseré sombre les détache du sol.
const ICONS = {
  gate: ['ggggggg', 'g.g.g.g', 'ggggggg', 'g.g.g.g', 'g.g.g.g'],
  stairs: ['oo.....', 'oooo...', 'ccoooo.', 'ooccooo', 'ooooccc'],
  chest: ['.bbbbb.', 'bbbbbbb', 'ccccccc', 'bbbcbbb', 'bbbbbbb'],
  empty: ['ddddddd', 'd.....d', 'ddddddd', 'd.....d', 'ddddddd'],
  foe: ['..rrrrr..', '.rrrrrrr.', 'rrccrccrr', 'rrccrccrr', 'rrrrrrrrr', '.rr.r.rr.'],
};

/** Pixels [x, y, couleur] d'un repère, autour de son centre. */
const iconPixels = rows => rows.flatMap((row, y) => [...row].flatMap((c, x) => (c === '.' ? [] : [[x - (row.length >> 1), y - (rows.length >> 1), COLORS[c]]])));

/** Le chevalier : une goutte claire, la pointe dans le sens de marche. */
function heroPixels(dir) {
  const h = headingOf(dir), out = [];
  for (let y = -7; y <= 7; y++) {
    for (let x = -7; x <= 7; x++) {
      const along = x * h.x + y * h.y, aside = Math.abs(x * h.y - y * h.x);
      if (Math.hypot(x, y) <= 2.6 || (along > 0 && along <= 6.5 && aside <= 3.1 * (1 - along / 7))) out.push([x, y, COLORS.w]);
    }
  }
  return out;
}

const PIXELS = Object.fromEntries(Object.entries(ICONS).map(([name, rows]) => [name, iconPixels(rows)]));
const HEROES = Array.from({ length: 8 }, (_, dir) => heroPixels(dir));

/** Dessine `view` (mapView) dans `ctx`, `w` × `h` pixels de carte ; `place` : { half, x, y } (fitMap), `size` : pixels de carte par pixel de repère. */
export function drawMap(ctx, view, w, h, { half, size, x: ox, y: oy }) {
  const rect = (color, x, y, rw, rh) => { ctx.fillStyle = color; ctx.fillRect(x, y, rw, rh); };
  const at = c => { const p = project(c.gx, c.gy, half); return { x: p.x + ox, y: p.y + oy }; };
  const near = view.cells.map(c => ({ ...c, ...at(c) })).filter(c => c.x > -half && c.x < w + half && c.y > -half && c.y < h + half);
  ctx.clearRect(0, 0, w, h);
  for (const c of near) {
    // Losange 2:1 par rangées : ceux des cases voisines s'emboîtent sans trou.
    for (let row = 0; row < half; row++) {
      const side = 2 * Math.min(row, half - 1 - row) + 1;
      rect(GROUND[c.lit ? 0 : 1], c.x - side, c.y - half / 2 + row, 2 * side, 1);
    }
  }
  // Murs du fond hauts, bords avant fins, comme dans la salle : par marches de deux pixels.
  const tall = Math.max(2, half / 2);
  for (const { x, y, lit, walls } of near) {
    const back = BACK_WALL[lit ? 0 : 1], front = FRONT_WALL[lit ? 0 : 1];
    for (let i = 0; i < half; i += 2) {
      const down = i / 2, top = y - half / 2 + down - tall + 1, low = y + down;
      if (walls.north) rect(back, x + i, top, 2, tall);
      if (walls.west) rect(back, x - i - 2, top, 2, tall);
      if (walls.south) rect(front, x - half + i, low, 2, 1);
      if (walls.east) rect(front, x + half - i - 2, low, 2, 1);
    }
  }
  const stamp = (pixels, c) => {
    const p = at(c);
    for (const [x, y] of pixels) rect(INK, p.x + (x - 1) * size, p.y + (y - 1) * size, 3 * size, 3 * size);
    for (const [x, y, color] of pixels) rect(color, p.x + x * size, p.y + y * size, size, size);
  };
  if (view.stairs) stamp(PIXELS[view.stairs.open ? 'stairs' : 'gate'], view.stairs);
  for (const c of view.chests) stamp(PIXELS[c.open ? 'empty' : 'chest'], c);
  for (const f of view.foes) stamp(PIXELS.foe, f);
  stamp(HEROES[view.hero.dir], view.hero);
}

export class FloorMap {
  /** `mini`, `full` : éléments de la page, une toile dans chacun ; `setOpen(oui)` → état obtenu (l'ouverture peut être refusée). */
  constructor({ mini, full, setOpen }) {
    Object.assign(this, { mini, full, setOpen });
    this.open = false;
    this.draws = 0;               // dessins faits (vérification)
    this.fog = null;
    this.last = new Map();        // élément → ce qu'il montre
  }

  toggle(open = !this.open) {
    if (open === this.open) return;
    this.open = this.setOpen(open);
    this.full.hidden = !this.open;
  }

  /** À chaque image de l'étage ; ne dessine que si quelque chose a changé. `state` : voir mapView. */
  update(state) {
    if (state.fog !== this.fog) { this.fog = state.fog; this.last.clear(); }       // autre étage
    const el = this.open ? this.full : this.mini, canvas = el.querySelector('canvas');
    const [w, h] = this.open ? [canvas.clientWidth, canvas.clientHeight] : [canvas.width, canvas.height];
    const now = `${mapKey(state)} ${w} ${h}`;
    if (!w || now === this.last.get(el)) return;
    this.last.set(el, now);
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    const view = mapView(state), centre = project(view.hero.gx, view.hero.gy, MINI.half);
    const place = this.open ? { size: 2, ...fitMap(view.cells, w, h) } : { size: 1, half: MINI.half, x: (w >> 1) - centre.x, y: (h >> 1) - centre.y };
    drawMap(canvas.getContext('2d'), view, w, h, place);
    this.draws++;
  }
}
