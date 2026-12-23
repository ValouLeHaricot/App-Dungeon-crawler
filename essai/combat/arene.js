// Décor peint et places du combat — fonctions pures, sans Three.js (testées par node:test).
//
// Une image par étage (assets/fonds, préparée par tools/pixel/fond_combat.py). Pixels du monde du combat = pixels de
// l'image, depuis son coin haut-gauche : les pieds, les torches et la caméra s'y repèrent. Le moteur, lui, compte en
// cases de la grille isométrique (iso.js) : `toGrid` fait la conversion.
//
// Vue en arrière, façon Pokémon : le chevalier de dos en bas à gauche, les monstres en haut à droite, chacun dans la
// direction du regard de l'autre (k = 5 / k = 1).
import { TILE } from '../iso.js';

/** Décor de chaque étage. */
export const BACKDROP_NAMES = ['crypte', 'geoles', 'trone'];
/** Sans image (pas encore arrivée, ou perdue) : un fond uni aux mesures des décors, torches là où celui de la crypte les a. */
export const PLAIN = { w: 573, h: 860, top: 10, fill: '#0d080a', torches: [{ x: 204, y: 129 }, { x: 414, y: 130 }] };

export const HERO_FEET = { x: 185, y: 510 };
export const FOE_FEET = [{ x: 375, y: 405 }, { x: 305, y: 370 }, { x: 435, y: 368 }];
export const HERO_DIR = 5;              // vers le haut à droite (R3)
export const FOE_DIR = 1;               // vers le bas à gauche

const REACH = 0.8;                      // place d'attaque : cases jusqu'à la cible, × taille (les sprites ne se chevauchent pas)
const ENTRANCE = 2.25;                  // cases que le chevalier parcourt en entrant
const CROWDED = { x: 45, y: 30 };       // pixels : un monstre plus près que ça de la place d'attaque gêne le chevalier
const ASIDE = { x: 56, y: 48 };         // … et s'écarte d'autant, vers le bas à droite

/** Point du monde → point de la grille isométrique (inverse de gridToScreen). */
export function toGrid({ x, y }) {
  const u = x / (TILE.w / 2), v = y / (TILE.h / 2);
  return { gx: (u + v) / 2, gy: (v - u) / 2 };
}
const toWorld = ({ gx, gy }) => ({ x: (gx - gy) * TILE.w / 2, y: (gx + gy) * TILE.h / 2 });

/** Nom du décor de l'étage `floorIndex` ; `index` (assets/fonds/index.json) : les décors livrés, la crypte sert aux autres. */
export function backdropFor(floorIndex, index = null) {
  const name = BACKDROP_NAMES[floorIndex];
  return name && (!index || index[name]) ? name : BACKDROP_NAMES[0];
}

/** Place de l'acteur (`'hero'` ou index de monstre) ; `count` : nombre de monstres du combat. */
export function homeOf(actor, count = 1) {
  if (actor === 'hero') return toGrid(HERO_FEET);
  if (actor < 0 || actor >= Math.min(count, FOE_FEET.length)) throw new Error(`pas de place pour le monstre ${actor}`);
  return toGrid(FOE_FEET[actor]);
}

/** D'où le chevalier entre en courant : en bas à gauche, hors de l'écran. */
export function entranceOf() {
  const { gx, gy } = homeOf('hero');
  return { gx, gy: gy + ENTRANCE };
}

export const dirOf = actor => (actor === 'hero' ? HERO_DIR : FOE_DIR);

/**
 * Place d'attaque de `attacker` devant `target` (point de grille) : sur l'axe des regards — les planches de combat
 * n'ont qu'une direction, les coups portent donc toujours. La distance croît avec le facteur de taille `size` de la
 * plus grande des deux créatures (La Crypte : roi 1,3, geôlier 1,18).
 */
export function frontOf(target, attacker, size = 1) {
  const d = REACH * size;               // le regard du chevalier suit −gy, celui des monstres +gy
  return { gx: target.gx, gy: target.gy + (attacker === 'hero' ? d : -d) };
}

/** Où s'écarte un monstre placé en `place` pour laisser le chevalier frapper depuis `spot` ; null s'il ne gêne pas. */
export function asideFor(spot, place) {
  const s = toWorld(spot), p = toWorld(place);
  if (Math.abs(p.x - s.x) >= CROWDED.x || Math.abs(p.y - s.y) >= CROWDED.y) return null;
  return toGrid({ x: s.x + ASIDE.x, y: s.y + ASIDE.y });
}
