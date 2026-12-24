import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgeRows, forgeUpgrade } from './forge.js';
import { PIECES, NAMES } from './butin.js';
import { startRun } from './partie.js';
import { newSave } from './sauvegarde.js';

const profile = (gold, levels) => ({ ...newSave(), gold, owned: Object.keys(levels), levels });
const plain = s => s.replaceAll('\u00a0', ' ');

test('prix par rareté et niveau, ceux de La Crypte', () => {
  const costs = piece => [1, 2, 3, 4, 5].map(l => forgeRows(profile(0, { [piece]: l }))[0].cost);
  assert.deepEqual(costs('epee_1'), [30, 90, 165, 255, null]);
  assert.deepEqual(costs('casque_2'), [50, 140, 265, 410, null]);
  assert.deepEqual(costs('plastron_1'), [70, 210, 395, 615, null]);
});

test('lignes : pièces possédées seulement, bonus du niveau et du suivant, or manquant', () => {
  const rows = forgeRows(profile(60, { epee_1: 1, plastron_1: 2, casque_1: 5 })).map(r => ({ ...r, now: plain(r.now), next: r.next && plain(r.next) }));
  assert.deepEqual(rows, [
    { piece: 'casque_1', name: 'Heaume à plumet', rarity: 'commun', level: 5, now: '+8 % de temps par geste', next: null, cost: null, missing: 0 },
    { piece: 'plastron_1', name: 'Plaques runiques', rarity: 'epique', level: 2, now: '+55 vie, 12 % d’armure', next: '+65 vie, 14 % d’armure', cost: 210, missing: 150 },
    { piece: 'epee_1', name: 'Épée rouillée', rarity: 'commun', level: 1, now: 'Dégâts ×1', next: 'Dégâts ×1,08', cost: 30, missing: 0 },
  ]);
});

test('chaque amélioration se lit : le bonus suivant diffère toujours', () => {
  for (const p of PIECES) for (const l of [1, 2, 3, 4]) {
    const [row] = forgeRows(profile(0, { [p]: l }));
    assert.notEqual(row.now, row.next, `${p} ${l}`);
    assert.equal(row.name, NAMES[p]);
  }
});

test('améliorer : or retiré, un niveau de plus, le profil d’avant intact', () => {
  const before = profile(100, { epee_1: 1 }), copy = structuredClone(before), r = forgeUpgrade(before, 'epee_1');
  assert.deepEqual([r.ok, r.reason, r.profile], [true, null, { ...before, gold: 70, levels: { epee_1: 2 } }]);
  assert.deepEqual(before, copy);
});

test('refus : or insuffisant, niveau 5, pièce absente ; rien ne change', () => {
  for (const [p, piece, reason] of [[profile(29, { epee_1: 1 }), 'epee_1', 'or'], [profile(9999, { epee_1: 5 }), 'epee_1', 'max'],
    [profile(9999, { epee_1: 1 }), 'casque_1', 'absent'], [profile(9999, { epee_1: 1 }), 'haillons', 'absent']]) {
    const r = forgeUpgrade(p, piece);
    assert.deepEqual([r.ok, r.reason], [false, reason]);
    assert.equal(r.profile, p);
  }
});

test('or illisible : jamais d’achat, le prix entier manque', () => {
  for (const gold of [NaN, undefined, -5]) {
    const p = profile(gold, { epee_1: 1 }), r = forgeUpgrade(p, 'epee_1');
    assert.deepEqual([r.ok, r.reason, r.profile === p], [false, 'or', true]);
    assert.ok(forgeRows(p)[0].missing >= 30);
  }
});

test('Review Focus 4 — double toucher : un seul achat ; l’or ne descend jamais sous zéro', () => {
  const p = profile(30, { epee_1: 1 });
  // Deux appels partis du même profil : le même achat. Le second parti du profil payé : plus assez d'or.
  assert.deepEqual(forgeUpgrade(p, 'epee_1'), forgeUpgrade(p, 'epee_1'));
  const once = forgeUpgrade(p, 'epee_1').profile, twice = forgeUpgrade(once, 'epee_1');
  assert.deepEqual([twice.ok, twice.profile.gold, twice.profile.levels.epee_1], [false, 0, 2]);
  let q = profile(1000, Object.fromEntries(PIECES.map(n => [n, 1])));
  for (let i = 0; i < 200; i++) {
    q = forgeUpgrade(q, PIECES[i % PIECES.length]).profile;
    assert.ok(q.gold >= 0);
  }
});

test('la partie en cours (pièces en Set) passe aussi à la forge', () => {
  const game = startRun(profile(50, { epee_1: 1 }), 1);
  assert.equal(forgeRows(game)[0].level, 1);
  assert.equal(forgeUpgrade(game, 'epee_1').profile.levels.epee_1, 2);
});
