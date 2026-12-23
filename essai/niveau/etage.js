// Générateur d'étage (spec niveau, section 6) : salles rectangulaires, couloirs d'une case, boucles,
// monstres, coffres et décor. Module pur, reproductible : même graine et même étage → même résultat.
// La graine est un entier 32 bits, signé ou non (−1 et 4294967295 donnent le même étage) ; autre chose
// est refusé.
//
// Repère : la case (gx, gy), son centre en coordonnées entières, comme iso.js. `floor` est rangé ligne
// par ligne : la case (gx, gy) est à l'index gy * w + gx (1 = sol). Le bord de la grille est toujours vide.
//   rooms      { x, y, w, h, kind } : cases x … x + w − 1, y … y + h − 1.
//   corridors  cases [gx, gy] dans l'ordre d'une salle à l'autre, hors des salles : les deux bouts
//              touchent chacun leur salle. Deux couloirs ne se touchent jamais.
//   guard      { room, gx, gy, encounter } : `room` est un index dans `rooms`, (gx, gy) sa case.
//   props      { name, gx, gy } ; `squelette_sol` est à plat, on marche dessus ; une bannière a aussi `side` et pend au-dessus d'un tonneau.
//   chests     { gx, gy } ; mettre `open` à true quand il est ouvert (isBlocked le relit à chaque appel).
//   stairs     { gx, gy } ; mettre `open` à true quand le gardien est vaincu (relu par rendu-etage.js).
//   side       mur du fond de la case : 'right' = arête nord (gy − 1), 'left' = arête ouest (gx − 1).
import { makeRng } from '../regles/util.js';
import { SIGHT, lineOfSight } from '../monstre.js';
import { allowedGroups } from '../memoire.js';

const ROOM_GAP = 4;               // cases vides entre deux salles : aucun mur haut ne cache une autre salle
const MAX_GAP = 5;                // au plus, entre une nouvelle salle et celle à côté de laquelle on la pose
const AREA = { 6: 25, 7: 27, 8: 29 };   // côté de la zone de pose selon le nombre de salles
const MARGIN = 2;                 // cases vides autour de cette zone (un couloir peut en faire le tour)
const MAX_CORRIDOR = 12;          // cases : ≈ 10 s de marche (ruling N10)
const MIN_TO_STAIRS = 3;          // couloirs entre l'entrée et l'escalier, au moins
const MIN_DETOUR = 3;             // une boucle évite un détour d'au moins 3 couloirs (4 salles ou plus)
const WALL_REACH = 3;             // cases cachées derrière un mur du fond, en diagonale (284 px / 80)
const HIDDEN_COST = 3, TURN_COST = 2;   // tracé des couloirs, en cases de détour acceptées
const PATROL_CLEARANCE = 0.35;    // cases libres autour d'une patrouille (rayon des monstres : 0,25)
const SAFE = SIGHT + 2;           // cases : aucun monstre plus près de l'entrée
const MAX_TRIES = 2000;

// Taille des groupes (1, 2, 3 monstres) et part de rondes en couloir, par étage.
const GROUP_SIZES = [[[1, 70], [2, 25], [3, 5]], [[1, 45], [2, 38], [3, 17]], [[1, 25], [2, 43], [3, 32]]];
const CORRIDOR_PATROLS = 0.35;

const WALKABLE = new Set(['squelette_sol']);   // accessoires à plat : on marche dessus (ruling N9)

const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const key = (gx, gy) => `${gx},${gy}`;
const cellKey = c => key(c.gx, c.gy);
const distance = (a, b) => Math.hypot(a.gx - b.gx, a.gy - b.gy);

const isFloor = (f, gx, gy) => gx >= 0 && gy >= 0 && gx < f.w && gy < f.h && f.floor[gy * f.w + gx] === 1;

/** (gx, gy) → vrai si la case est infranchissable : hors sol, accessoire debout ou coffre fermé. */
export function isBlocked(floor) {
  const props = new Set(floor.props.filter(p => !WALKABLE.has(p.name)).map(cellKey));
  const chests = new Map(floor.chests.map(c => [cellKey(c), c]));
  return (gx, gy) => {
    if (!isFloor(floor, gx, gy) || props.has(key(gx, gy))) return true;
    const chest = chests.get(key(gx, gy));
    return chest !== undefined && !chest.open;
  };
}

/** Cases "gx,gy" libres où l'on peut aller depuis `from`, de côté en côté (jamais par un coin). */
export function reachable(floor, from) {
  return flood(isBlocked(floor), from);
}

function flood(blocked, from) {
  const seen = new Set([cellKey(from)]), queue = [[from.gx, from.gy]];
  for (const [gx, gy] of queue) {
    for (const [dx, dy] of SIDES) {
      const k = key(gx + dx, gy + dy);
      if (seen.has(k) || blocked(gx + dx, gy + dy)) continue;
      seen.add(k);
      queue.push([gx + dx, gy + dy]);
    }
  }
  return seen;
}

export function generateFloor(seed, floorIndex) {
  if (!Number.isInteger(seed) || seed < -(2 ** 31) || seed >= 2 ** 32) {
    throw new RangeError(`graine invalide : ${seed} (entier 32 bits attendu)`);
  }
  if (![0, 1, 2].includes(floorIndex)) throw new RangeError(`étage invalide : ${floorIndex} (0, 1 ou 2 attendu)`);
  const rng = makeRng(Math.imul(seed, 0x9e3779b1) ^ Math.imul(floorIndex + 1, 0x85ebca6b));
  for (let i = 0; i < MAX_TRIES; i++) {
    const plan = layOut(rng);
    const floor = plan && furnish(plan, floorIndex, rng);
    if (floor) return floor;
  }
  throw new Error(`étage impossible : graine ${seed}, étage ${floorIndex}`);
}

// --- plan : salles, couloirs, rôles ---------------------------------------------------------------

/** Salles et couloirs d'un essai ({ w, h, floor, rooms, corridors, links }), ou null s'il ne convient pas. */
function layOut(rng) {
  const rooms = placeRooms(rng.int(6, 8), rng);
  if (!rooms) return null;
  const router = new Router(rooms);
  const links = [], corridors = [];
  const connect = (a, b) => {
    const cells = router.route(a, b);
    if (!cells) return;
    router.add(cells);
    links.push([a, b]);
    corridors.push(cells);
  };
  const pairs = [];
  rooms.forEach((r, a) => rooms.slice(0, a).forEach((s, b) => pairs.push({ a, b, d: roomGap(r, s) + rng.range(0, 3) })));
  pairs.sort((p, q) => p.d - q.d);
  // D'abord relier toutes les salles par les couloirs les plus courts, puis fermer 1 à 3 boucles.
  for (const { a, b } of pairs) if (hopsFrom(a, rooms, links)[b] === Infinity) connect(a, b);
  if (hopsFrom(0, rooms, links).includes(Infinity)) return null;
  const wanted = links.length + rng.int(1, 3);
  for (const { a, b } of pairs) {
    if (links.length < wanted && hopsFrom(a, rooms, links)[b] >= MIN_DETOUR) connect(a, b);
  }
  if (links.length < rooms.length) return null;
  return crop(rooms, corridors, links);
}

/** Salles posées une à une, chacune en face d'un côté d'une salle déjà là : les couloirs restent courts. */
function placeRooms(count, rng) {
  const rooms = [], last = size => MARGIN + AREA[count] - size;
  for (let tries = 0; tries < 300 && rooms.length < count; tries++) {
    const w = rng.int(4, 7), h = rng.int(4, 7);
    let x = rng.int(MARGIN, last(w)), y = rng.int(MARGIN, last(h));
    if (rooms.length) {
      const beside = rng.pick(rooms), gap = rng.int(ROOM_GAP, MAX_GAP), before = rng.chance(0.5);
      if (rng.chance(0.5)) {
        x = before ? beside.x - gap - w : beside.x + beside.w + gap;
        y = rng.int(beside.y - h + 1, beside.y + beside.h - 1);
      } else {
        y = before ? beside.y - gap - h : beside.y + beside.h + gap;
        x = rng.int(beside.x - w + 1, beside.x + beside.w - 1);
      }
    }
    const inArea = x >= MARGIN && y >= MARGIN && x <= last(w) && y <= last(h);
    if (inArea && rooms.every(r => roomGap(r, { x, y, w, h }) >= ROOM_GAP)) rooms.push({ x, y, w, h, kind: 'normal' });
  }
  return rooms.length === count ? rooms : null;
}

/** Cases vides entre deux salles (sur l'axe où elles sont le plus écartées). */
const roomGap = (r, s) => Math.max(r.x - s.x - s.w, s.x - r.x - r.w, r.y - s.y - s.h, s.y - r.y - r.h);

/** Nombre de couloirs de la salle `from` à chaque salle (Infinity : pas reliée). */
function hopsFrom(from, rooms, links) {
  const dist = rooms.map(() => Infinity), queue = [from];
  dist[from] = 0;
  for (const r of queue) {
    for (const [a, b] of links) {
      if (a !== r && b !== r) continue;
      const next = a === r ? b : a;
      if (dist[next] === Infinity) { dist[next] = dist[r] + 1; queue.push(next); }
    }
  }
  return dist;
}

// Cases que le mur du fond d'une case (0, 0) peut cacher, en décalages vers l'arrière.
const HIDDEN = [];
for (let k = 1; k <= WALL_REACH; k++) HIDDEN.push([k, k], [k - 1, k], [k, k - 1]);

/**
 * Tracé des couloirs : le chemin le moins cher entre deux salles, à une case vide au moins de tout
 * autre sol, qui évite les virages et les cases cachées par un mur haut (ou dont le mur en cacherait).
 */
class Router {
  constructor(rooms) {
    this.rooms = rooms;
    this.side = AREA[rooms.length] + 2 * MARGIN;
    this.near = new Int32Array(this.side ** 2);     // bits des salles à une case ; −1 : couloir voisin
    this.cost = new Int32Array(this.side ** 2).fill(1);
    rooms.forEach((r, i) => {
      for (let y = r.y - 1; y <= r.y + r.h; y++) for (let x = r.x - 1; x <= r.x + r.w; x++) this.near[y * this.side + x] |= 1 << i;
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) this.addCosts(x, y);
    });
  }

  inside(x, y) { return x >= 1 && y >= 1 && x < this.side - 1 && y < this.side - 1; }

  addCosts(x, y) {
    for (const [dx, dy] of HIDDEN) {
      for (const s of [-1, 1]) {
        if (this.inside(x + s * dx, y + s * dy)) this.cost[(y + s * dy) * this.side + x + s * dx] += HIDDEN_COST;
      }
    }
  }

  add(cells) {
    for (const [x, y] of cells) {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) this.near[(y + j) * this.side + x + i] = -1;
      this.addCosts(x, y);
    }
  }

  /** Cases du couloir de la salle `a` à la salle `b`, ou null. Dijkstra sur (case, direction). */
  route(a, b) {
    const { side, near, cost } = this;
    const from = this.rooms[a], to = this.rooms[b];
    const inTo = (x, y) => x >= to.x && y >= to.y && x < to.x + to.w && y < to.y + to.h;
    const best = new Int32Array(side * side * 4).fill(-1), previous = new Int32Array(side * side * 4).fill(-1);
    const buckets = [];
    const push = (state, total, parent) => {
      if (best[state] >= 0 && best[state] <= total) return;
      best[state] = total;
      previous[state] = parent;
      (buckets[total] ??= []).push(state);
    };
    // Départ : chaque case collée à un côté de la salle, en s'en éloignant.
    const leave = (x, y, dir) => {
      const cell = y * side + x;
      if (this.inside(x, y) && near[cell] === 1 << a) push(cell * 4 + dir, cost[cell], -1);
    };
    for (let y = from.y; y < from.y + from.h; y++) { leave(from.x + from.w, y, 0); leave(from.x - 1, y, 2); }
    for (let x = from.x; x < from.x + from.w; x++) { leave(x, from.y + from.h, 1); leave(x, from.y - 1, 3); }
    for (let total = 0; total < buckets.length; total++) {
      for (const state of buckets[total] ?? []) {
        if (best[state] !== total) continue;
        const cell = state >> 2, dir = state & 3, x = cell % side, y = (cell - x) / side;
        if (near[cell] === 1 << b) return this.trace(state, previous);
        for (let d = 0; d < 4; d++) {
          if (d === (dir + 2) % 4) continue;
          const nx = x + SIDES[d][0], ny = y + SIDES[d][1], next = ny * side + nx;
          if (!this.inside(nx, ny)) continue;
          // Case libre, ou case collée à la salle d'arrivée et prise de face.
          const arrives = near[next] === 1 << b && inTo(nx + SIDES[d][0], ny + SIDES[d][1]);
          if (near[next] === 0 || arrives) push(next * 4 + d, total + cost[next] + (d === dir ? 0 : TURN_COST), state);
        }
      }
    }
    return null;
  }

  trace(state, previous) {
    const cells = [];
    for (; state >= 0; state = previous[state]) {
      const cell = state >> 2;
      cells.unshift([cell % this.side, Math.floor(cell / this.side)]);
    }
    return cells.length <= MAX_CORRIDOR ? cells : null;
  }
}

/** Ramène le plan à sa taille utile, une case de vide autour, et remplit `floor`. */
function crop(rooms, corridors, links) {
  const xs = rooms.flatMap(r => [r.x, r.x + r.w - 1]).concat(corridors.flat().map(c => c[0]));
  const ys = rooms.flatMap(r => [r.y, r.y + r.h - 1]).concat(corridors.flat().map(c => c[1]));
  const ox = Math.min(...xs) - 1, oy = Math.min(...ys) - 1;
  const w = Math.max(...xs) - ox + 2, h = Math.max(...ys) - oy + 2;
  const plan = {
    w, h, links, floor: new Uint8Array(w * h),
    rooms: rooms.map(r => ({ ...r, x: r.x - ox, y: r.y - oy })),
    corridors: corridors.map(c => c.map(([x, y]) => [x - ox, y - oy])),
  };
  for (const [gx, gy] of [...plan.rooms.flatMap(cellsOf).map(c => [c.gx, c.gy]), ...plan.corridors.flat()]) plan.floor[gy * w + gx] = 1;
  return plan;
}

function cellsOf(r) {
  return Array.from({ length: r.w * r.h }, (_, i) => ({ gx: r.x + i % r.w, gy: r.y + Math.floor(i / r.w) }));
}

/**
 * Entrée, escalier (le plus de couloirs depuis l'entrée) et salle gardée (juste avant l'escalier), ou null.
 * Une boucle au moins offre un autre chemin entre l'entrée et l'escalier ; une entrée d'où aucun couloir
 * n'est inévitable passe devant les autres.
 */
function chooseRoles({ rooms, links }, rng) {
  let fallback = null;
  for (const start of rng.shuffle(rooms.map((_, i) => i))) {
    const dist = hopsFrom(start, rooms, links), far = Math.max(...dist);
    if (far < MIN_TO_STAIRS) continue;
    const stairs = rng.pick(dist.flatMap((d, i) => (d === far ? [i] : [])));
    const toStairs = hopsFrom(stairs, rooms, links);
    const forced = links.filter(l => hopsFrom(start, rooms, links.filter(o => o !== l))[stairs] === Infinity).length;
    if (forced === far || (forced && fallback)) continue;
    const guard = rng.pick(dist.flatMap((d, i) => (d === far - 1 && toStairs[i] === 1 ? [i] : [])));
    const roles = { start, stairs, guard, onPath: rooms.map((_, i) => dist[i] + toStairs[i] === far) };
    if (!forced) return roles;
    fallback = roles;
  }
  return fallback;
}

// --- contenu : escalier, gardien, coffres, patrouilles, décor -------------------------------------

/** Étage complet à partir d'un plan, ou null si quelque chose d'obligatoire n'y trouve pas sa place. */
function furnish(plan, floorIndex, rng) {
  const roles = chooseRoles(plan, rng);
  if (!roles) return null;
  const rooms = plan.rooms.map((r, i) => ({ ...r, kind: ['start', 'stairs', 'guard'].find(k => roles[k] === i) ?? 'normal' }));
  const { w, h, floor, corridors } = plan;
  const wall = (gx, gy) => !isFloor(plan, gx, gy);
  const corridorCells = new Set(corridors.flat().map(([gx, gy]) => key(gx, gy)));
  const isEntrance = ({ gx, gy }) => SIDES.some(([dx, dy]) => corridorCells.has(key(gx + dx, gy + dy)));
  const atBackWall = ({ gx, gy }) => wall(gx, gy - 1) || wall(gx - 1, gy);

  const s = rooms[roles.start];
  const start = { gx: s.x + (s.w >> 1), gy: s.y + (s.h >> 1) };
  const hiddenFromStart = p => distance(p, start) >= SAFE && !lineOfSight(p, start, wall);

  // `solid` : cases où l'on ne passe pas, le gardien et l'escalier fermé compris. `keepClear` : cases
  // sans accessoire (entrées de salle, patrouilles, abords de l'escalier et des coffres).
  const solid = new Set(), keepClear = new Set([cellKey(start)]);
  const clearAround = ({ gx, gy }) => {
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) keepClear.add(key(gx + i, gy + j));
  };
  const total = floor.reduce((n, v) => n + v, 0);
  /** Pose des objets pleins ; refuse (faux) si une case prise ou réservée, ou si une case libre devient murée. */
  const put = cells => {
    if (cells.some(c => wall(c.gx, c.gy) || solid.has(cellKey(c)) || keepClear.has(cellKey(c)) || isEntrance(c))) return false;
    cells.forEach(c => solid.add(cellKey(c)));
    const open = flood((gx, gy) => wall(gx, gy) || solid.has(key(gx, gy)), start);
    const touched = cells.every(({ gx, gy }) => SIDES.some(([dx, dy]) => open.has(key(gx + dx, gy + dy))));
    if (open.size === total - solid.size && touched) return true;
    cells.forEach(c => solid.delete(cellKey(c)));
    return false;
  };
  const putOne = cells => cells.find(c => put([c])) ?? null;

  const stairsRoom = rooms[roles.stairs];
  const inCorner = c => wall(c.gx, c.gy - 1) && wall(c.gx - 1, c.gy);
  const stairs = putOne(rng.shuffle(cellsOf(stairsRoom).filter(c => atBackWall(c) && !inCorner(c))));
  if (!stairs) return null;
  clearAround(stairs);

  const g = rooms[roles.guard];
  const middle = { gx: g.x + (g.w - 1) / 2, gy: g.y + (g.h - 1) / 2 };
  const guardCell = putOne(cellsOf(g).filter(hiddenFromStart).sort((a, b) => distance(a, middle) - distance(b, middle)));
  if (!guardCell) return null;
  clearAround(guardCell);

  // Coffres : d'abord dans les salles à l'écart du plus court chemin, une par salle.
  const chests = [];
  const chestRooms = rng.shuffle(rooms.map((_, i) => i).filter(i => rooms[i].kind === 'normal'))
    .sort((a, b) => roles.onPath[a] - roles.onPath[b]);
  for (const i of chestRooms.slice(0, rng.int(1, 3))) {
    const chest = putOne(rng.shuffle(cellsOf(rooms[i]).filter(atBackWall)));
    if (chest) { chests.push(chest); clearAround(chest); }
  }
  if (!chests.length) return null;

  const monsters = [];
  const blocked = (gx, gy) => wall(gx, gy) || solid.has(key(gx, gy));
  const places = rng.shuffle(rooms.filter(r => r.kind === 'normal' || r.kind === 'stairs').map(cellsOf));
  const halls = rng.shuffle(corridors.map(c => c.map(([gx, gy]) => ({ gx, gy }))));
  const count = 3 + floorIndex + rng.int(0, 1);
  while (monsters.length < count && places.length + halls.length) {
    const cells = (places.length && !(halls.length && rng.chance(CORRIDOR_PATROLS)) ? places : halls).pop();
    const patrol = findPatrol(cells, blocked, hiddenFromStart, rng);
    if (!patrol) continue;
    for (const c of cellsAlong(patrol, PATROL_CLEARANCE)) keepClear.add(c);
    monsters.push({ patrol, encounter: { foes: drawGroup(floorIndex, rng), floorIndex } });
  }
  if (monsters.length < count) return null;

  const { props, torches } = decorate({ rooms, corridors, wall, put, rng });
  const boss = floorIndex === 2 ? { id: 'king', boss: true } : { id: 'jailer', elite: true };
  return {
    w, h, floor, rooms, corridors, start, stairs,
    guard: { room: roles.guard, ...guardCell, encounter: { foes: [boss], floorIndex } },
    props, chests, torches, monsters,
  };
}

/** Points le long du segment, tous les dixièmes de case. */
function pointsAlong([a, b]) {
  const n = Math.max(1, Math.ceil(distance(a, b) / 0.1));
  return Array.from({ length: n + 1 }, (_, i) => ({ gx: a.gx + (b.gx - a.gx) * i / n, gy: a.gy + (b.gy - a.gy) * i / n }));
}

/** Cases "gx,gy" que touche un carré de demi-côté `margin` qui suit le segment. */
function cellsAlong(segment, margin) {
  const cells = new Set();
  for (const p of pointsAlong(segment)) {
    for (const dx of [-margin, margin]) {
      for (const dy of [-margin, margin]) cells.add(key(Math.floor(p.gx + dx + 0.5), Math.floor(p.gy + dy + 0.5)));
    }
  }
  return cells;
}

/** Deux cases à 2 cases ou plus, reliées par un segment libre et invisible depuis l'entrée ; ou null. */
function findPatrol(cells, blocked, hiddenFromStart, rng) {
  const free = cells.filter(c => !blocked(c.gx, c.gy) && hiddenFromStart(c));
  const isFree = k => !blocked(...k.split(',').map(Number));
  for (let tries = 0; tries < 40 && free.length; tries++) {
    const patrol = [rng.pick(free), rng.pick(free)].map(c => ({ ...c }));
    if (distance(...patrol) < 2) continue;
    if ([...cellsAlong(patrol, PATROL_CLEARANCE)].every(isFree) && pointsAlong(patrol).every(hiddenFromStart)) return patrol;
  }
  return null;
}

/** Groupe d'un combat ; le premier est le monstre visible dans l'étage. */
function drawGroup(floorIndex, rng) {
  const size = rng.weighted(GROUP_SIZES[floorIndex]);
  return rng.shuffle(rng.pick(allowedGroups(['ghoul', 'skeleton']).filter(g => g.length === size))).map(id => ({ id }));
}

/** Accessoires et torches : chaque salle a un thème ; la salle gardée a des piliers et des bannières. */
function decorate({ rooms, corridors, wall, put, rng }) {
  const props = [], torches = [], hung = new Set();
  const add = (name, cells) => {
    if (!put(cells)) return false;
    for (const c of cells) props.push({ name, gx: c.gx, gy: c.gy });
    return true;
  };
  const wallsOf = ({ gx, gy }) => [
    ...(wall(gx, gy - 1) ? [{ gx, gy, side: 'right' }] : []),
    ...(wall(gx - 1, gy) ? [{ gx, gy, side: 'left' }] : []),
  ].filter(m => !hung.has(`${cellKey(m)},${m.side}`));
  const hang = m => hung.add(`${cellKey(m)},${m.side}`);
  const light = (cells, count) => {
    const placed = [];
    for (const m of rng.shuffle(cells.flatMap(wallsOf))) {
      if (placed.length === count) break;
      if (placed.some(p => distance(p, m) < 3)) continue;
      hang(m);
      placed.push(m);
    }
    torches.push(...placed);
  };

  for (const r of rooms) {
    const cells = cellsOf(r);
    const theme = r.kind === 'guard' ? 'guard' : rng.pick(['pillars', 'store', 'bones', 'mixed']);
    if (theme === 'guard' || theme === 'pillars') {
      // Piliers par paires symétriques, à une case des murs.
      const [x0, x1, y0, y1] = [r.x + 1, r.x + r.w - 2, r.y + 1, r.y + r.h - 2];
      if (r.w >= 5 && r.h >= 5) {
        add('pilier', [{ gx: x0, gy: y0 }, { gx: x1, gy: y1 }]);
        add('pilier', [{ gx: x1, gy: y0 }, { gx: x0, gy: y1 }]);
      }
    }
    const barrels = { guard: 2, store: rng.int(3, 5), mixed: rng.int(1, 2) }[theme] ?? 0;
    const alongWalls = rng.shuffle(cells.filter(c => wallsOf(c).length));
    let stacked = 0;
    for (const c of alongWalls) {
      if (stacked === barrels) break;
      if (!add('tonneau', [c])) continue;
      stacked++;
      if (theme !== 'guard' && !rng.chance(0.25)) continue;
      const banner = rng.pick(wallsOf(c));
      hang(banner);
      props.push({ name: 'banniere_rouge', ...banner });
    }
    const bones = { bones: rng.int(2, 3), mixed: 1, guard: 1 }[theme] ?? 0;
    let laid = 0;
    for (const c of rng.shuffle(cells)) if (laid < bones && add('squelette_sol', [c])) laid++;
    light(cells, r.w * r.h >= 30 ? 3 : 2);
  }
  for (const c of corridors) if (c.length >= 6) light(c.slice(2, -2).map(([gx, gy]) => ({ gx, gy })), 1);
  return { props, torches };
}
