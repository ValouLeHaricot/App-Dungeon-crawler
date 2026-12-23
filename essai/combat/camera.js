// Caméra 2D de l'écran de combat — fonctions pures, sans Three.js (testées par node:test).
//
// La caméra est un point du monde (pixels du monde, y vers le bas) posé au centre de la fenêtre de jeu,
// et un zoom (pixels de jeu par pixel du monde). Un plan est une cible { x, y, zoom } calculée à chaque
// image à partir des acteurs (ils bougent pendant le plan) ; la caméra la rejoint en douceur, comme le
// `shot(pos, look, fov, speed)` de La Crypte (src/render/engine.js : rapprochement 1 − e^(−dt·speed)).
// Le zoom des plans est entier : à l'arrêt, chaque pixel du monde fait exactement zoom × zoom pixels de
// jeu (rendu net) ; pendant le mouvement, il passe par des échelles non entières.
//
// Elle reste en arrière (façon Pokémon) : un seul plan large, fixe, pour tout le combat, sur le décor peint. Seuls le
// coup final et le cri d'un monstre s'en rapprochent, deux fois. Elle ne montre jamais un bord de l'image, secousse
// comprise ; sous l'image, le bas uni continue.
import { HERO_FEET } from './arene.js';

export const SHOTS = ['wide', 'push', 'foe', 'final', 'scream', 'dead', 'win'];

// Bande de la fenêtre de jeu où se joue l'action (fractions de la hauteur) : au-dessus de l'interface
// du tiers bas, sous la barre du monstre en haut.
export const STAGE = { top: 0.1, bottom: 0.64 };
const CLOSER = 2;                  // coup final et cri : zoom, en fois celui du plan large
const BASE_MIN = { w: 340, h: 500 };   // pixels du monde : plus petit cadre du plan large
const UNDER_HERO = 22;             // pixels sous le point d'ancre du chevalier : sa jambe avancée
const SNAP_ZOOM = 0.02, SNAP_POS = 0.25;

/**
 * Zoom du plan large : 1 dans la fenêtre de jeu d'un téléphone. Un écran dont le facteur entier laisse une fenêtre bien
 * plus grande (iPhone SE : 750 × 1334 px de jeu) la remplit à 2.
 */
export function baseZoom(view) {
  return Math.max(1, Math.min(Math.floor(view.w / BASE_MIN.w), Math.floor(view.h / BASE_MIN.h)));
}

/** Plan large : coin haut-gauche dans le monde, et zoom. L'image est centrée ; sur un écran court, son haut est coupé. */
export function wideView(view, backdrop) {
  const zoom = baseZoom(view);
  return {
    x0: (backdrop.w - view.w / zoom) / 2,
    y0: Math.max(backdrop.top, Math.ceil(HERO_FEET.y + UNDER_HERO - STAGE.bottom * view.h / zoom)),
    zoom,
  };
}

/** Centre de caméra qui pose le point (fx, fy) du monde au centre de la bande d'action. */
function centerFor(fx, fy, zoom, view) {
  const stageMid = (STAGE.top + STAGE.bottom) / 2;
  return { x: fx, y: fy + (0.5 - stageMid) * view.h / zoom, zoom };
}

/**
 * Cible d'un plan. `ctx` : { view: {w, h}, backdrop: {w, top}, hero, target } (acteurs { x, y (pieds), w, h } ;
 * `target` : la créature visée ou qui crie).
 */
export function shotTarget(name, { view, backdrop, hero, target }) {
  if (!SHOTS.includes(name)) throw new Error(`plan inconnu : ${name}`);
  const { x0, y0, zoom } = wideView(view, backdrop);
  // Gros plan sur l'impact, entre le chevalier et sa cible.
  if (name === 'final') return centerFor((hero.x + target.x) / 2, (hero.y - hero.h * 0.55 + target.y - target.h * 0.55) / 2, zoom * CLOSER, view);
  // Gros plan sur la créature qui crie, entière (le roi est grand).
  if (name === 'scream') return centerFor(target.x, target.y - target.h / 2, zoom * CLOSER, view);
  return { x: x0 + view.w / zoom / 2, y: y0 + view.h / zoom / 2, zoom };
}

export class Camera {
  /**
   * @param {{ view: { w: number, h: number }, backdrop: { w: number }, random?: () => number,
   *   plan: (name: string) => { x: number, y: number, zoom: number } }} opts  `view` : fenêtre de jeu (lue à chaque
   *   image) ; `backdrop` : image du décor, dont la caméra ne sort pas ; `plan` : cible d'un plan.
   */
  constructor({ view, backdrop, plan, random = Math.random }) {
    this.view = view;
    this.backdrop = backdrop;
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
   * (multiple de 1/zoom) : les pixels du monde restent des blocs nets de zoom × zoom. Tremblement compris, il reste
   * dans l'image (en haut et sur les côtés ; un écran plus large qu'elle la centre).
   */
  get topLeft() {
    const z = this.zoom;
    const snap = v => (Number.isInteger(z) ? Math.round(v * z) / z : v);
    const x = snap(this.pos.x - this.view.w / 2 / z) + this.offset.x / z;
    const y = snap(this.pos.y - this.view.h / 2 / z) + this.offset.y / z;
    const room = this.backdrop.w - this.view.w / z;
    return { x: room > 0 ? Math.max(0, Math.min(x, Math.floor(room * z) / z)) : x, y: Math.max(0, y) };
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
