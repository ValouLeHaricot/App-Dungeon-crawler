// D'après La Crypte (ValouLeHaricot/app-test-Iphone), src/core/input.js
// Les gestes de combat au pouce : toucher, ou glisser dans une des 4 directions.
// Chaque doigt donne au plus un geste par contact, daté par l'événement tactile.

const TAP_MAX_PX = 18; // en deçà (et plus court que TAP_MAX_MS) : toucher
const TAP_MAX_MS = 300;
const SWIPE_MIN_PX = 30; // à partir de là : glisser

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
   * @param {{ onGesture: (g: string, tSec: number) => void,
   *   isBlocked?: (target: Element) => boolean,
   *   expected?: () => string | null | undefined }} opts
   *   `isBlocked` : la cible est un bouton, le contact est ignoré.
   *   `expected` : le geste attendu (`() => combat.cue?.g`). Quand c'est `'tap'`,
   *   le toucher part dès `pointerdown` ; sinon il faut attendre le relâcher,
   *   le moteur jugeant le premier geste reçu (un glisser commence par un contact).
   */
  constructor(el, { onGesture, isBlocked = () => false, expected = () => null }) {
    this.el = el;
    const contacts = new Map(); // pointerId → début du contact
    const emit = (g, e) => onGesture(g, e.timeStamp / 1000);
    const judgeContact = (e, released) => {
      const start = contacts.get(e.pointerId);
      if (!start) return;
      const g = classifyGesture({ dx: e.clientX - start.x, dy: e.clientY - start.y, dtMs: e.timeStamp - start.t });
      // Tant que le doigt est posé, seul un glisser est sûr.
      if (!g || (g === 'tap' && !released)) return;
      contacts.delete(e.pointerId);
      emit(g, e);
    };
    this.listeners = {
      pointerdown: (e) => {
        if (isBlocked(e.target)) return;
        if (expected() === 'tap') {
          contacts.delete(e.pointerId);
          emit('tap', e);
        } else contacts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp });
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
