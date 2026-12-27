import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fight, descend, winRate, PLAYERS, OUTFITS } from './equilibre.js';

// La mesure qui compte est la descente entière : 5 points au plus entre les styles. Un adversaire donné peut en
// favoriser un davantage (10 points au plus) : c'est leur caractère.
const N = 1000, RUN_MARGIN = 5, FOE_MARGIN = 10;
/** Victoires (%) de chaque style ; échoue si une arme à deux mains s'écarte du bouclier de plus de `margin` points. */
function compare(label, play, margin) {
  const [shield, sword, axe] = Object.values(OUTFITS).map(worn => winRate(N, seed => play(worn, seed)));
  const said = `${label} : bouclier ${shield} %, épée longue ${sword} %, double hache ${axe} %`;
  assert.ok(shield > 15 && shield < 90, `${said} : trop facile ou trop dur pour comparer`);
  assert.ok(Math.abs(sword - shield) <= margin && Math.abs(axe - shield) <= margin, said);
  return said;
}
const against = (ids, floorIndex, level, cycle) => (worn, seed) => (
  fight({ worn, level, floorIndex, cycle, player: PLAYERS.moyen, seed, foes: ids.map(id => ({ id })) }).won);

test('joueur moyen, pièces de même niveau, un adversaire à la fois : trois styles à 10 points près', () => {
  for (const [ids, floorIndex, level, cycle] of [
    [['king'], 2, 1, 1], [['king'], 2, 3, 3], [['king'], 2, 5, 5], [['jailer'], 1, 1, 4], [['jailer'], 1, 3, 6],
    [['ghoul', 'skeleton'], 2, 1, 7], [['ghoul', 'skeleton', 'ghoul'], 2, 1, 5], [['ghoul', 'skeleton', 'ghoul'], 2, 3, 8], [['ghoul', 'skeleton', 'ghoul'], 2, 5, 11],
  ]) compare(`${ids}, niveau ${level}, cycle ${cycle}`, against(ids, floorIndex, level, cycle), FOE_MARGIN);
});

// Quelques minutes : `EQUILIBRE=1 node --test essai/combat/equilibre.test.js` ; à relancer quand styles.js change.
test('joueur moyen, descentes entières, compétences gagnées en route : trois styles à 5 points près', { skip: !process.env.EQUILIBRE && 'long : EQUILIBRE=1' }, t => {
  for (const [level, cycle] of [[1, 1], [3, 3]]) {
    t.diagnostic(compare(`niveau ${level}, cycle ${cycle}`, (worn, seed) => descend({ worn, level, cycle, player: PLAYERS.moyen, seed }) === 3, RUN_MARGIN));
  }
});
