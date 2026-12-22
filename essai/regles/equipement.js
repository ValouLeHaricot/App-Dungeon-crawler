// Lien entre les pièces visibles du chevalier (calques de assets/hero) et les objets de La Crypte.

import { ITEMS } from './data.js';

export const ITEM_FOR = {
  casque_1: 'heaume_simple',
  casque_2: 'heaume_crete',
  plastron_1: 'plaques_runiques',
  plastron_2: 'cotte_mailles',
  epee_1: 'epee_rouillee',
  bouclier_1: 'ecu_croise',
};

/** Profil attendu par `heroStats` pour la tenue `worn` ; une case vide ne porte aucun objet. */
export function profileFor(worn) {
  const items = {};
  const equipped = {};
  for (const piece of worn) {
    const id = ITEM_FOR[piece];
    if (!id) continue;
    items[id] = { lvl: 1 };
    equipped[ITEMS[id].slot] = id;
  }
  return { items, equipped };
}
