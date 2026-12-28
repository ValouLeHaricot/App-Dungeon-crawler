import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './faux-three.js';
import { newGame, enterFloor, snapshot, GUARD, LAST_FLOOR } from './partie.js';
import { Bag } from './sac.js';
import { hudView } from './hud.js';
import { PIECES } from './butin.js';
import { makeRng } from '../regles/util.js';
import { directionIndex, gridDirection } from '../iso.js';
const { Adventure } = await import('./aventure.js');
const { MAX_TORCHES, FLOOR_DECOR_NAMES } = await import('./rendu-etage.js');
const { Scene, Vector4 } = await import('three');
const { makeLightUniforms } = await import('../rendu.js');

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const index = JSON.parse(readFileSync(new URL('../../assets/decor/index.json', import.meta.url), 'utf8'));
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

/** Élément factice : ce que le sac utilise du DOM. */
function element(name) {
  const on = {}, classes = new Set(), el = {
    name, hidden: false, innerHTML: '', attrs: {}, classes,
    classList: { add: c => classes.add(c), remove: c => classes.delete(c) },
    setAttribute: (k, v) => { el.attrs[k] = v; },
    addEventListener: (type, f) => { on[type] = f; },
    fire: (type, target = el) => on[type]({ target }),
    contains: t => t === el || t?.parent === el,
  };
  return el;
}

/** Une vraie partie (règles, collisions, rencontres) dans une page factice. */
function setup({ seed = 1 } = {}) {
  const game = newGame(seed), log = [], saves = [], likely = { count: 0 };
  const decor = Object.fromEntries(FLOOR_DECOR_NAMES.map(n => [n, { meta: index[n], texture: { image: { width: index[n].width, height: index[n].height } } }]));
  const player = { ...game.floor.start, dir: 0, action: 'idle' };
  const adventure = new Adventure({
    game, player, decor, scene: new Scene(), renderer: {}, lightUniforms: makeLightUniforms(), radius: 0.2, rng: makeRng(seed), sheets: {}, noMonsters: false,
    page: {
      transition: { play: async k => { log.push(k); } }, screens: {}, arrive() {}, openBattle: () => new Promise(() => {}),
      freeze: on => { if (on) bag.toggle(false); }, wornChanged: async () => log.push('tenue'), onScreen: () => true, otherBytes: () => 0,
      fightLikely: () => { likely.count++; }, notice() {}, hideNotice() {}, hint() {}, save: s => { saves.push(s); }, camp: async () => { log.push('camp'); }, gained: l => { log.push(l); if (l.piece && !l.worn) bag.mark(); }, found() {},
    },
  });
  adventure.requestSheets = () => {};
  adventure.creatures.awake = () => true;
  const button = element('icône'), panel = element('panneau');
  const bag = new Bag({ button, panel, game, setOpen: on => adventure.setBag(on), wear: worn => { game.worn = worn; } });
  adventure.level.update(player, { dt: Infinity, screen: { x: -1e4, y: -1e4, w: 2e4, h: 2e4 }, actors: [], flicker: Array(MAX_TORCHES).fill(1),
    glows: Array.from({ length: 6 }, () => new Vector4()), toScreen: (x, y) => ({ x, y }) });
  /** Le monstre 0 à une case du chevalier, prêt à engager. */
  const threaten = () => {
    game.monsters[0].ai = { ...game.monsters[0].ai, gx: player.gx + 1, gy: player.gy, mode: 'chase', calm: 0, contact: false };
  };
  return { game, player, adventure, bag, button, panel, log, saves, likely, threaten };
}

test('sac ouvert : tout est figé, le monstre au contact n’engage pas ; fermé : la partie reprend', async () => {
  const { game, adventure, button, bag, log, threaten } = setup();
  threaten();
  button.fire('pointerdown');
  button.fire('click');                      // le même toucher
  assert.deepEqual([bag.open, adventure.paused, button.attrs['aria-expanded']], [true, true, 'true']);
  const before = structuredClone(game.monsters.map(m => m.ai));
  for (let i = 0; i < 60; i++) adventure.step(0.05);
  assert.deepEqual([game.monsters.map(m => m.ai), log], [before, []]);
  button.fire('pointerdown');
  button.fire('click');
  assert.deepEqual([bag.open, adventure.paused], [false, false]);
  for (let i = 0; i < 60 && !adventure.busy; i++) adventure.step(0.05);
  assert.equal(log[0], 'enter');
  await settle();
});

test('un toucher sur le panneau ou l’icône est pour le sac ; dehors, il ferme seulement', () => {
  const { bag, button, panel, adventure } = setup(), outside = {};
  assert.equal(bag.takes(outside), false);
  assert.equal(bag.takes(button), true);
  bag.toggle(true);
  assert.equal(bag.takes({ parent: panel }), true);
  assert.equal(bag.open, true);
  assert.equal(bag.takes(outside), true);
  assert.deepEqual([bag.open, adventure.paused, panel.hidden], [false, false, true]);
  assert.equal(bag.takes(outside), false);
});

test('pendant une rencontre ou un changement d’étage : le sac ne s’ouvre pas ; ouvert, il se ferme', async () => {
  const { bag, button, adventure, threaten } = setup();
  threaten();
  for (let i = 0; i < 60 && !adventure.busy; i++) adventure.step(0.05);     // contact : l'image même
  button.fire('pointerdown');
  assert.deepEqual([bag.open, adventure.busy, adventure.paused], [false, true, true]);
  button.fire('click');
  await settle();
  const other = setup();
  other.bag.toggle(true);
  other.adventure.pause();
  assert.deepEqual([other.bag.open, other.adventure.bagOpen, other.adventure.paused], [false, false, true]);
});

test('marcher contre un coffre l’ouvre une fois ; passer à côté ou lui tourner le dos, non', () => {
  const { game, player, adventure, log } = setup(), chest = game.floor.chests[0];
  game.monsters.forEach(m => { m.alive = false; });
  const from = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, y]) => ({ x, y })).find(d => !adventure.blocked(chest.gx + d.x, chest.gy + d.y));
  const at = (d, dir, action = 'walk') => Object.assign(player, { gx: chest.gx + from.x * d, gy: chest.gy + from.y * d, dir, action });
  const towards = directionIndex(-from.x, -from.y), contact = 0.263 + 0.2 + 0.02;
  assert.ok(gridDirection(towards));
  at(1, towards); adventure.step(0.016);
  at(contact, (towards + 4) % 8); adventure.step(0.016);
  at(contact, towards, 'idle'); adventure.step(0.016);
  assert.deepEqual([!!chest.open, log.length], [false, 0]);
  at(contact, towards); adventure.step(0.016); adventure.step(0.016);
  const loot = log.filter(l => l.piece || l.gold);
  assert.equal(chest.open, true);
  assert.equal(loot.length, 1);
  assert.ok(loot[0].piece ? game.owned.has(loot[0].piece) : game.gold === loot[0].gold);
  assert.ok(adventure.blocked(chest.gx, chest.gy));
});

test('combat : la partie donne aux ennemis son cycle, au chevalier ses pièces à leur niveau', async () => {
  const { game, adventure } = setup(), calls = [];
  Object.assign(game, { cycle: 2, levels: { epee_1: 4 } });
  adventure.page.openBattle = opts => { calls.push(opts); return new Promise(() => {}); };
  void adventure.encounter(0);
  await settle();
  assert.equal(calls[0].cycle, 2);
  assert.ok(Math.abs(calls[0].hero.stats.atk - 1.24) < 1e-9);
});

test('Review Focus 2 — mort, ou roi vaincu : la fin est enregistrée avant son écran ; ensuite le camp, où la partie suivante attend', async () => {
  for (const [index, won, floorIndex, cycle] of [[0, false, 1, 0], [GUARD, true, LAST_FLOOR, 1]]) {
    const { game, adventure, saves, log } = setup(), seen = [], seed = game.seed;
    const look = async () => { const s = saves.at(-1); seen.push([s.run, s.cycle]); };
    enterFloor(game, floorIndex);
    adventure.build();
    adventure.loadSheets = async () => {};
    Object.assign(adventure.page, {
      screens: { victory: look, complete: look, death: look },
      openBattle: async ({ exit }) => { const r = { won, hp: won ? 50 : 0, xp: 0, gold: 0 }; await exit(r); return r; },
    });
    await adventure.encounter(index);
    assert.deepEqual(seen, Array(won ? 2 : 1).fill([null, cycle]));
    assert.deepEqual([game.floorIndex, game.cycle, game.run.level, game.seed !== seed, adventure.busy], [0, cycle, 1, true, false]);
    assert.deepEqual([game.waiting, snapshot(game).run, saves.length, log.filter(l => l === 'camp').length], [true, null, 1, 1]);
  }
});

test('retour au camp : plus de message ni de nouvel essai pour une planche de l’étage quitté', async () => {
  const { game, adventure } = setup(), said = [];
  Object.assign(adventure.page, { notice: t => said.push(t), hideNotice: t => said.push(`fin ${t}`) });
  adventure.creatures.pool.failed.set('ghoul', new Error('perdue'));
  adventure.sheetFailed(new Error('perdue'));
  game.ended = true;
  await adventure.restart();
  const { pool } = adventure.creatures;
  assert.deepEqual([adventure.retryTimer, adventure.sheetNotice, pool.failed.size, said.length, said[1]], [0, null, 0, 2, `fin ${said[0]}`]);
});

test('chaque victoire, chaque coffre et chaque arrivée sur un étage sont enregistrés, butin ou non', async () => {
  const { game, player, adventure, saves } = setup();
  adventure.loadSheets = async () => {};
  adventure.page.screens = { victory: async () => { adventure.page.closed = saves.length; } };
  adventure.page.openBattle = async ({ exit }) => { const r = { won: true, hp: 60, xp: 0, gold: 7 }; await exit(r); return r; };
  adventure.rng.chance = () => false;                         // le monstre ne laisse rien
  await adventure.encounter(0);
  assert.deepEqual([saves.length, adventure.page.closed, saves[0].gold, saves[0].run.hp], [1, 1, 7, 100]);       // la vie : celle de l'arrivée
  const chest = game.floor.chests[0], from = [[1, 0], [0, 1], [-1, 0], [0, -1]].find(([x, y]) => !adventure.blocked(chest.gx + x, chest.gy + y));
  Object.assign(player, { gx: chest.gx + from[0] * 0.48, gy: chest.gy + from[1] * 0.48, dir: directionIndex(-from[0], -from[1]), action: 'walk' });
  adventure.checkChests();
  assert.deepEqual([saves.length, saves[1].run.taken, saves[1].gold], [2, [0], game.gold]);
  await adventure.descend();
  assert.deepEqual([saves.length, saves[2].run.floorIndex, saves[2].run.taken, saves[2].run.hp], [3, 1, [], 60]);
});

test('point sur l’icône : pièce rangée au sac, jusqu’à l’ouverture', () => {
  const { bag, button } = setup();
  bag.mark();
  assert.ok(button.classes.has('neuf'));
  bag.toggle(true);
  assert.ok(!button.classes.has('neuf'));
});

test('toucher une pièce du panneau la porte, la retoucher l’enlève ; le panneau suit', () => {
  const { bag, panel, game } = setup();
  game.owned = new Set(PIECES);
  bag.toggle(true);
  const tap = piece => panel.fire('click', { closest: () => ({ dataset: { piece } }) });
  tap('casque_2');
  assert.deepEqual(game.worn, ['epee_1', 'casque_2']);
  assert.match(panel.innerHTML, /data-piece="casque_2" aria-pressed="true"/);
  tap('casque_2');
  tap('epee_1');
  assert.deepEqual(game.worn, ['epee_1']);
});

test('combat pas ouvert : son message reste, même si une planche tarde ; il s’efface, et l’autre message le suit', () => {
  const { adventure } = setup(), shown = [];
  adventure.page.notice = t => shown.push(t);
  adventure.battleNotice = 'Le combat n’a pas pu s’ouvrir';
  adventure.tellSheets('Un monstre tarde à charger…');
  assert.deepEqual(shown, []);
  adventure.dropBattleNotice();
  assert.deepEqual([shown, adventure.battleNotice], [['Un monstre tarde à charger…'], null]);
});

test('haut d’écran : vie bornée par la tenue, vie basse, expérience, or, étage', () => {
  const { game } = setup();
  Object.assign(game, { gold: 42, floorIndex: 2 });
  Object.assign(game.run, { hp: 130, xp: 5 });
  assert.deepEqual(hudView(game), { hp: 100, max: 100, low: false, level: 1, xp: 0.5, gold: 42, floor: 3 });
  game.run.hp = 25;
  assert.equal(hudView(game).low, true);
});

test('page : plus de boutons d’équipement, de bouton ATTAQUE ni de texte d’aide', () => {
  assert.doesNotMatch(page, /id="(aide|equipement|armes|attaque)"|glissez pour marcher<|>Attaque</i);
  assert.match(page, /id="sac"/);
});

test('combat probable : annoncé quand une poursuite commence (une fois), puis à la rencontre', async () => {
  const { game, player, adventure, likely } = setup();
  game.monsters[0].ai = { ...game.monsters[0].ai, gx: player.gx + 1, gy: player.gy, mode: 'patrol', way: null, calm: 0, contact: false };
  adventure.step(0.01);
  adventure.step(0.01);
  assert.deepEqual([game.monsters[0].ai.mode, likely.count], ['chase', 1]);
  for (let i = 0; i < 100 && !adventure.busy; i++) adventure.step(0.05);
  assert.deepEqual([adventure.busy, likely.count], [true, 2]);
  await settle();
});
