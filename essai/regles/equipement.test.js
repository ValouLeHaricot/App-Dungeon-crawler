import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_FOR, profileFor } from './equipement.js';
import { heroStats } from './regles.js';
import { BASE_HP, ITEMS } from './data.js';

test('équipement visible → statistiques', () => {
  assert.equal(heroStats(profileFor(['plastron_2'])).maxHp, BASE_HP + 20);
  assert.equal(heroStats(profileFor([])).block, 0);
});

test('profil La Crypte : un objet de niveau 1 par case portée', () => {
  assert.deepEqual(profileFor(['casque_2', 'bouclier_1']), {
    items: { heaume_crete: { lvl: 1 }, ecu_croise: { lvl: 1 } },
    equipped: { helmet: 'heaume_crete', shield: 'ecu_croise' },
  });
  assert.deepEqual(profileFor([]), { items: {}, equipped: {} });
});

test('chaque pièce visible désigne un objet existant', () => {
  for (const id of Object.values(ITEM_FOR)) assert.ok(ITEMS[id], id);
});
