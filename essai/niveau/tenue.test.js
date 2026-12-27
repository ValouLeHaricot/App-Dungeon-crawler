import { test } from 'node:test';
import assert from 'node:assert/strict';
import './faux-three.js';
import { newGame, grant } from './partie.js';
import { dress, equip } from './butin.js';
import { STYLES, styleOf } from '../combat/styles.js';
import { slotOf } from '../memoire.js';

const { makeDresser, prefetchCombat } = await import('./tenue.js');
const { HeroLayers } = await import('../hero.js');
const { loadBlob } = await import('../chargement.js');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const meta = { cell: [10, 10], anchor: [5, 5], directions: 8, anims: { idle: { fps: 1, frames: 1, loop: true, rects: [] } } };

/** Le vrai apply et le vrai HeroLayers ; `down` : fichiers (style/pièce) perdus pour l'instant. */
function setup(worn, down) {
  const game = newGame(1), hints = [], marks = [];
  grant(game, ['epee_1', 'epee_longue', 'hache_double', 'bouclier_1', 'casque_1', 'casque_2', ...worn]);
  dress(game, worn);
  const sheet = () => ({ meta, texture: { image: {}, dispose() {} } });
  const set = id => ({
    id, names: ['corps', 'casque_1', 'casque_2', 'bouclier_1', 'epee_1', 'epee_longue', 'hache_double'],
    load: async name => { if (down.has(`${id}/${name}`)) throw new Error(`${id}/${name} introuvable`); return sheet(); },
  });
  const hero = new HeroLayers({ initTexture() {} }, sheet(), set(styleOf(game.worn)));
  const apply = makeDresser({
    game, hero, setOf: async style => set(style), fight: () => null, ready: () => false, done() {},
    hint: t => hints.push(t), mark: () => marks.push(1), retryMs: 20,
  });
  const touch = piece => { dress(game, equip(game.worn, piece, game.oneHanded)); return apply(piece); };
  return { game, hero, hints, marks, apply, touch };
}
const quiet = async f => { const { error } = console; console.error = () => {}; try { await f(); } finally { console.error = error; } };

test('épée perdue au lancement, puis jeu de l’épée longue perdu : la partie garde une arme, et l’on réessaie jusqu’à l’avoir', () => quiet(async () => {
  const down = new Set(['bouclier/epee_1', 'epee2/corps']), k = setup(['epee_1', 'bouclier_1'], down);
  assert.equal(await k.apply(), false);
  assert.deepEqual([k.hero.worn, k.game.worn], [['bouclier_1'], ['epee_1', 'bouclier_1']]);
  assert.equal(await k.touch('epee_longue'), false);
  assert.deepEqual(k.game.worn, ['epee_longue']);
  await wait(50);
  assert.ok(k.game.worn.some(p => slotOf(p) === 'epee'));
  assert.ok(k.hints.length >= 3 && k.hints.every(t => t.endsWith('nouvel essai…')), k.hints.join(' | '));
  down.clear();
  await wait(60);
  assert.deepEqual([k.hero.worn, k.hero.source.id], [['epee_longue'], 'epee2']);
}));

test('jeu perdu : la tenue d’avant revient en entier, et c’est la pièce touchée qui est nommée', () => quiet(async () => {
  const down = new Set(['bouclier/corps']), k = setup(['epee_longue', 'casque_1'], down);
  await k.apply();
  await k.touch('bouclier_1');
  assert.deepEqual([k.game.worn.toSorted(), k.hero.worn.toSorted()], [['casque_1', 'epee_longue'], ['casque_1', 'epee_longue']]);
  assert.deepEqual([k.hints, k.marks.length], [['Écu croisé : chargement impossible, tenue d’avant gardée'], 1]);
  // Une arme touchée, puis un casque pendant qu'elle charge : c'est le casque, touché en dernier, qui manque.
  const l = setup(['epee_1', 'bouclier_1', 'casque_1'], new Set(['hache2/casque_2']));
  await l.apply();
  const first = l.touch('hache_double');
  await l.touch('casque_2');
  assert.equal(await first, false);
  assert.deepEqual(l.game.worn.toSorted(), ['bouclier_1', 'casque_1', 'epee_1']);
  assert.deepEqual(l.hints, ['Chapel de fer : chargement impossible, tenue d’avant gardée']);
}));

test('pièce perdue dans le même jeu : seule celle-là reprend sa place d’avant', () => quiet(async () => {
  const k = setup(['epee_1', 'casque_1'], new Set(['bouclier/casque_2']));
  await k.apply();
  await k.touch('casque_2');
  assert.deepEqual([k.game.worn, k.hints], [['epee_1', 'casque_1'], ['Chapel de fer : chargement impossible, tenue d’avant gardée']]);
}));

test('planches de combat d’avance : celles de la tenue portée seulement, le reste est oublié', async () => {
  const { fetch } = globalThis, asked = [];
  globalThis.fetch = async url => { asked.push(String(url).split('/assets/')[1]); return new Response('x'); };
  try {
    prefetchCombat(['epee_1', 'casque_1']);
    await wait(5);
    asked.length = 0;
    prefetchCombat(['epee_1', 'casque_2']);
    assert.deepEqual(asked, ['hero-combat/casque_2.json', 'hero-combat/casque_2.png']);
    prefetchCombat(['epee_longue', 'casque_2']);
    assert.equal(asked.slice(2).every(f => f.startsWith(STYLES.epee2.combat)), true);
    await wait(5);
    asked.length = 0;
    await loadBlob('hero-combat-epee2/corps.png');
    assert.deepEqual(asked, []);
    for (const f of ['hero-combat/corps.png', 'hero-combat/casque_1.png']) await loadBlob(f);
    assert.deepEqual(asked, ['hero-combat/corps.png', 'hero-combat/casque_1.png']);
  } finally {
    globalThis.fetch = fetch;
  }
});
