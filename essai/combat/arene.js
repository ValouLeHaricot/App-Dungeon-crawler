// Arène de combat : décor et places des acteurs — fonctions pures, sans Three.js (testées par node:test).
//
// Sol du décor sur 5 × 5 cases de la grille isométrique (iso.js), murs du fond (droit et gauche en
// miroir, coin par-dessus le raccord), l'arche dans le mur droit entre les 2 torches.
//
// Places des acteurs : les cases d'arène (colonne, rangée) du plan — chevalier (1, 3), monstres (3, 1),
// (4, 2), (2, 0) — sont lues à l'écran (colonne vers la droite, rangée vers le bas, une demi-case
// isométrique de 80 × 40 px chacune), ce qui donne la diagonale Pokémon de la spec (6.3) : chevalier en
// bas à gauche, monstres en haut à droite, chacun exactement dans la direction du regard de l'autre
// (k = 5 / k = 1). Lues comme cases de la grille isométrique, ces mêmes cases mettraient chevalier et
// monstre à la même hauteur, regards parallèles. `cellToGrid` fait la conversion : (1, 3) → (2, 3),
// (3, 1) → (2, 1), (4, 2) → (3, 1), (2, 0) → (1, 1) — des cases entières du sol 5 × 5.

export const ARENA = 5;
// Sol et murs décoratifs autour de l'arène (hors des cases de placement) : en plan large, le sol 5 × 5
// s'arrêtait 1,5 case devant le chevalier et laissait du noir entre le sol et l'interface ; il continue
// jusqu'à 8 × 8 (les torches ne l'éclairent plus, il se perd dans l'ombre et le vignettage).
export const FLOOR = 8;
export const HERO_CELL = [1, 3];
export const FOE_CELLS = [[3, 1], [4, 2], [2, 0]];
export const HERO_DIR = 5;              // vers le haut à droite (R3)
export const FOE_DIR = 1;               // vers le bas à gauche
export const FOOT_WIDTH = 64;           // largeur au sol d'une créature à l'écran (pixels du monde)
const REACH = 0.8;                      // place d'attaque : distance à la cible (cases), × taille (les sprites ne se chevauchent pas)

/** Case d'arène (colonne, rangée à l'écran) → point de la grille isométrique. */
export function cellToGrid(c, r) {
  return { gx: (c + r) / 2, gy: (r - c) / 2 + 2 };
}

/** Place de l'acteur (`'hero'` ou index de monstre) ; `count` : nombre de monstres du combat. */
export function homeOf(actor, count = 1) {
  if (actor === 'hero') return cellToGrid(...HERO_CELL);
  if (actor < 0 || actor >= Math.min(count, FOE_CELLS.length)) throw new Error(`pas de place pour le monstre ${actor}`);
  return cellToGrid(...FOE_CELLS[actor]);
}

export const dirOf = actor => (actor === 'hero' ? HERO_DIR : FOE_DIR);

/**
 * Place d'attaque devant `target` (point de grille), du côté de `from` (l'attaquant), à une distance
 * qui croît avec le facteur de taille `size` de la plus grande des deux (La Crypte : roi 1,3, geôlier 1,18).
 */
export function frontOf(target, from, size = 1) {
  const dx = from.gx - target.gx, dy = from.gy - target.gy;
  const d = Math.hypot(dx, dy) || 1;
  const r = REACH * size;
  return { gx: target.gx + dx / d * r, gy: target.gy + dy / d * r };
}

// Murs du fond : droit (cases (g, 0)) et gauche (miroir, cases (0, g)). L'arche derrière le monstre
// principal, une torche de chaque côté (les deux variantes à torche cuite, ruling R20).
const BACK_RIGHT = ['mur_arriere_droit_c', 'mur_arriere_droit', 'arche_grille', 'mur_arriere_droit_b'];
const wallAt = (row, g) => row[g] ?? 'mur_arriere_droit_c';

/**
 * Pièces de décor de l'arène : { group: 'floor' | 'back', name, gx, gy, layer, flip, deco }. `deco` : sol
 * ou mur décoratif, hors des 5 × 5 cases de l'arène.
 */
export function arenaDecor() {
  const out = [];
  for (let gx = 0; gx < FLOOR; gx++) {
    for (let gy = 0; gy < FLOOR; gy++) {
      const deco = gx >= ARENA || gy >= ARENA;
      out.push({ group: 'floor', name: (gx * 7 + gy * 13) % 3 === 0 ? 'sol_dalles_b' : 'sol_dalles_a', gx, gy, layer: 0, flip: false, deco });
    }
  }
  for (let g = 0; g < FLOOR; g++) {
    const deco = g >= ARENA;
    out.push({ group: 'back', name: wallAt(BACK_RIGHT, g), gx: g, gy: 0, layer: 0, flip: false, deco });
    out.push({ group: 'back', name: wallAt([], g), gx: 0, gy: g, layer: 0, flip: true, deco });
  }
  out.push({ group: 'back', name: 'mur_arriere_coin', gx: 0, gy: 0, layer: 1, flip: false });
  return out;
}

export const ARENA_DECOR_NAMES = [...new Set(arenaDecor().map(p => p.name))];
