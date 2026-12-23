// Brouillard de l'étage (spec niveau, section 6) : cases jamais vues noires, cases vues puis quittées
// assombries, salle ou couloir où l'on est éclairé. Fonctions pures, sans rendu (le fondu dans le temps
// est dans rendu-etage.js).
import { lineOfSight } from '../monstre.js';

export const DIM = 0.45;          // éclat d'une case vue, hors de vue
const CORRIDOR_SIGHT = 4;         // cases vues autour de soi dans un couloir

const key = (gx, gy) => `${gx},${gy}`;

/**
 * Cases "gx,gy" vues depuis `pos` : la salle courante entière ; en couloir, le sol à 4 cases au plus en
 * ligne de vue (depuis le centre de la case ; seuls les murs cachent, pas les accessoires).
 */
export function visibility(floor, pos) {
  const x = Math.floor(pos.gx + 0.5), y = Math.floor(pos.gy + 0.5), out = new Set();
  const room = floor.rooms.find(r => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
  if (room) {
    for (let gy = room.y; gy < room.y + room.h; gy++) for (let gx = room.x; gx < room.x + room.w; gx++) out.add(key(gx, gy));
    return out;
  }
  const wall = (gx, gy) => gx < 0 || gy < 0 || gx >= floor.w || gy >= floor.h || floor.floor[gy * floor.w + gx] !== 1;
  for (let gy = y - CORRIDOR_SIGHT; gy <= y + CORRIDOR_SIGHT; gy++) {
    for (let gx = x - CORRIDOR_SIGHT; gx <= x + CORRIDOR_SIGHT; gx++) {
      if (wall(gx, gy) || Math.hypot(gx - x, gy - y) > CORRIDOR_SIGHT) continue;
      if (lineOfSight({ gx: x, gy: y }, { gx, gy }, wall)) out.add(key(gx, gy));
    }
  }
  return out;
}

/** Mémoire des cases vues ; `shade` : 0 jamais vue, 0,45 vue, 1 en vue. */
export class Fog {
  constructor() {
    this.seen = new Set();
    this.visible = new Set();
  }

  update(visible) {
    this.visible = visible;
    for (const c of visible) this.seen.add(c);
  }

  shade(gx, gy) {
    const c = key(gx, gy);
    return this.visible.has(c) ? 1 : this.seen.has(c) ? DIM : 0;
  }
}
