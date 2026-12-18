// Géométrie isométrique 2:1 de la page d'essai — fonctions pures, sans Three.js (testées par node:test).
//
// Repère écran : pixels de jeu, x vers la droite, y vers le bas. La case (gx, gy) a son centre en
// gridToScreen(gx, gy) ; +gx descend vers la droite, +gy descend vers la gauche.

// Densités de pixels proposées à l'auteur (ruling R19) : même cadrage à l'écran, la « fine » a deux
// fois plus de pixels de jeu dans chaque sens (fenêtre, case, héros). La case suit la largeur des
// dalles nettoyées (`sol_dalles_a`), le héros la fabrique (`--hero-px`).
export const DENSITIES = {
  gros: { game: { w: 170, h: 370 }, tile: { w: 36, h: 18 }, decor: 'decor/', hero: 'hero/', k: 1 },
  fin: { game: { w: 340, h: 740 }, tile: { w: 72, h: 36 }, decor: 'decor-fin/', hero: 'hero-fin/', k: 2 },
};

// Densité demandée par le fragment d'URL (`#pixels=fin`) ; « gros » par défaut.
export function densityFromHash(hash) {
  const m = /(?:^#|&)pixels=([a-z]+)/.exec(hash ?? '');
  return m && DENSITIES[m[1]] ? m[1] : 'gros';
}

// Taille d'une case en pixels de jeu : celle de la densité choisie (setTile), lue par toutes les
// fonctions ci-dessous.
export const TILE = { ...DENSITIES.gros.tile };

export function setTile({ w, h }) {
  TILE.w = w;
  TILE.h = h;
}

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

// Convention d'ancre, la même pour le héros (`anchor` des planches) et le décor (`anchor_x`,
// `anchor_y` de decor/index.json) : un COIN de pixel (x vers la droite, y vers le bas, depuis le coin
// haut-gauche de l'image), le point au sol de la pièce. Poser une image = mettre ce coin sur le point
// voulu ; en miroir horizontal, l'ancre x devient largeur − x. Renvoie le coin haut-gauche de l'image.
export function topLeftFor(point, anchor, width, flip = false) {
  const ax = flip ? width - anchor.x : anchor.x;
  return { x: point.x - ax, y: point.y - anchor.y };
}

// Décalage `place` [dx, dy] d'une pièce de décor : son ancre par rapport au centre de sa case (pixels de
// jeu, pièce non mirrorée). Absent de l'index : sol (`sol_*`) → bas du losange ; autre objet → posé
// au milieu de la case, bas de son empreinte un peu sous le centre.
export function decorPlace(name, entry) {
  if (Array.isArray(entry.place)) return entry.place;
  return name.startsWith('sol_') ? [0, TILE.h / 2] : [0, Math.round(TILE.h * 3 / 8)];
}

// Décalage `mount` [dx, dy] d'un objet accroché : son ancre par rapport au milieu de la face du mur
// arrière, au sol. Absent : [0, 0].
export function decorMount(entry) {
  return Array.isArray(entry.mount) ? entry.mount : [0, 0];
}

// Point d'ancre d'une pièce posée sur la case de centre `center` (miroir : dx changé de signe).
export function placePoint(center, [dx, dy], flip = false) {
  return { x: center.x + (flip ? -dx : dx), y: center.y + dy };
}

// Point d'ancre d'un objet accroché au milieu de la face du mur arrière droit de la case (miroir : mur
// arrière gauche).
export function mountPoint(center, [dx, dy], flip = false) {
  const x = TILE.w / 4 + dx;
  return { x: center.x + (flip ? -x : x), y: center.y - TILE.h / 4 + dy };
}

// Flammes éclairantes de la salle : le nombre vient des données (`lights` du décor), le shader a
// `maxLights` lumières dont une réservée au héros. Renvoie les flammes gardées et le nombre écarté.
export function litFlames(flames, maxLights) {
  const kept = flames.slice(0, Math.max(0, maxLights - 1));
  return { kept, dropped: flames.length - kept.length };
}

// Test : `#flammes=N` remplace les flammes de la salle par N copies réparties des flammes réelles
// (0 = aucune) ; absent : null.
export function flameOverride(hash) {
  const m = /(?:^#|&)flammes=(\d+)/.exec(hash ?? '');
  return m ? Number(m[1]) : null;
}
