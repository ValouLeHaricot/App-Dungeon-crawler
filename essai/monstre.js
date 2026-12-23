// Monstre de l'étage (spec combat 6.5, spec niveau 6) : il patrouille entre deux points ; s'il voit le
// chevalier (à 3 cases au plus, sans mur ni objet entre eux), il vient vers lui ; au contact, la rencontre
// est signalée (niveau/aventure.js lance la transition et le combat) ; s'il le perd, il retourne à sa ronde
// en contournant les murs. Un gardien est un monstre dont la ronde n'a qu'un point. Fonctions pures, sans
// Three.js (testées), et AtlasPool, les planches chargées par proximité.
import { moveWithCollision, directionIndex } from './iso.js';

export const SIGHT = 3;           // cases : il voit le chevalier à cette distance au plus
export const LOSE = 4.5;          // cases : pendant la poursuite, il le perd de vue au-delà
export const CONTACT = 0.6;       // cases : rencontre
const PATROL_SPEED = 0.5;         // cases par seconde (chevalier : 1,5)
const CHASE_SPEED = 1.2;          // (ruling N29)
/** Cadence de la marche en poursuite : la planche est réglée pour 0,95 case par seconde. */
export const CHASE_PACE = CHASE_SPEED / 0.95;
const RADIUS = 0.25;              // cases (collision avec le décor)
const ARRIVED = 0.05;

const tileOf = v => Math.floor(v + 0.5);

/** Aucune case infranchissable (mur, objet) entre a et b, cases de départ et d'arrivée exclues. */
export function lineOfSight(a, b, blocked) {
  const d = Math.hypot(b.gx - a.gx, b.gy - a.gy);
  const n = Math.max(1, Math.ceil(d / 0.1));
  const ends = new Set([`${tileOf(a.gx)},${tileOf(a.gy)}`, `${tileOf(b.gx)},${tileOf(b.gy)}`]);
  for (let i = 1; i < n; i++) {
    const tx = tileOf(a.gx + (b.gx - a.gx) * i / n), ty = tileOf(a.gy + (b.gy - a.gy) * i / n);
    if (!ends.has(`${tx},${ty}`) && blocked(tx, ty)) return false;
  }
  return true;
}

export function sees(monster, hero, blocked, range = SIGHT) {
  return Math.hypot(hero.gx - monster.gx, hero.gy - monster.gy) <= range && lineOfSight(monster, hero, blocked);
}

/** Vrai si un disque de rayon RADIUS va de a à b en ligne droite sans toucher une case infranchissable. */
function clearWay(a, b, blocked) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.gx - a.gx, b.gy - a.gy) / 0.1));
  for (let i = 0; i <= n; i++) {
    const x = a.gx + (b.gx - a.gx) * i / n, y = a.gy + (b.gy - a.gy) * i / n;
    for (const dx of [-RADIUS, RADIUS]) for (const dy of [-RADIUS, RADIUS]) if (blocked(tileOf(x + dx), tileOf(y + dy))) return false;
  }
  return true;
}

/** Points à suivre de `from` à `to` (centres de cases voisines, puis `to`) ; direct si rien ne gêne. */
export function wayBack(from, to, blocked) {
  if (clearWay(from, to, blocked)) return [to];
  const key = (x, y) => `${x},${y}`;
  const sx = tileOf(from.gx), sy = tileOf(from.gy), goal = key(tileOf(to.gx), tileOf(to.gy));
  const parent = new Map([[key(sx, sy), null]]), queue = [[sx, sy]];
  for (const [x, y] of queue) {
    if (key(x, y) === goal) break;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const k = key(x + dx, y + dy);
      if (parent.has(k) || blocked(x + dx, y + dy)) continue;
      parent.set(k, key(x, y));
      queue.push([x + dx, y + dy]);
    }
  }
  if (!parent.has(goal)) return [to];
  const way = [to];
  for (let k = parent.get(goal); k; k = parent.get(k)) {
    const [gx, gy] = k.split(',').map(Number);
    if (!blocked(gx, gy)) way.unshift({ gx, gy });
  }
  return way;
}

/** Monstre au premier point de sa patrouille, en route vers le second. */
export function newMonster(patrol) {
  return { gx: patrol[0].gx, gy: patrol[0].gy, patrol, wp: 1 % patrol.length, way: null, mode: 'patrol', dir: 0, anim: 'idle', contact: false, calm: 0 };
}

/**
 * Monstre qui apparaît (arrivée sur un étage) : au point de patrouille le plus loin du chevalier,
 * en route vers l'autre, calme pendant `calm` secondes (il patrouille sans le voir).
 */
export function spawnFarFrom(patrol, hero, calm = 0) {
  const d = p => Math.hypot(p.gx - hero.gx, p.gy - hero.gy);
  const i = patrol.reduce((best, p, k) => (d(p) > d(patrol[best]) ? k : best), 0);
  return { ...newMonster(patrol), gx: patrol[i].gx, gy: patrol[i].gy, wp: (i + 1) % patrol.length, calm };
}

/**
 * Une image de comportement : patrouille, poursuite ou contact. Renvoie le nouvel état. `mayStart` : il peut
 * commencer une poursuite (rulings N20, N21 : seulement s'il est à l'écran, sur une case éclairée) ; une
 * poursuite commencée continue sans cela.
 */
export function stepMonster(m, hero, dt, blocked, mayStart = true) {
  const calm = Math.max(0, (m.calm ?? 0) - dt);
  m = { ...m, calm };
  const range = m.mode === 'chase' ? LOSE : SIGHT;
  const mode = calm === 0 && (m.mode === 'chase' || mayStart) && sees(m, hero, blocked, range) ? 'chase' : 'patrol';
  // Poursuite finie : retour à la ronde par un chemin libre, point par point.
  let way = mode === 'chase' ? null : m.mode === 'chase' ? wayBack(m, m.patrol[m.wp], blocked) : m.way ?? null;
  if (way && Math.hypot(way[0].gx - m.gx, way[0].gy - m.gy) <= ARRIVED) way = way.length > 1 ? way.slice(1) : null;
  m = { ...m, way };
  let wp = m.wp;
  let target = mode === 'chase' ? hero : way ? way[0] : m.patrol[wp];
  let dist = Math.hypot(target.gx - m.gx, target.gy - m.gy);
  if (mode === 'chase' && dist <= CONTACT + 1e-9) return { ...m, mode, anim: 'idle', contact: true };
  if (mode === 'patrol' && !way && dist <= ARRIVED) {
    wp = (wp + 1) % m.patrol.length;
    target = m.patrol[wp];
    dist = Math.hypot(target.gx - m.gx, target.gy - m.gy);
  }
  const stopAt = mode === 'chase' ? CONTACT : 0;
  const step = Math.min((mode === 'chase' ? CHASE_SPEED : PATROL_SPEED) * dt, Math.max(0, dist - stopAt));
  const ux = (target.gx - m.gx) / (dist || 1), uy = (target.gy - m.gy) / (dist || 1);
  let pos = moveWithCollision(m, { gx: ux * step, gy: uy * step }, blocked, RADIUS);
  // En patrouille (calme compris), il ne marche jamais sur le chevalier : il s'arrête à CONTACT.
  if (mode === 'patrol' && Math.hypot(hero.gx - pos.gx, hero.gy - pos.gy) < CONTACT) {
    return { ...m, wp, mode, contact: false, anim: 'idle' };
  }
  const contact = mode === 'chase' && Math.hypot(hero.gx - pos.gx, hero.gy - pos.gy) <= CONTACT + 1e-9;
  return {
    ...m, ...pos, wp, mode, contact,
    dir: step > 0 ? directionIndex(ux, uy) : m.dir,
    anim: step > 0 && !contact ? 'walk' : 'idle',
  };
}

/**
 * Planches de monstres sur le GPU, une par espèce, partagée par ses monstres (AtlasBudget décide lesquelles).
 * `request(ids)`, à chaque image : libère tout de suite les autres, charge celles qui manquent.
 *   load(id) → Promise<données> (réseau et décodage, rien sur le GPU) ;
 *   attach(id, données) → planche { steps? } : place prise sur le GPU ; `steps()` est un itérateur, un morceau
 *   de l'image envoyé par `next()`. Tout ce travail se fait par petits pas, un par `turn()` (une image de jeu),
 *   une planche à la fois ; une planche qui n'est plus demandée s'arrête là et est libérée ;
 *   dispose(planche) la retire du GPU ; discard(données) : arrivées trop tard, à jeter ; onArrive(id) : elle est en place.
 * Un échec reste dans `failed` : l'espèce n'est retentée qu'après `retry()`.
 */
export class AtlasPool {
  constructor({ load, attach, dispose, turn = () => Promise.resolve(), discard = () => {}, onArrive = () => {}, onFail = () => {} }) {
    Object.assign(this, { load, attach, dispose, turn, discard, onArrive, onFail });
    this.atlases = new Map();
    this.filling = new Map();     // espèce → planche dont l'image est en cours d'envoi
    this.pending = new Map();     // espèce → promesse de son chargement
    this.wanted = new Set();
    this.failed = new Map();      // espèce → erreur
    this.line = Promise.resolve();
    this.waiting = [];            // attentes de `settled`
  }

  /** Espèces en place, prêtes à dessiner. */
  get loaded() { return [...this.atlases.keys()]; }
  get(id) { return this.atlases.get(id) ?? null; }

  request(ids) {
    this.wanted = new Set(ids);
    for (const set of [this.atlases, this.filling]) {
      for (const [id, atlas] of set) {
        if (this.wanted.has(id)) continue;
        set.delete(id);
        this.dispose(atlas);
      }
    }
    for (const id of ids) if (!this.atlases.has(id) && !this.pending.has(id) && !this.failed.has(id)) this.start(id);
    this.checkSettled();
  }

  start(id) {
    const arrival = this.load(id).then(data => {
      this.line = this.line.catch(() => {}).then(() => this.fill(id, data));
      return this.line;
    }).catch(err => {
      if (this.filling.has(id)) this.dispose(this.filling.get(id));
      this.filling.delete(id);
      if (!this.wanted.has(id)) return;                // plus demandée : rien à signaler
      this.failed.set(id, err);
      this.onFail(id, err);
    }).finally(() => {
      this.pending.delete(id);
      this.request([...this.wanted]);                  // abandonnée puis redemandée entre-temps : on recommence
    });
    this.pending.set(id, arrival);
  }

  async fill(id, data) {
    await this.turn();
    if (!this.wanted.has(id)) { this.discard(data); return; }
    const atlas = this.attach(id, data), steps = atlas.steps?.();
    this.filling.set(id, atlas);
    while (steps && !steps.next().done) {
      await this.turn();
      if (this.filling.get(id) !== atlas) { steps.return(); return; }      // plus demandée : déjà libérée
    }
    this.filling.delete(id);
    this.atlases.set(id, atlas);
    this.onArrive(id);
  }

  /** Résout quand toutes les planches encore demandées sont en place, ou en échec. */
  settled() {
    return new Promise(resolve => {
      this.waiting.push(resolve);
      this.checkSettled();
    });
  }

  checkSettled() {
    if ([...this.wanted].every(id => this.atlases.has(id) || this.failed.has(id))) for (const done of this.waiting.splice(0)) done();
  }

  retry() {
    this.failed.clear();
  }

  clear() { this.request([]); }
}
