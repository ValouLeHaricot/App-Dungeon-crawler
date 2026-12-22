// Caméra 2D de l'écran de combat (façon Clair Obscur) — fonctions pures, sans Three.js (testées par node:test).
//
// La caméra est un point du monde (pixels du monde, y vers le bas) posé au centre de la fenêtre de jeu,
// et un zoom (pixels de jeu par pixel du monde). Un plan est une cible { x, y, zoom } calculée à chaque
// image à partir des acteurs (ils bougent pendant le plan) ; la caméra la rejoint en douceur, comme le
// `shot(pos, look, fov, speed)` de La Crypte (src/render/engine.js : rapprochement 1 − e^(−dt·speed)).
// Le zoom des plans est entier : à l'arrêt, chaque pixel du monde fait exactement zoom × zoom pixels de
// jeu (rendu net) ; pendant le mouvement, il passe par des échelles non entières.

export const SHOTS = ['wide', 'push', 'foe', 'final', 'scream', 'dead', 'win'];

// Bande de la fenêtre de jeu où se joue l'action (fractions de la hauteur) : au-dessus de l'interface
// du tiers bas, sous la barre du monstre en haut.
export const STAGE = { top: 0.1, bottom: 0.64 };
const MARGIN = 10;                 // pixels du monde autour des acteurs cadrés
const PUSH_ZOOM = 2, CLOSE_ZOOM = 3;
const ATTACKER_WEIGHT = 0.6;       // poussée : l'attaquant pèse 60 % du cadrage, sa cible 40 %
const SNAP_ZOOM = 0.02, SNAP_POS = 0.25;

/** Boîte englobante d'acteurs { x, y (pieds), w, h } en pixels du monde. */
export function boundsOf(actors) {
  const xs0 = actors.map(a => a.x - a.w / 2), xs1 = actors.map(a => a.x + a.w / 2);
  const ys0 = actors.map(a => a.y - a.h), ys1 = actors.map(a => a.y);
  return { x0: Math.min(...xs0), x1: Math.max(...xs1), y0: Math.min(...ys0), y1: Math.max(...ys1) };
}

/** Centre de caméra qui pose le point (fx, fy) du monde au centre de la bande d'action. */
function centerFor(fx, fy, zoom, view) {
  const stageMid = (STAGE.top + STAGE.bottom) / 2;
  return { x: fx, y: fy + (0.5 - stageMid) * view.h / zoom, zoom };
}

/** Plus grand zoom entier (≥ 1, ≤ max) qui fait tenir une boîte dans la bande d'action. */
export function fitZoom(b, view, max = 4) {
  const w = b.x1 - b.x0 + 2 * MARGIN, h = b.y1 - b.y0 + 2 * MARGIN;
  const z = Math.floor(Math.min(view.w / w, (STAGE.bottom - STAGE.top) * view.h / h));
  return Math.max(1, Math.min(max, z));
}

/** Cadre une boîte au plus grand zoom entier où elle tient. */
export function frame(b, view, max = 4) {
  const zoom = fitZoom(b, view, max);
  return centerFor((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, zoom, view);
}

/**
 * Cible d'un plan. `ctx` : { view: {w, h}, hero, foes: [acteur], attacker, target } (acteurs
 * { x, y (pieds), w, h } ; `foes` : les créatures vivantes ; `attacker`/`target` : acteurs du coup en cours).
 */
export function shotTarget(name, { view, hero, foes, attacker = hero, target = foes[0] ?? hero }) {
  const chest = a => ({ x: a.x, y: a.y - a.h * 0.55 });
  switch (name) {
    case 'wide': return frame(boundsOf([hero, ...foes]), view, 2);
    case 'foe': return frame(boundsOf([hero, attacker]), view, 2);
    case 'push': {
      // Poussée sur l'attaquant : il pèse 60 % du cadrage, la cible reste dans le champ.
      const a = chest(attacker), t = chest(target);
      return centerFor(a.x + (t.x - a.x) * (1 - ATTACKER_WEIGHT), a.y + (t.y - a.y) * (1 - ATTACKER_WEIGHT), PUSH_ZOOM, view);
    }
    case 'final': {
      // Gros plan sur l'impact : entre le chevalier et sa cible.
      const t = chest(target), h = chest(hero);
      return centerFor((t.x + h.x) / 2, (t.y + h.y) / 2, CLOSE_ZOOM, view);
    }
    case 'scream': {
      // Gros plan sur la créature qui crie : le haut du corps, à un zoom où elle tient (le roi est grand).
      const zoom = Math.max(2, Math.min(4, Math.floor((STAGE.bottom - STAGE.top) * view.h * 0.8 / target.h)));
      return centerFor(target.x, target.y - target.h * 0.6, zoom, view);
    }
    case 'dead':
    case 'win': {
      const h = chest(hero);
      return centerFor(h.x, h.y, PUSH_ZOOM, view);
    }
    default: throw new Error(`plan inconnu : ${name}`);
  }
}

export class Camera {
  /**
   * @param {{ view: { w: number, h: number }, plan: (name: string) => { x: number, y: number, zoom: number },
   *   random?: () => number }} opts  `view` : fenêtre de jeu (lue à chaque image) ; `plan` : cible d'un plan.
   */
  constructor({ view, plan, random = Math.random }) {
    this.view = view;
    this.plan = plan;
    this.random = random;
    this.name = 'wide';
    this.speed = 3;
    const t = plan('wide');
    this.pos = { x: t.x, y: t.y };
    this.zoom = t.zoom;
    this.shakeK = 0;
    this.offset = { x: 0, y: 0 };
  }

  /** Change de plan ; `speed` : vitesse de rapprochement (La Crypte : 1,4 à 5). */
  shot(name, speed = 2.6) {
    if (!SHOTS.includes(name)) throw new Error(`plan inconnu : ${name}`);
    this.name = name;
    this.speed = speed;
  }

  /** Place la caméra sur son plan sans transition. */
  snap() {
    const t = this.plan(this.name);
    this.pos = { x: t.x, y: t.y };
    this.zoom = t.zoom;
  }

  /** Tremblement (amplitude en pixels de jeu) ; `atLeast` : garde le plus fort des deux. */
  shake(k, { atLeast = false } = {}) {
    this.shakeK = atLeast ? Math.max(this.shakeK, k) : k;
  }

  get target() { return this.plan(this.name); }

  /** Vrai tant que la caméra n'a pas rejoint son plan. */
  get moving() {
    const t = this.target;
    return this.zoom !== t.zoom || Math.abs(this.pos.x - t.x) > SNAP_POS || Math.abs(this.pos.y - t.y) > SNAP_POS;
  }

  update(dt) {
    const t = this.target;
    if (!Number.isInteger(t.zoom)) throw new Error(`plan ${this.name} : zoom ${t.zoom} non entier`);
    const k = 1 - Math.exp(-dt * this.speed);
    this.pos.x += (t.x - this.pos.x) * k;
    this.pos.y += (t.y - this.pos.y) * k;
    this.zoom += (t.zoom - this.zoom) * k;
    // À l'arrivée : zoom entier exact, position sur la cible.
    if (Math.abs(this.zoom - t.zoom) < SNAP_ZOOM) this.zoom = t.zoom;
    if (Math.abs(this.pos.x - t.x) < SNAP_POS) this.pos.x = t.x;
    if (Math.abs(this.pos.y - t.y) < SNAP_POS) this.pos.y = t.y;
    // Tremblement : décalage entier en pixels de jeu, qui retombe (La Crypte : e^(−7·dt)).
    this.shakeK *= Math.exp(-dt * 7);
    if (this.shakeK < 0.5) this.shakeK = 0;
    this.offset = {
      x: Math.round((this.random() - 0.5) * 2 * this.shakeK) + 0,   // + 0 : jamais −0
      y: Math.round((this.random() - 0.5) * 2 * this.shakeK) + 0,
    };
  }

  /**
   * Coin haut-gauche de la fenêtre dans le monde. Au zoom entier, il tombe sur un pixel de jeu entier
   * (multiple de 1/zoom) : les pixels du monde restent des blocs nets de zoom × zoom.
   */
  get topLeft() {
    const z = this.zoom;
    const snap = v => (Number.isInteger(z) ? Math.round(v * z) / z : v);
    return {
      x: snap(this.pos.x - this.view.w / 2 / z) + this.offset.x / z,
      y: snap(this.pos.y - this.view.h / 2 / z) + this.offset.y / z,
    };
  }

  /** Pixels du monde → pixels de la fenêtre de jeu. */
  toScreen(x, y) {
    const tl = this.topLeft;
    return { x: (x - tl.x) * this.zoom, y: (y - tl.y) * this.zoom };
  }

  /** Pixels de la fenêtre de jeu → pixels du monde. */
  toWorld(x, y) {
    const tl = this.topLeft;
    return { x: tl.x + x / this.zoom, y: tl.y + y / this.zoom };
  }
}
