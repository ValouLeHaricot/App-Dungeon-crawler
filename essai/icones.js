// Icônes de l'interface : cases de assets/icones/pieces.png (tools/pixel/icones_sac.py), dans l'ordre de la planche.
import { PIECES } from './niveau/butin.js';

const SHEET = [...PIECES, 'sac', 'or'];

/** Icône (HTML) d'une pièce, du 'sac' ou de l'or ('or'). */
export const icon = name => `<i class="ic" style="--n:${SHEET.indexOf(name)}" aria-hidden="true"></i>`;
