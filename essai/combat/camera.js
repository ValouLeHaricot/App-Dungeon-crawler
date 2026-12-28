// Caméra 2D de l'écran de combat — fonctions pures, sans Three.js (testées par node:test).
//
// La caméra est un point du monde (pixels du monde, y vers le bas) posé au centre de la fenêtre de jeu,
// et un zoom (pixels de jeu par pixel du monde). Un plan est une cible { x, y, zoom } calculée à chaque
// image à partir des acteurs (ils bougent pendant le plan) ; la caméra la rejoint en douceur, comme le
// `shot(pos, look, fov, speed)` de La Crypte (src/render/engine.js : rapprochement 1 − e^(−dt·speed)).
// Au repos, un pixel du monde fait un nombre entier de pixels de l'écran (zoom × facteur de la fenêtre) : le rendu est net.
//
// Elle reste en arrière (façon Pokémon) : un seul plan large, fixe, pour tout le combat, sur le décor peint. Seuls le
// coup final et le cri d'un gardien s'en rapprochent, d'un tiers au plus : les personnages sont déjà grands. Elle ne montre
// jamais un bord de l'image, secousse comprise ; sous l'image, le bas uni continue.
//
// Le monde se dessine toujours au zoom 1 (`base`), pixel pour pixel ; c'est l'agrandissement vers l'écran qui en montre
// une partie (scene.js) : à tout zoom, les pixels du monde restent des carrés nets.
import { gameViewport } from '../iso.js';
import { HERO_FEET, UNDER_HERO, BODY } from './arene.js';

export const SHOTS = ['wide', 'push', 'foe', 'final', 'scream', 'dead', 'win'];

// Bande de la fenêtre de jeu où se joue l'action (fractions de la hauteur) : sous la barre du monstre en haut,
// au-dessus de l'interface du bas.
export const STAGE = { top: 0.1, bottom: 0.71 };
export const NAMEPLATE = 54;              // pixels du monde : place de l'encoche et de la barre du monstre, au-dessus de sa tête
const CLOSER = 4 / 3;              // rapprochement du coup final et du cri
const FINISH_LOW = 0.84;           // coup final : les boutons sont cachés, les pieds peuvent descendre jusque-là (part de la hauteur)
const CRY_MARGIN = 3;              // pixels du monde autour d'une créature qui crie
const COMBAT_MIN = { w: 180, h: 320 };   // plus petite fenêtre de jeu du combat
const SNAP_ZOOM = 0.01, SNAP_POS = 0.25;

/**
 * Fenêtre de jeu du combat sur un écran de `physW` × `physH` pixels physiques (gameViewport). Le combat a son propre
 * facteur, environ le double de celui de l'étage : le chevalier (112 px) fait plus de la moitié de la largeur.
 */
export const combatViewport = (physW, physH) => gameViewport(physW, physH, COMBAT_MIN);

/**
 * Plan large : coin haut-gauche dans le monde. L'image est centrée ; sur un écran court, son haut est coupé, sans
 * jamais passer le haut du plus grand monstre (`crown`, y du monde) sous sa barre de vie.
 */
export function wideView(view, backdrop, crown = Infinity) {
  const low = Math.ceil(HERO_FEET.y + UNDER_HERO - STAGE.bottom * view.h);
  return { x0: Math.floor((backdrop.w - view.w) / 2), y0: Math.max(backdrop.top, Math.min(low, crown - NAMEPLATE)) };
}

/** Centre de caméra qui pose le point (fx, fy) du monde au centre de la bande d'action. */
function centerFor(fx, fy, zoom, view) {
  const stageMid = (STAGE.top + STAGE.bottom) / 2;
  return { x: fx, y: fy + (0.5 - stageMid) * view.h / zoom, zoom };
}

/**
 * Cible d'un plan. `ctx` : { view: {w, h, scale}, backdrop: {w, top}, hero, target, crown } (acteurs { x, y (pieds), w, h } ;
 * `target` : la créature visée ou qui crie, avec `cry`, la place que prend son cri autour de ses pieds { x0, y0, x1, y1 } ;
 * `crown` : voir wideView). Pour `final`, `hero.leap` : hauteur de son bond, arme comprise.
 */
export function shotTarget(name, { view, backdrop, hero, target, crown }) {
  if (!SHOTS.includes(name)) throw new Error(`plan inconnu : ${name}`);
  const closer = Math.round(view.scale * CLOSER);      // pixels de l'écran par pixel du monde
  // Gros plan sur l'impact, entre le chevalier et sa cible.
  const chest = a => a.y - a.h * BODY.Spine02;
  if (name === 'final') {
    // Ni le bond du chevalier ni une tête ne passe sous la barre de vie, ni ses pieds sous l'interface : le plan se
    // rapproche moins, ou pas, sur un écran court.
    const top = Math.min(crown ?? Infinity, target.y - target.h, hero.y - (hero.leap ?? hero.h)), feet = Math.max(hero.y, target.y) + UNDER_HERO;
    const fit = Math.floor(view.scale * (FINISH_LOW * view.h - NAMEPLATE) / (feet - top));
    const zoom = Math.max(view.scale, Math.min(closer, fit)) / view.scale;
    const shot = centerFor((hero.x + target.x) / 2, (chest(hero) + chest(target)) / 2, zoom, view), half = view.h / 2 / zoom;
    return { ...shot, y: Math.min(Math.max(shot.y, feet - FINISH_LOW * view.h / zoom + half), top - NAMEPLATE / zoom + half) };
  }
  // Gros plan sur la créature qui crie, entière, bras ouverts : le roi laisse moins de place pour s'approcher.
  if (name === 'scream') {
    const { x0, x1, y0 } = target.cry;
    const fit = Math.floor(view.scale * Math.min(view.w / (x1 - x0 + 2 * CRY_MARGIN), (STAGE.bottom - STAGE.top) * view.h / -y0));
    return centerFor(target.x + (x0 + x1) / 2, target.y + y0 / 2, Math.max(view.scale, Math.min(closer, fit)) / view.scale, view);
  }
  const { x0, y0 } = wideView(view, backdrop, crown);
  return { x: x0 + view.w / 2, y: y0 + view.h / 2, zoom: 1 };
}

export class Camera {
  /**
   * @param {{ view: { w: number, h: number, scale: number }, backdrop: { w: number }, random?: () => number,
   *   plan: (name: string) => { x: number, y: number, zoom: number } }} opts  `view` : fenêtre de jeu et son
   *   facteur (lus à chaque image) ; `backdrop` : image du décor, dont la caméra ne sort pas ; `plan` : cible d'un plan.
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
    const k = 1 - Math.exp(-dt * this.speed);
    this.pos.x += (t.x - this.pos.x) * k;
    this.pos.y += (t.y - this.pos.y) * k;
    this.zoom += (t.zoom - this.zoom) * k;
    // À l'arrivée : zoom exact, position sur la cible.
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
   * Coin haut-gauche de la fenêtre dans le monde, sur un pixel de l'écran. Tremblement compris, il reste dans l'image
   * (en haut et sur les côtés ; un écran plus large qu'elle la centre).
   */
  get topLeft() {
    const z = this.zoom, px = z * this.view.scale;
    const x = Math.round((this.pos.x - this.view.w / 2 / z) * px) / px + this.offset.x / z;
    const y = Math.round((this.pos.y - this.view.h / 2 / z) * px) / px + this.offset.y / z;
    const room = this.backdrop.w - this.view.w / z;
    return { x: room > 0 ? Math.max(0, Math.min(x, Math.floor(room * px) / px)) : x, y: Math.max(0, y) };
  }

  /** Coin haut-gauche de l'image à dessiner au zoom 1 (pixels entiers du monde) : elle contient tout ce qui se voit. */
  get base() {
    const { x, y } = this.topLeft;
    return { x: Math.floor(x + 1e-6), y: Math.floor(y + 1e-6) };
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
