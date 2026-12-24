// La forge : l'or améliore les pièces possédées, du niveau 1 au niveau 5 (prix et bonus de La Crypte). Fonctions
// pures ; `profile` : une sauvegarde (sauvegarde.js) ou la partie en cours (partie.js).
import { upgradeCost } from '../regles/data.js';
import { ITEM_FOR } from '../regles/equipement.js';
import { PIECES, NAMES, rarityOf, bonusText } from './butin.js';

const levelOf = ({ levels }, piece) => levels[piece] ?? 1;

/**
 * Pièces possédées : [{ piece, name, rarity, level, now, next, cost, missing }] ; `now`, `next` : bonus en français au
 * niveau actuel et au suivant ; `next` et `cost` nuls au niveau 5 ; `missing` : or qui manque, 0 sinon.
 */
export function forgeRows(profile) {
  const owned = new Set(profile.owned);
  return PIECES.filter(p => owned.has(p)).map(piece => {
    const level = levelOf(profile, piece), cost = upgradeCost(ITEM_FOR[piece], level);
    return {
      piece, name: NAMES[piece], rarity: rarityOf(piece), level,
      now: bonusText(piece, level), next: cost === null ? null : bonusText(piece, level + 1),
      cost, missing: cost === null || profile.gold >= cost ? 0 : cost - (profile.gold || 0),
    };
  });
}

/** Améliore `piece` : { profile, ok, reason } ; refusé, `profile` est inchangé et `reason` vaut 'absent', 'max' ou 'or'. */
export function forgeUpgrade(profile, piece) {
  const row = forgeRows(profile).find(r => r.piece === piece);
  const reason = !row ? 'absent' : row.cost === null ? 'max' : row.missing ? 'or' : null;
  if (reason) return { profile, ok: false, reason };
  return { profile: { ...profile, gold: profile.gold - row.cost, levels: { ...profile.levels, [piece]: row.level + 1 } }, ok: true, reason };
}
