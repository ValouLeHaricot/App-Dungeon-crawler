// Géométrie isométrique 2:1 de la page d'essai — fonctions pures, sans Three.js (testées par node:test).
//
// Repère écran : pixels de jeu, x vers la droite, y vers le bas. La case (gx, gy) a son centre en
// gridToScreen(gx, gy) ; +gx descend vers la droite, +gy descend vers la gauche.

// Taille d'une case en pixels de jeu — à recaler (tâche 8) sur la taille réelle des dalles nettoyées.
export const TILE = { w: 32, h: 16 };

export function gridToScreen(gx, gy) {
  return { x: (gx - gy) * TILE.w / 2, y: (gx + gy) * TILE.h / 2 };
}

// Inverse de gridToScreen, arrondi à la case dont le losange contient le point.
export function screenToGrid(x, y) {
  const u = x / (TILE.w / 2), v = y / (TILE.h / 2);
  return { gx: Math.round((v + u) / 2) + 0, gy: Math.round((v - u) / 2) + 0 };   // + 0 : jamais −0
}

// Direction de la fabrique pour un déplacement (dx, dy) sur la grille (ruling R3) :
// 0 = face caméra (+x+y, bas de l'écran), puis sens horaire à l'écran par pas de 45°
// (2 = gauche, 4 = dos, 6 = droite). Le quantum est pris sur la grille (le sol réel), pas à l'écran.
export function directionIndex(dx, dy) {
  const a = Math.atan2(dy, dx) - Math.PI / 4;
  return ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
}

// Plus grand facteur entier tel que la fenêtre de jeu tienne en pixels physiques (minimum 1).
export function integerScale(viewportCssW, viewportCssH, dpr, game = { w: 170, h: 370 }) {
  const pw = Math.floor(viewportCssW * dpr + 1e-6), ph = Math.floor(viewportCssH * dpr + 1e-6);
  return Math.max(1, Math.min(Math.floor(pw / game.w), Math.floor(ph / game.h)));
}

// Ordre du peintre : de l'arrière (gx + gy petit) vers l'avant, puis par calque.
export function drawOrder(items) {
  return [...items].sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy) || a.layer - b.layer);
}
