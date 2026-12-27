// Décor peint et places du combat — fonctions pures, sans Three.js (testées par node:test).
//
// Une image par étage (assets/fonds, préparée par tools/pixel/fond_combat.py). Pixels du monde du combat = pixels de
// l'image, depuis son coin haut-gauche : les pieds, les torches et la caméra s'y repèrent. Le moteur, lui, compte en
// cases d'une grille : `toGrid` et `toWorld` font la conversion, ici seulement.
//
// Caméra à hauteur des yeux, en arrière, façon Pokémon : le chevalier de dos en bas à gauche, grand comme la moitié de
// l'écran en largeur, les monstres plus haut à droite, face à face le long d'une diagonale. Tout ce qui dépend de l'angle de vue des planches de combat est ici, dans « Prise de vue » ; la
// direction rendue, la taille et les pieds de chaque personnage se lisent dans sa planche (scene.js, Actor).

// --- prise de vue ------------------------------------------------------------------------------------
/** Une case de la grille du moteur : demi-largeur et demi-hauteur à l'écran (le sol est vu en raccourci). */
export const GROUND = { x: 80, y: 24 };
/** Raccourci du sol : hauteur d'un cercle posé par terre, pour une largeur de 1. */
export const FLATNESS = GROUND.y / GROUND.x;
/** Pieds des personnages (points d'ancre), dans l'image. L'axe des regards va du chevalier au premier monstre. */
export const HERO_FEET = { x: 163, y: 304 };
export const FOE_FEET = [{ x: 253, y: 264 }, { x: 200, y: 214 }, { x: 292, y: 212 }];
/** Hauteurs du corps (noms d'os du moteur), en parts de la hauteur debout. */
export const BODY = { Head: 0.85, Spine02: 0.55 };
/** Pixels sous le point d'ancre du chevalier : son pied avancé. */
export const UNDER_HERO = 4;
/** Ombre de contact sous un personnage de taille 1 (demi-axes, pixels). */
export const SHADOW = { rx: 28, ry: 7 };
/** Pixels par mètre de La Crypte (hauteur des sauts) ; le chevalier fait ≈ 1,85 m. */
export const METER = 60;
/** Point de contact des lames : depuis la poitrine du chevalier, vers son regard, et vers le haut. */
export const BLADE = { reach: 16, up: 4 };
/** Traînée d'arme : décalage de son centre depuis la poitrine, rayon de l'arc. */
export const TRAIL = { x: 6, r: 34 };
/** Pas de côté ou en arrière d'une esquive. */
export const DODGE = 22;
/** Lueur des torches peintes au sol (hauteur dans l'image, rayon, intensité), et appoint sur le chevalier (hauteur, rayon, intensité). */
export const TORCHLIGHT = { y: 190, r: 255, k: 0.4 };
export const FILL = { up: 60, r: 150, k: 0.55 };
const REACH = 58;                       // place d'attaque : pixels en largeur jusqu'à la cible, × taille (les sprites ne se chevauchent pas)

/** Point de la grille → pixels du monde. */
export const toWorld = ({ gx, gy }) => ({ x: (gx - gy) * GROUND.x, y: (gx + gy) * GROUND.y });

/** Pixels du monde → point de la grille. */
export function toGrid({ x, y }) {
  const u = x / GROUND.x, v = y / GROUND.y;
  return { gx: (u + v) / 2, gy: (v - u) / 2 };
}

const AXIS = { x: FOE_FEET[0].x - HERO_FEET.x, y: FOE_FEET[0].y - HERO_FEET.y };

/** Regard d'un acteur à l'écran (vecteur unitaire). */
export function gazeOf(actor) {
  const n = Math.hypot(AXIS.x, AXIS.y) * (actor === 'hero' ? 1 : -1);
  return { x: AXIS.x / n, y: AXIS.y / n };
}

/** `p` (grille) décalé de `dx` pixels en largeur le long de l'axe des regards. */
function along(p, dx) {
  const w = toWorld(p);
  return toGrid({ x: w.x + dx, y: w.y + dx * AXIS.y / AXIS.x });
}

// --- décors et places --------------------------------------------------------------------------------
/** Décor de chaque étage. */
export const BACKDROP_NAMES = ['crypte', 'geoles', 'trone'];
/** Sans image (pas encore arrivée, ou perdue) : un fond uni aux mesures des décors, torches là où celui de la crypte les a. */
export const PLAIN = { w: 430, h: 464, top: 6, fill: '#0d080a', torches: [{ x: 153, y: 97 }, { x: 310, y: 97 }] };

const ENTRANCE = 180;                   // pixels en largeur que le chevalier parcourt en entrant
const CROWDED = { x: 45, front: 30, back: 12 };   // pixels : un monstre plus près que ça de la place d'attaque (devant, derrière) gêne le chevalier
const ASIDE = { x: 50, y: 44 };         // … et s'écarte d'autant, vers le bas à droite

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
export const entranceOf = () => along(homeOf('hero'), -ENTRANCE);

/**
 * Place d'attaque de `attacker` devant `target` (point de grille) : sur l'axe des regards — les planches de combat
 * n'ont qu'une direction, les coups portent donc toujours. La distance croît avec le facteur de taille `size` de la
 * plus grande des deux créatures (La Crypte : roi 1,3, geôlier 1,18).
 */
export const frontOf = (target, attacker, size = 1) => along(target, (attacker === 'hero' ? -REACH : REACH) * size);

/** Où s'écarte un monstre placé en `place` pour laisser le chevalier frapper depuis `spot` ; null s'il ne gêne pas. */
export function asideFor(spot, place) {
  const s = toWorld(spot), p = toWorld(place);
  if (Math.abs(p.x - s.x) >= CROWDED.x || p.y - s.y >= CROWDED.front || s.y - p.y >= CROWDED.back) return null;
  return toGrid({ x: s.x + ASIDE.x, y: s.y + ASIDE.y });
}
