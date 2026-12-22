// D'après La Crypte (ValouLeHaricot/app-test-Iphone), src/core/input.js
// Les gestes de combat au pouce : toucher, ou glisser dans une des 4 directions.
// Chaque doigt donne au plus un geste par contact, daté par l'événement tactile.

const TAP_MAX_PX = 18; // en deçà (et plus court que TAP_MAX_MS) : toucher
const TAP_MAX_MS = 300;
const SWIPE_MIN_PX = 24; // à partir de là : glisser (seuil de La Crypte)
const SWIPE_LAG = 0.025; // un glisser est reconnu après coup : le moteur le déduit (La Crypte)

/** `dx`, `dy` en pixels CSS depuis le début du contact. */
export function classifyGesture({ dx, dy, dtMs }) {
  const dist = Math.hypot(dx, dy);
  if (dist >= SWIPE_MIN_PX) {
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
    return dy > 0 ? 'down' : 'up';
  }
  return dist < TAP_MAX_PX && dtMs < TAP_MAX_MS ? 'tap' : null;
}

export class Gestures {
  /**
   * @param {EventTarget} el  zone de jeu (`touch-action: none`).
   * @param {{ onGesture: (g: string, tSec: number, lag: number) => boolean | void,
   *   isBlocked?: (target: Element) => boolean,
   *   expected?: () => string | null | undefined }} opts
   *   `isBlocked` : la cible est un bouton, le contact est ignoré.
   *   `onGesture` : brancher sur `combat.gesture`. S'il renvoie `false` (geste refusé :
   *   trop tôt, rien d'attendu), le contact reste utilisable pour un glisser.
   *   `expected` : le geste attendu,
   *   `() => (combat.cue && !combat.cue.res ? combat.cue.g : null)`. Quand c'est `'tap'`,
   *   le toucher part dès `pointerdown` ; sinon il faut attendre le relâcher,
   *   le moteur jugeant le premier geste reçu (un glisser commence par un contact).
   */
  constructor(el, { onGesture, isBlocked = () => false, expected = () => null }) {
    this.el = el;
    const contacts = new Map(); // pointerId → début du contact
    const emit = (g, e) => onGesture(g, e.timeStamp / 1000, g === 'tap' ? 0 : SWIPE_LAG) !== false;
    const begin = (e, noTap) => contacts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp, noTap });
    const judgeContact = (e, released) => {
      const start = contacts.get(e.pointerId);
      if (!start) return;
      const g = classifyGesture({ dx: e.clientX - start.x, dy: e.clientY - start.y, dtMs: e.timeStamp - start.t });
      // Tant que le doigt est posé, seul un glisser est sûr.
      if (!g || (g === 'tap' && (!released || start.noTap))) return;
      // Un glisser quand un toucher est attendu ne compte pas (La Crypte).
      const counts = g === 'tap' || expected() !== 'tap';
      if (counts && emit(g, e)) contacts.delete(e.pointerId);
      // Sinon le contact repart d'ici : il faudra un nouveau trajet, et ce ne sera plus un toucher.
      else begin(e, true);
    };
    this.listeners = {
      pointerdown: (e) => {
        if (isBlocked(e.target)) return;
        contacts.delete(e.pointerId);
        if (expected() !== 'tap') begin(e, false);
        else if (!emit('tap', e)) begin(e, true);
      },
      pointermove: (e) => judgeContact(e, false),
      pointerup: (e) => {
        judgeContact(e, true);
        contacts.delete(e.pointerId);
      },
      pointercancel: (e) => contacts.delete(e.pointerId),
    };
    this.contacts = contacts;
  }

  enable() {
    for (const [type, fn] of Object.entries(this.listeners)) this.el.addEventListener(type, fn);
  }

  disable() {
    for (const [type, fn] of Object.entries(this.listeners)) this.el.removeEventListener(type, fn);
    this.contacts.clear();
  }
}
