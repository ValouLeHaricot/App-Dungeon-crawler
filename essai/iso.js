// Géométrie isométrique 2:1 de la page d'essai — fonctions pures, sans Three.js (testées par node:test).
//
// Repère écran : pixels de jeu, x vers la droite, y vers le bas. La case (gx, gy) a son centre en
// gridToScreen(gx, gy) ; +gx descend vers la droite, +gy descend vers la gauche.

// Fenêtre de jeu (pixels fins, ruling R26) et case (décor ×3 par rapport au héros : ×2 en R27 puis ×1,5
// en R33 ; la case suit la largeur des dalles nettoyées, `sol_dalles_a`).
export const GAME = { w: 340, h: 740 };
export const TILE = { w: 216, h: 108 };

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
export function integerScale(viewportCssW, viewportCssH, dpr, game = GAME) {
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

// --- joystick au pouce (ruling R29) ------------------------------------------------------------

// Écart du doigt (pixels CSS) à l'origine du joystick → { x, y } unitaire (écran, y vers le bas) et
// `amount` dans [0, 1] : 0 dans la zone morte, puis proportionnel jusqu'au rayon max.
export function stickInput(dx, dy, dead = 10, max = 60) {
  const d = Math.hypot(dx, dy);
  if (d <= dead) return { x: 0, y: 0, amount: 0 };
  return { x: dx / d, y: dy / d, amount: Math.min(1, (d - dead) / (max - dead)) };
}

// Direction de sprite k (convention R3, directionIndex) → vecteur unitaire sur la grille.
export function gridDirection(k) {
  const a = Math.PI / 4 + k * Math.PI / 4;
  return { gx: Math.cos(a), gy: Math.sin(a) };
}

// Direction écran (x, y, y vers le bas) → la direction de sprite k dont la marche à l'écran est la
// plus proche en angle (les 8 directions du sol ne sont pas régulières à l'écran en isométrie 2:1).
export function stickDirection(x, y) {
  let best = 0, bestDot = -Infinity;
  for (let k = 0; k < 8; k++) {
    const g = gridDirection(k), s = gridToScreen(g.gx, g.gy), n = Math.hypot(s.x, s.y);
    const dot = (s.x * x + s.y * y) / n;
    if (dot > bestDot) { bestDot = dot; best = k; }
  }
  return best;
}

// Déplacement libre (coordonnées de grille continues) avec collision simple : le héros est un disque
// de rayon `radius` (cases) ; `blocked(gx, gy)` dit si la case entière est infranchissable (dehors
// compris). Les axes sont essayés l'un après l'autre : contre un mur, le héros glisse le long au lieu
// de s'arrêter. Renvoie la nouvelle position.
export function moveWithCollision(pos, delta, blocked, radius = 0.25) {
  const hits = (gx, gy) => {
    for (let x = Math.floor(gx - radius + 0.5); x <= Math.floor(gx + radius + 0.5); x++) {
      for (let y = Math.floor(gy - radius + 0.5); y <= Math.floor(gy + radius + 0.5); y++) {
        if (!blocked(x, y)) continue;
        // Distance du centre au carré de la case (x, y) : [x − ½, x + ½] × [y − ½, y + ½].
        const nx = Math.max(x - 0.5, Math.min(gx, x + 0.5)), ny = Math.max(y - 0.5, Math.min(gy, y + 0.5));
        if (Math.hypot(gx - nx, gy - ny) < radius) return true;
      }
    }
    return false;
  };
  let { gx, gy } = pos;
  if (!hits(gx + delta.gx, gy)) gx += delta.gx;
  if (!hits(gx, gy + delta.gy)) gy += delta.gy;
  return { gx, gy };
}

// Caméra qui suit une cible (pixels de jeu) : rapprochement exponentiel (`rate` par seconde) ; la
// position affichée est arrondie au pixel de jeu (le décor ne bouge que par pixels entiers).
export function followCamera(cam, target, dt, rate = 6) {
  const f = 1 - Math.exp(-rate * dt);
  const x = cam.x + (target.x - cam.x) * f, y = cam.y + (target.y - cam.y) * f;
  return { x, y, px: Math.round(x), py: Math.round(y) };
}
