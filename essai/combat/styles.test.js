import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STYLES, styleOf, hasShield, oneHandedIn, handsFree, canUse, skillText, statsFor } from './styles.js';
import { strikesOf } from './rejeu.js';
import { heroStats } from '../regles/regles.js';
import { profileFor } from '../regles/equipement.js';
import { GESTURES, HERO_MOVES, SKILLS } from '../regles/data.js';
import { ITEMS } from '../regles/data.js';

test('style d’après l’arme, où qu’elle soit dans la tenue', () => {
  assert.deepEqual([['epee_1', 'bouclier_1'], ['hache_bucheron'], [], ['casque_1', 'epee_longue'], ['hache_double', 'plastron_1']].map(styleOf),
    ['bouclier', 'bouclier', 'bouclier', 'epee2', 'hache2']);
});

test('mains : pas de bouclier avec une arme à deux mains', () => {
  assert.deepEqual(handsFree(['bouclier_1', 'hache_double', 'casque_1']), ['hache_double', 'casque_1']);
  assert.deepEqual(handsFree(['bouclier_1', 'hache_bucheron']), ['bouclier_1', 'hache_bucheron']);
  assert.deepEqual([hasShield(['bouclier_1']), hasShield(['epee_1']), oneHandedIn(['casque_1', 'hache_bucheron']), oneHandedIn(['epee_longue'])], [true, false, 'hache_bucheron', undefined]);
  assert.deepEqual([canUse('bouclier', ['epee_1']), canUse('bouclier', ['bouclier_1']), canUse('sang', ['epee_1'])], [false, true, true]);
});

test('style bouclier : les nombres de La Crypte ; les autres : plus de gestes légers, ou moins et plus forts', () => {
  const { bouclier, epee2, hache2 } = STYLES, light = HERO_MOVES.light, heavy = HERO_MOVES.heavy;
  assert.deepEqual([bouclier.light, bouclier.heavy], [{ gestures: 2, dmg: light.dmg, gap: light.gap, final: 16 }, { gestures: 3, dmg: heavy.dmg, gap: heavy.gap, final: 26, all: false }]);
  const blow = (style, item) => style.light.dmg * ITEMS[item].stats.atk;
  assert.ok(epee2.light.gestures === 3 && epee2.light.gap < bouclier.light.gap && blow(epee2, 'epee_runique') < blow(bouclier, 'masse_cloutee'));
  assert.ok(hache2.light.gestures === 2 && hache2.light.gap > bouclier.light.gap && blow(hache2, 'hache_bourreau') > 2 * blow(bouclier, 'masse_cloutee'));
});

test('chaque style : ses planches ont un coup pour chaque geste, et le coup final', () => {
  for (const [id, { combat }] of Object.entries(STYLES)) {
    const coups = strikesOf(combat);
    for (const g of [...GESTURES, 'final']) assert.ok(coups[g].w < coups[g].r && coups[g].r < coups[g].h && coups[g].h < coups[g].e, `${id} ${g}`);
    assert.equal(!!coups.lourd, STYLES[id].heavy.all, id);
  }
});

test('statistiques : celles de La Crypte à une main ; à deux mains, un peu plus de dégâts par niveau', () => {
  const at = (worn, lvl) => [statsFor(worn, { [worn[0]]: lvl }), heroStats(profileFor(worn, { [worn[0]]: lvl }))];
  for (const lvl of [1, 5]) for (const w of ['epee_1', 'hache_bucheron']) assert.deepEqual(...at([w, 'bouclier_1'], lvl));
  for (const w of ['epee_longue', 'hache_double']) {
    assert.deepEqual(...at([w], 1));
    const [mine, theirs] = at([w], 5);
    assert.ok(mine.atk > theirs.atk && mine.maxHp === theirs.maxHp);
  }
  assert.deepEqual(statsFor([]), heroStats(profileFor([])));
});

test('« Double frappe » dit le vrai nombre de gestes ; les autres textes sont ceux de La Crypte', () => {
  for (const id of Object.keys(SKILLS)) assert.equal(skillText(id, 1, ['epee_1']), SKILLS[id].desc(1), id);
  assert.match(skillText('double', 1, ['epee_longue']), /demande 4 gestes/);
  assert.match(skillText('double', 2, ['hache_double']), /demande 4 gestes/);
});
