import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineOfSight, sees, stepMonster, newMonster, spawnFarFrom, wayBack, AtlasPool, SIGHT, CONTACT } from './monstre.js';

// Salle 6 × 6, pilier en (4, 3) (empreinte), tout ce qui sort de la salle bloqué.
const blocked = (gx, gy) => gx < 0 || gy < 0 || gx >= 6 || gy >= 6 || (gx === 4 && gy === 3 ? 0.3 : false);
const PATROL = [{ gx: 5, gy: 3.5 }, { gx: 5, gy: 5 }];

test('ligne de vue : coupée par un objet ou un mur, libre sinon', () => {
  assert.ok(lineOfSight({ gx: 2, gy: 2 }, { gx: 5, gy: 2 }, blocked));
  assert.ok(!lineOfSight({ gx: 2, gy: 2.6 }, { gx: 5, gy: 3.4 }, blocked));   // derrière le pilier
});

test('il voit le chevalier à 3 cases au plus, sans obstacle entre eux', () => {
  assert.equal(SIGHT, 3);
  assert.ok(sees({ gx: 5, gy: 5 }, { gx: 2, gy: 5 }, blocked));
  assert.ok(!sees({ gx: 5, gy: 5 }, { gx: 1.9, gy: 5 }, blocked));
  assert.ok(!sees({ gx: 5, gy: 3.4 }, { gx: 2.2, gy: 2.6 }, blocked));
});

test('patrouille entre deux points, aller et retour, sans voir le chevalier au départ', () => {
  let m = newMonster(PATROL);
  const hero = { gx: 2, gy: 2 };
  const ys = [];
  for (let i = 0; i < 400; i++) {
    m = stepMonster(m, hero, 0.05, blocked);
    ys.push(m.gy);
    assert.equal(m.mode, 'patrol');
    assert.ok(!m.contact);
  }
  assert.ok(Math.min(...ys) < 3.6 && Math.max(...ys) > 4.9, `${Math.min(...ys)}..${Math.max(...ys)}`);
  assert.ok(Math.abs(m.gx - 5) < 1e-9);
});

test('il marche dans sa direction de sprite (8 directions) et se tient immobile une fois au contact', () => {
  let m = { ...newMonster(PATROL), gx: 5, gy: 4.2, wp: 1 };
  m = stepMonster(m, { gx: 0, gy: 0 }, 0.05, blocked);
  assert.equal(m.anim, 'walk');
  assert.equal(m.dir, 1);   // +gy : vers le bas à gauche de l'écran
});

test('vitesses : ronde 0,5 case par seconde, poursuite 1,2 (moins que le chevalier, 1,5)', () => {
  const run = (m, hero) => { const a = m; for (let i = 0; i < 20; i++) m = stepMonster(m, hero, 0.05, () => false); return Math.hypot(m.gx - a.gx, m.gy - a.gy); };
  const m = { ...newMonster([{ gx: 0, gy: 0 }, { gx: 9, gy: 0 }]) };
  assert.ok(Math.abs(run(m, { gx: 0, gy: 9 }) - 0.5) < 1e-6);
  assert.ok(Math.abs(run(m, { gx: 2.9, gy: 0 }) - 1.2) < 1e-6);
});

test('s’il le voit, il vient vers lui ; au contact, la rencontre est signalée', () => {
  let m = { ...newMonster(PATROL), gx: 5, gy: 5 };
  const hero = { gx: 2.5, gy: 5 };
  let steps = 0;
  while (!m.contact && steps++ < 200) m = stepMonster(m, hero, 0.05, blocked);
  assert.equal(m.mode, 'chase');
  assert.ok(m.contact);
  assert.ok(Math.hypot(m.gx - hero.gx, m.gy - hero.gy) <= CONTACT + 1e-9);
  assert.equal(m.anim, 'idle');
});

test('chevalier hors de vue pendant la poursuite : retour à la patrouille', () => {
  let m = { ...newMonster(PATROL), gx: 5, gy: 5 };
  m = stepMonster(m, { gx: 2.5, gy: 5 }, 0.05, blocked);
  assert.equal(m.mode, 'chase');
  m = stepMonster(m, { gx: 0, gy: 0 }, 0.05, blocked);
  assert.equal(m.mode, 'patrol');
});

// Deux salles 3 × 3 reliées par un couloir en L : x 0–2, y 0–2 ; x 5–7, y 4–6 ; couloir (3,1) (4,1) … (6,1) (6,2) (6,3).
const L = new Set(['3,1', '4,1', '5,1', '6,1', '6,2', '6,3']);
const walls = (gx, gy) => !(L.has(`${gx},${gy}`) || (gx >= 0 && gx <= 2 && gy >= 0 && gy <= 2) || (gx >= 5 && gx <= 7 && gy >= 4 && gy <= 6));

test('poursuite finie loin de sa ronde : il y retourne en contournant les murs', () => {
  const home = [{ gx: 6, gy: 6 }, { gx: 5, gy: 5 }];
  let m = { ...newMonster(home), gx: 1, gy: 1.3, mode: 'chase' };
  const hero = { gx: -9, gy: -9 };
  let t = 0;
  for (; t < 60 && Math.hypot(m.gx - 5, m.gy - 5) > 0.1; t += 0.05) m = stepMonster(m, hero, 0.05, walls);
  assert.ok(t < 30, `pas revenu après ${t.toFixed(0)} s : ${m.gx}, ${m.gy}`);
  for (let i = 0; i < 100; i++) m = stepMonster(m, hero, 0.05, walls);
  assert.equal(m.way, null);
  assert.deepEqual(wayBack({ gx: 0, gy: 0 }, { gx: 2, gy: 1 }, walls), [{ gx: 2, gy: 1 }]);   // tout droit
});

test('N20, N21 : hors de l’écran ou dans le noir, il ne commence pas de poursuite ; commencée, elle continue', () => {
  const hero = { gx: 5, gy: 3.8 }, near = { ...newMonster(PATROL), gx: 5, gy: 5 };
  assert.equal(stepMonster(near, hero, 0.05, blocked, false).mode, 'patrol');
  const m = stepMonster(near, hero, 0.05, blocked, true);
  assert.equal(m.mode, 'chase');
  assert.equal(stepMonster(m, hero, 0.05, blocked, false).mode, 'chase');
  assert.equal(stepMonster({ ...m, calm: 1 }, hero, 0.05, blocked, false).mode, 'patrol');
});

test('gardien (ronde d’un seul point) : immobile, il poursuit, puis revient à sa place', () => {
  let m = newMonster([{ gx: 6, gy: 5 }]);
  m = stepMonster(m, { gx: 0, gy: 0 }, 0.5, walls);
  assert.deepEqual([m.gx, m.gy, m.anim], [6, 5, 'idle']);
  for (let t = 0; t < 1; t += 0.05) m = stepMonster(m, { gx: 6, gy: 2.2 }, 0.05, walls);
  assert.ok(m.mode === 'chase' && m.gy < 4.5);
  for (let t = 0; t < 5; t += 0.05) m = stepMonster(m, { gx: 0, gy: 0 }, 0.05, walls);
  assert.ok(Math.hypot(m.gx - 6, m.gy - 5) < 0.06, `${m.gx}, ${m.gy}`);
  assert.equal(m.anim, 'idle');
});

/** Chargements à la main : `arrive(id)` fait arriver les données ; `gpu` : planches envoyées et pas libérées. */
function fakePool() {
  const gpu = [], waiting = new Map(), fails = [], thrown = [];
  let turns = 0;
  const pool = new AtlasPool({
    load: id => new Promise((res, rej) => waiting.set(id, { res, rej })),
    attach: id => { gpu.push(id); return { id }; },
    dispose: a => gpu.splice(gpu.indexOf(a.id), 1),
    turn: async () => { turns++; },
    onFail: id => fails.push(id),
    discard: d => thrown.push(d.id),
  });
  const tick = () => new Promise(r => setTimeout(r));
  return { pool, gpu, waiting, fails, thrown, get turns() { return turns; },
    arrive: async id => { waiting.get(id).res({ id }); waiting.delete(id); await tick(); },
    fail: async id => { waiting.get(id).rej(new Error('404')); waiting.delete(id); await tick(); } };
}

test('AtlasPool : charge ce qui manque, libère tout de suite ce qui n’est plus demandé, un envoi au GPU par image', async () => {
  const f = fakePool();
  f.pool.request(['ghoul', 'skeleton']);
  f.pool.request(['ghoul', 'skeleton']);                      // redemandé à chaque image : un seul chargement
  assert.deepEqual([[...f.waiting.keys()], f.gpu], [['ghoul', 'skeleton'], []]);
  await f.arrive('ghoul'); await f.arrive('skeleton');
  assert.deepEqual([f.gpu, f.pool.loaded, f.turns], [['ghoul', 'skeleton'], ['ghoul', 'skeleton'], 2]);
  f.pool.request(['skeleton', 'king']);
  assert.deepEqual(f.gpu, ['skeleton']);                      // la goule part avant que le roi arrive
  await f.arrive('king');
  await f.pool.settled();
  assert.deepEqual(f.gpu, ['skeleton', 'king']);
  f.pool.clear();
  assert.deepEqual([f.gpu, f.pool.get('king')], [[], null]);
});

test('AtlasPool : une planche arrivée trop tard n’est jamais envoyée au GPU', async () => {
  const f = fakePool();
  f.pool.request(['jailer']);
  f.pool.clear();
  await f.arrive('jailer');
  assert.deepEqual([f.gpu, f.pool.loaded, f.thrown], [[], [], ['jailer']]);
  f.pool.request(['jailer']);                                 // redemandée : rechargée
  await f.arrive('jailer');
  assert.deepEqual(f.gpu, ['jailer']);
});

test('AtlasPool : image envoyée par morceaux, un par image de jeu ; plus demandée en route, elle est libérée aussitôt', async () => {
  const gpu = [], arrived = [], turns = [];
  let sent = 0;
  const pool = new AtlasPool({
    load: () => Promise.resolve({}),
    attach: id => { gpu.push(id); return { id, * steps() { for (let i = 0; i < 3; i++) { sent++; yield; } } }; },
    dispose: a => gpu.splice(gpu.indexOf(a.id), 1),
    turn: () => new Promise(r => turns.push(r)),
    onArrive: id => arrived.push(id),
  });
  const frame = async () => { const before = sent; turns.splice(0).forEach(r => r()); await new Promise(r => setTimeout(r)); assert.ok(sent - before <= 1); };
  const start = () => new Promise(r => setTimeout(r));
  pool.request(['king']);
  await start(); await frame(); await frame();
  assert.deepEqual([gpu, sent, pool.loaded], [['king'], 2, []]);          // pas prête : pas utilisable
  pool.clear();
  assert.deepEqual(gpu, []);                                              // place rendue tout de suite
  // Redemandée avant la fin de l'arrêt : `settled` attend qu'elle soit vraiment là.
  pool.request(['king']);
  let done = false;
  const all = pool.settled().then(() => { done = true; });
  for (let i = 0; i < 8 && !done; i++) await frame();
  await all;
  assert.deepEqual([gpu, pool.loaded, arrived, sent], [['king'], ['king'], ['king'], 5]);
});

test('AtlasPool : `settled` n’attend que les planches encore demandées ; un échec devenu inutile n’est pas signalé', async () => {
  const f = fakePool();
  f.pool.request(['ghoul', 'king']);
  let done = false;
  void f.pool.settled().then(() => { done = true; });
  await f.arrive('ghoul');
  assert.equal(done, false);
  f.pool.request(['ghoul']);                                  // le roi ne répondra jamais
  await new Promise(r => setTimeout(r));
  assert.equal(done, true);
  await f.fail('king');
  assert.deepEqual([f.fails, f.pool.failed.size], [[], 0]);
  f.pool.request(['king']);                                   // il se recharge normalement
  assert.ok(f.waiting.has('king'));
});

test('AtlasPool : un échec est signalé une fois, n’arrête pas les autres, et se retente sur demande', async () => {
  const f = fakePool();
  f.pool.request(['ghoul', 'skeleton']);
  await f.fail('ghoul');
  f.pool.request(['ghoul', 'skeleton']);
  assert.deepEqual([f.fails, f.waiting.has('ghoul')], [['ghoul'], false]);
  await f.arrive('skeleton');
  await f.pool.settled();
  assert.deepEqual(f.gpu, ['skeleton']);
  f.pool.retry();
  f.pool.request(['ghoul', 'skeleton']);
  await f.arrive('ghoul');
  assert.deepEqual([f.gpu, f.pool.failed.size], [['skeleton', 'ghoul'], 0]);
});

test('monstre qui vient d’apparaître : calme quelques secondes (il patrouille sans voir), puis il voit', () => {
  let m = { ...newMonster(PATROL), gx: 5, gy: 5, calm: 1 };
  const hero = { gx: 3, gy: 5 };
  m = stepMonster(m, hero, 0.5, blocked);
  assert.equal(m.mode, 'patrol');
  assert.equal(m.calm, 0.5);
  m = stepMonster(m, hero, 0.5, blocked);
  m = stepMonster(m, hero, 0.05, blocked);
  assert.equal(m.mode, 'chase');
});

test('spawnFarFrom : le monstre suivant apparaît au point de patrouille le plus loin du chevalier', () => {
  const m = spawnFarFrom(PATROL, { gx: 5, gy: 5.2 }, 2);
  assert.deepEqual([m.gx, m.gy, m.wp, m.calm], [5, 3.5, 1, 2]);
  const n = spawnFarFrom(PATROL, { gx: 5, gy: 3 }, 2);
  assert.deepEqual([n.gx, n.gy, n.wp], [5, 5, 0]);
});

test('pendant son calme, le monstre qui patrouille ne s’approche jamais à moins de CONTACT du chevalier', () => {
  const hero = { gx: 5, gy: 4.2 };   // debout sur la ligne de patrouille
  let m = spawnFarFrom(PATROL, hero, 2.5);
  let closest = Infinity;
  for (let t = 0; t < 2.45; t += 0.05) {
    m = stepMonster(m, hero, 0.05, blocked);
    assert.equal(m.contact, false);
    closest = Math.min(closest, Math.hypot(m.gx - hero.gx, m.gy - hero.gy));
  }
  assert.ok(closest >= CONTACT, `${closest}`);
});

test('chevalier remis au départ après une victoire : hors de vue du monstre suivant', () => {
  const start = { gx: 2, gy: 2 };
  const m = spawnFarFrom(PATROL, start, 2.5);
  assert.ok(Math.hypot(m.gx - start.gx, m.gy - start.gy) > SIGHT);
  assert.ok(!sees(m, start, blocked));
});
