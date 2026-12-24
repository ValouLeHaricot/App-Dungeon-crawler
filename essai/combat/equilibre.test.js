import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fight, descend, winRate, PLAYERS, OUTFITS } from './equilibre.js';

const N = 1000, MARGIN = 5;
/** Victoires (%) de chaque style ; échoue si une arme à deux mains s'écarte du bouclier de plus de MARGIN points. */
function compare(label, play, n = N) {
  const [shield, sword, axe] = Object.values(OUTFITS).map(worn => winRate(n, seed => play(worn, seed)));
  const said = `${label} : bouclier ${shield} %, épée longue ${sword} %, double hache ${axe} %`;
  assert.ok(shield > 15 && shield < 90, `${said} : trop facile ou trop dur pour comparer`);
  assert.ok(Math.abs(sword - shield) <= MARGIN && Math.abs(axe - shield) <= MARGIN, said);
}
const against = (ids, floorIndex, level, cycle, player = PLAYERS.moyen) => (worn, seed) => (
  fight({ worn, level, floorIndex, cycle, player, seed, foes: ids.map(id => ({ id })) }).won);

test('joueur moyen contre le roi, pièces de même niveau : trois styles à 5 points près', () => {
  compare('niveau 1', against(['king'], 2, 1, 1));
  compare('niveau 3', against(['king'], 2, 3, 3));
});

test('joueur moyen contre un groupe de 3 : trois styles à 5 points près', () => {
  compare('niveau 1', against(['ghoul', 'skeleton', 'ghoul'], 2, 1, 5));
  compare('niveau 3', against(['ghoul', 'skeleton', 'ghoul'], 2, 3, 8));
});

// Une à deux minutes : `EQUILIBRE=1 node --test essai/combat/equilibre.test.js`.
test('descentes entières, avec les compétences gagnées en route : trois styles à 5 points près', { skip: !process.env.EQUILIBRE && 'long : EQUILIBRE=1' }, () => {
  for (const [level, cycle] of [[1, 1], [3, 3]]) compare(`niveau ${level}, cycle ${cycle}`, (worn, seed) => descend({ worn, level, cycle, player: PLAYERS.moyen, seed }) === 3);
});
