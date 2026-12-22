import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineOfSight, sees, stepMonster, newMonster, spawnFarFrom, AtlasSlot, roomMonsterOf, SIGHT, CONTACT } from './monstre.js';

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

test('la créature de la salle est la première du combat', () => {
  assert.equal(roomMonsterOf({ foes: [{ id: 'ghoul' }, { id: 'skeleton' }] }), 'ghoul');
  assert.equal(roomMonsterOf({ foes: [{ id: 'king', boss: true }] }), 'king');
  assert.equal(roomMonsterOf(null), null);
});

// Ruling C13 : en exploration, une seule planche de monstre chargée à la fois (geôlier et roi ≈ 45 Mo).
function fakeLoader() {
  const resident = new Set();
  let peak = 0;
  const pending = [];
  return {
    resident, get peak() { return peak; }, pending,
    load: id => new Promise(res => pending.push(() => { resident.add(id); peak = Math.max(peak, resident.size); res({ id }); })),
    dispose: a => resident.delete(a.id),
  };
}

test('C13 : la planche précédente est libérée avant d’en charger une autre', async () => {
  const f = fakeLoader();
  const slot = new AtlasSlot(f.load, f.dispose);
  const a = slot.load('jailer');
  f.pending.shift()();
  assert.equal((await a).id, 'jailer');
  const b = slot.load('king');
  assert.deepEqual([...f.resident], []);   // geôlier libéré dès la demande du roi
  f.pending.shift()();
  await b;
  assert.deepEqual([...f.resident], ['king']);
  assert.equal(f.peak, 1);
});

test('C13 : deux demandes qui se croisent ; celle arrivée trop tard est libérée, jamais deux à la fois', async () => {
  const f = fakeLoader();
  const slot = new AtlasSlot(f.load, f.dispose);
  const a = slot.load('jailer');
  const b = slot.load('king');
  f.pending.shift()();   // le geôlier arrive après la demande du roi
  assert.equal(await a, null);
  assert.deepEqual([...f.resident], []);
  f.pending.shift()();
  assert.equal((await b).id, 'king');
  assert.equal(slot.current.id, 'king');
  assert.equal(f.peak, 1);
  slot.unload();
  assert.deepEqual([...f.resident], []);
  assert.equal(slot.current, null);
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
