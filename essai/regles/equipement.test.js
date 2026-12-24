import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ITEM_FOR, profileFor } from './equipement.js';
import { heroStats, itemStat } from './regles.js';
import { BASE_HP, ITEMS } from './data.js';

test('équipement visible → statistiques', () => {
  assert.equal(heroStats(profileFor(['plastron_2'])).maxHp, BASE_HP + 20);
  assert.equal(heroStats(profileFor([])).block, 0);
});

test('profil La Crypte : un objet de niveau 1 par case portée', () => {
  assert.deepEqual(profileFor(['casque_2', 'bouclier_1', 'plastron_2']), {
    items: { heaume_crete: { lvl: 1 }, ecu_croise: { lvl: 1 }, cotte_mailles: { lvl: 1 } },
    equipped: { helmet: 'heaume_crete', shield: 'ecu_croise', armor: 'cotte_mailles' },
  });
});

test('torse nu = Haillons de pèlerin : +1 souffle, aucun PV', () => {
  assert.deepEqual(profileFor([]), { items: { haillons: { lvl: 1 } }, equipped: { armor: 'haillons' } });
  const bare = heroStats(profileFor(['epee_1'])), mail = heroStats(profileFor(['epee_1', 'plastron_2']));
  assert.deepEqual([bare.maxHp, bare.breath - mail.breath], [BASE_HP, 1]);
});

test('niveaux : chaque pièce compte à son niveau, 1 par défaut ; les haillons restent au niveau 1', () => {
  const OWN = { weapon: ['atk', 'atk'], shield: ['block', 'block'], helmet: ['focus', 'focus'], armor: ['maxHp', 'hp'] };
  for (const [piece, id] of Object.entries(ITEM_FOR)) {
    for (const lvl of [1, 2, 3, 4, 5]) {
      const profile = profileFor([piece], { [piece]: lvl }), [stat, key] = OWN[ITEMS[id].slot];
      assert.equal(profile.items[id].lvl, lvl);
      const bare = stat === 'maxHp' ? BASE_HP : 0;
      assert.ok(Math.abs(heroStats(profile)[stat] - bare - itemStat(id, lvl, key)) < 1e-9, `${piece} ${lvl}`);
    }
  }
  assert.deepEqual(profileFor(['epee_1', 'plastron_1'], { plastron_1: 3, casque_1: 4 }).items, { epee_rouillee: { lvl: 1 }, plaques_runiques: { lvl: 3 } });
  assert.equal(profileFor([], { haillons: 5 }).items.haillons.lvl, 1);
});

test('chaque pièce visible désigne un objet existant', () => {
  for (const id of Object.values(ITEM_FOR)) assert.ok(ITEMS[id], id);
});

test('les 5 nouvelles pièces désignent les objets de La Crypte (et le plastron templier, objet à part)', () => {
  assert.equal(ITEM_FOR.epee_longue, 'epee_runique');
  assert.equal(ITEM_FOR.hache_double, 'hache_bourreau');
  assert.equal(ITEM_FOR.hache_bucheron, 'masse_cloutee');
  assert.equal(ITEM_FOR.casque_capuche, 'heaume_cornu');
  assert.equal(ITEM_FOR.plastron_templier, 'plastron_templier');
  assert.deepEqual(ITEMS.plastron_templier, {
    slot: 'armor', name: 'Plastron templier', rarity: 'rare',
    stats: { hp: 30, armor: 0.05 }, perLevel: { hp: 8, armor: 0.01 }, look: 'templar',
  });
});

test('plastron templier et hache double portés : armure et arme', () => {
  const p = profileFor(['plastron_templier', 'hache_double']);
  assert.equal(p.equipped.armor, 'plastron_templier');
  assert.equal(p.equipped.weapon, 'hache_bourreau');
  assert.equal(heroStats(profileFor(['plastron_templier'])).maxHp, BASE_HP + 30);
});

// data.js reste une copie exacte de src/game/data.js de La Crypte (commit fb8cfcd), à la ligne
// d'en-tête près : le plastron templier est ajouté depuis equipement.js.
test('data.js inchangé : La Crypte octet pour octet hors en-tête', () => {
  const text = readFileSync(new URL('./data.js', import.meta.url), 'utf8');
  const body = text.slice(text.indexOf('\n') + 1);
  assert.equal(createHash('sha256').update(body).digest('hex'),
    '6d96cc73d960f47cf3b5fed29ff1ad19f865f4a76759428ec1923c6e3ea2b10d');
});
