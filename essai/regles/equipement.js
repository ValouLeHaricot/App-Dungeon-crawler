// Lien entre les pièces visibles du chevalier (calques de assets/hero) et les objets de La Crypte.

import { ITEMS } from './data.js';

export const ITEM_FOR = {
  casque_1: 'heaume_simple',
  casque_2: 'heaume_crete',
  plastron_1: 'plaques_runiques',
  plastron_2: 'cotte_mailles',
  epee_1: 'epee_rouillee',
  bouclier_1: 'ecu_croise',
  epee_longue: 'epee_runique',
  hache_double: 'hache_bourreau',
  hache_bucheron: 'masse_cloutee',
  casque_capuche: 'heaume_cornu',
  plastron_templier: 'plastron_templier',
};

// Objet propre au jeu (data.js reste une copie exacte de La Crypte) : armure rare, entre la Cotte de
// mailles (+20 PV, commune) et les Plaques runiques (+45 PV, armure 10 %, épiques).
ITEMS.plastron_templier = {
  slot: 'armor', name: 'Plastron templier', rarity: 'rare',
  stats: { hp: 30, armor: 0.05 }, perLevel: { hp: 8, armor: 0.01 }, look: 'templar',
};

/**
 * Profil attendu par `heroStats` pour la tenue `worn` ; une case vide ne porte aucun objet, sauf l'armure :
 * torse nu = Haillons de pèlerin (+1 souffle, spec niveau section 6). `levels` : { pièce: niveau }, 1 par défaut.
 */
export function profileFor(worn, levels = {}) {
  const items = {};
  const equipped = {};
  for (const piece of worn) {
    const id = ITEM_FOR[piece];
    if (!id) continue;
    items[id] = { lvl: levels[piece] ?? 1 };
    equipped[ITEMS[id].slot] = id;
  }
  if (!equipped.armor) {
    items.haillons = { lvl: 1 };
    equipped.armor = 'haillons';
  }
  return { items, equipped };
}
