// Monstre de la salle d'essai (spec 6.5) : il patrouille entre deux points ; s'il voit le chevalier
// (à 3 cases au plus, sans mur ni objet entre eux), il vient vers lui ; au contact, la rencontre est
// signalée (main.js lance la transition et le combat). Fonctions pures, sans Three.js (testées).
//
// Ruling C13 : en exploration, une seule planche de monstre est chargée à la fois (geôlier et roi
// ≈ 45–47 Mo chacun) : AtlasSlot libère la précédente avant d'en charger une autre.
import { moveWithCollision, directionIndex } from './iso.js';

export const SIGHT = 3;           // cases : il voit le chevalier à cette distance au plus
export const LOSE = 4.5;          // cases : pendant la poursuite, il le perd de vue au-delà
export const CONTACT = 0.6;       // cases : rencontre
const PATROL_SPEED = 0.5;         // cases par seconde (chevalier : ≈ 1,17)
const CHASE_SPEED = 0.95;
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

/** Monstre au premier point de sa patrouille, en route vers le second. */
export function newMonster(patrol) {
  return { gx: patrol[0].gx, gy: patrol[0].gy, patrol, wp: 1, mode: 'patrol', dir: 0, anim: 'idle', contact: false, calm: 0 };
}

/**
 * Monstre qui apparaît (le suivant de la descente) : au point de patrouille le plus loin du chevalier,
 * en route vers l'autre, calme pendant `calm` secondes (il patrouille sans le voir).
 */
export function spawnFarFrom(patrol, hero, calm = 0) {
  const d = p => Math.hypot(p.gx - hero.gx, p.gy - hero.gy);
  const i = patrol.reduce((best, p, k) => (d(p) > d(patrol[best]) ? k : best), 0);
  return { ...newMonster(patrol), gx: patrol[i].gx, gy: patrol[i].gy, wp: (i + 1) % patrol.length, calm };
}

/** Une image de comportement : patrouille, poursuite ou contact. Renvoie le nouvel état. */
export function stepMonster(m, hero, dt, blocked) {
  const calm = Math.max(0, (m.calm ?? 0) - dt);
  m = { ...m, calm };
  const range = m.mode === 'chase' ? LOSE : SIGHT;
  const mode = calm === 0 && sees(m, hero, blocked, range) ? 'chase' : 'patrol';
  let wp = m.wp;
  let target = mode === 'chase' ? hero : m.patrol[wp];
  let dist = Math.hypot(target.gx - m.gx, target.gy - m.gy);
  if (mode === 'chase' && dist <= CONTACT + 1e-9) return { ...m, mode, anim: 'idle', contact: true };
  if (mode === 'patrol' && dist <= ARRIVED) {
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

/** Créature montrée dans la salle pour un combat : la première du groupe. */
export const roomMonsterOf = encounter => encounter?.foes[0]?.id ?? null;

/**
 * Une place pour une seule planche de monstre (C13). `load(id)` → Promise<planche>, `dispose(planche)`.
 * Une nouvelle demande libère tout de suite la planche en place ; une planche arrivée après une demande
 * plus récente est libérée à son arrivée (sa promesse rend null).
 */
export class AtlasSlot {
  constructor(load, dispose) {
    this.loadFn = load;
    this.disposeFn = dispose;
    this.current = null;
    this.ticket = 0;
  }

  async load(id) {
    this.unload();
    const ticket = this.ticket;
    const atlas = await this.loadFn(id);
    if (ticket !== this.ticket) { this.disposeFn(atlas); return null; }
    this.current = atlas;
    return atlas;
  }

  unload() {
    this.ticket++;
    if (this.current) this.disposeFn(this.current);
    this.current = null;
  }
}
