import { test } from 'node:test';
import assert from 'node:assert/strict';
import './niveau/faux-three.js';

const { HeroLayers, checkLayers } = await import('./hero.js');

const meta = (over = {}) => ({
  cell: [98, 75], anchor: [49, 69], directions: 8,
  anims: { idle: { fps: 12, frames: 6, loop: true, rects: [] } }, ...over,
});

test('calques compatibles : aucune erreur', () => {
  checkLayers({ corps: { meta: meta() }, casque_1: { meta: meta() } });
});

test('calque incompatible : erreur qui nomme le calque et la différence', () => {
  assert.throws(() => checkLayers({ corps: { meta: meta() }, casque_1: { meta: meta({ anchor: [50, 69] }) } }),
    /calque « casque_1 ».*ancre 50,69 au lieu de 49,69/);
  assert.throws(() => checkLayers({ corps: { meta: meta() }, epee_1: { meta: meta({ cell: [90, 75] }) } }),
    /calque « epee_1 ».*cellule/);
  assert.throws(() => checkLayers({
    corps: { meta: meta() },
    epee_1: { meta: meta({ anims: { idle: { fps: 12, frames: 5, loop: true, rects: [] } } }) },
  }), /calque « epee_1 ».*animations/);
});

/** Chevalier factice : `arrive(pièce)` termine son chargement, `fail(pièce)` le fait échouer ; planches vivantes sur le GPU. */
function knight() {
  const gpu = new Set(), pending = new Map(), peak = { n: 0 };
  const texture = name => ({ name, image: { width: 10, height: 10 }, dispose() { gpu.delete(name); } });
  const renderer = { initTexture(t) { gpu.add(t.name); peak.n = Math.max(peak.n, gpu.size); } };
  const names = ['corps', 'casque_1', 'casque_2', 'casque_capuche', 'plastron_1', 'plastron_templier', 'epee_1', 'hache_double', 'hache_bucheron'];
  const hero = new HeroLayers(renderer, { meta: meta(), texture: texture('corps') },
    { names, load: name => new Promise((ok, no) => pending.set(name, { ok, no })) });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const end = how => async name => { pending.get(name)[how](how === 'ok' ? { meta: meta(), texture: texture(name) } : new Error('absente')); pending.delete(name); await flush(); };
  return { hero, gpu, peak, arrive: end('ok'), fail: end('no'), on: () => [...gpu].sort().join(' '), seen: () => Object.keys(hero.layers).filter(n => hero.layers[n].mesh.visible).sort().join(' ') };
}

test('une armure qui tarde : chaque autre pièce prête s’affiche aussitôt, rien ne s’entasse sur le GPU', async () => {
  const k = knight();
  void k.hero.setWorn(['casque_1', 'plastron_1', 'epee_1']);
  for (const n of ['casque_1', 'plastron_1', 'epee_1']) await k.arrive(n);
  void k.hero.setWorn(['casque_1', 'plastron_templier', 'epee_1']);
  let helmet = 'casque_1', weapon = 'epee_1';
  for (const n of ['hache_double', 'hache_bucheron', 'casque_2', 'casque_capuche']) {
    if (n.startsWith('casque')) helmet = n; else weapon = n;
    void k.hero.setWorn([helmet, 'plastron_templier', weapon]);
    await k.arrive(n);
    assert.equal(k.seen(), [helmet, 'corps', weapon, 'plastron_1'].sort().join(' '));   // l'ancienne armure reste
    assert.equal(k.on(), k.seen());
  }
  await k.arrive('plastron_templier');
  assert.equal(k.on(), ['corps', helmet, 'plastron_templier', weapon].sort().join(' '));
  assert.equal(k.peak.n, 4);
});

test('pièce retirée pendant qu’une autre tarde : libérée tout de suite ; arrivée inutile : jamais au GPU', async () => {
  const k = knight();
  void k.hero.setWorn(['casque_1', 'epee_1']);
  await k.arrive('casque_1'); await k.arrive('epee_1');
  void k.hero.setWorn(['epee_1', 'plastron_1']);
  assert.equal(k.on(), 'corps epee_1');
  void k.hero.setWorn(['epee_1']);
  await k.arrive('plastron_1');
  assert.equal(k.on(), 'corps epee_1');
});

test('pièce en échec : signalée par son nom, celle d’avant reste', async () => {
  const k = knight();
  void k.hero.setWorn(['casque_1']);
  await k.arrive('casque_1');
  const change = assert.rejects(k.hero.setWorn(['casque_2', 'epee_1']), e => e.piece === 'casque_2');
  await k.arrive('epee_1'); await k.fail('casque_2');
  await change;
  assert.deepEqual([k.on(), k.hero.worn], ['casque_1 corps epee_1', ['casque_1', 'epee_1']]);
});

test('pendant un combat : une pièce qui arrive reste hors du GPU, et s’affiche à la fin', async () => {
  const k = knight();
  void k.hero.setWorn(['epee_1']);
  await k.arrive('epee_1');
  void k.hero.setWorn(['epee_1', 'casque_2']);
  k.hero.park();
  await k.arrive('casque_2');
  assert.deepEqual([k.on(), k.hero.worn], ['', ['epee_1']]);
  k.hero.unpark();
  assert.equal(k.on(), 'casque_2 corps epee_1');
  assert.equal(k.seen(), k.on());
});

/** Chevalier dont chaque jeu de planches a sa cellule ; `late` : fichiers en route, `arrive(jeu/pièce)` les termine. */
function changing() {
  const gpu = new Set(), late = new Map(), mixes = [];
  const sizes = { bouclier: 100, epee2: 120, hache2: 140 };
  const sheet = (set, name) => ({ meta: meta({ cell: [sizes[set], 75] }), texture: { image: { width: 1, height: 1 }, dispose() { gpu.delete(`${set}/${name}`); }, file: `${set}/${name}` } });
  const renderer = { initTexture(t) { gpu.add(t.file); if (new Set([...gpu].map(f => f.split('/')[0])).size > 1) mixes.push([...gpu]); } };
  const set = (id, pieces) => ({ id, names: ['corps', ...pieces], load: name => new Promise((ok, no) => late.set(`${id}/${name}`, { ok: () => ok(sheet(id, name)), no })) });
  const sets = { bouclier: set('bouclier', ['casque_1', 'casque_2', 'epee_1', 'bouclier_1']), epee2: set('epee2', ['casque_1', 'casque_2', 'epee_longue']), hache2: set('hache2', ['casque_1', 'casque_2', 'hache_double']) };
  const hero = new HeroLayers(renderer, sheet('bouclier', 'corps'), sets.bouclier);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const end = how => async (...files) => { for (const f of files) { late.get(f)[how](new Error('absente')); late.delete(f); await flush(); } };
  return { hero, sets, late, mixes, arrive: end('ok'), fail: end('no'), flush, on: () => [...gpu].sort().join(' ') };
}

const SHIELD = 'bouclier/bouclier_1 bouclier/casque_1 bouclier/corps bouclier/epee_1';
async function shielded() {
  const k = changing();
  void k.hero.setWorn(['casque_1', 'epee_1', 'bouclier_1'], k.sets.bouclier);
  await k.arrive('bouclier/casque_1', 'bouclier/epee_1', 'bouclier/bouclier_1');
  assert.equal(k.on(), SHIELD);
  return k;
}

test('changer de style : l’ancien jeu reste entier jusqu’à ce que le nouveau soit là, puis tout change d’un coup', async () => {
  const k = await shielded();
  k.hero.play('idle', 3);
  const done = k.hero.setWorn(['casque_1', 'epee_longue'], k.sets.epee2);
  for (const f of ['epee2/epee_longue', 'epee2/corps']) { await k.arrive(f); assert.deepEqual([k.on(), k.hero.cell.w], [SHIELD, 100]); }
  await k.arrive('epee2/casque_1');
  assert.equal(await done, true);
  assert.deepEqual([k.on(), k.hero.cell.w, k.hero.state.dir, k.mixes], ['epee2/casque_1 epee2/corps epee2/epee_longue', 120, 3, []]);
  assert.ok(Object.values(k.hero.layers).every(l => l.mesh.visible));
  assert.deepEqual(k.hero.worn, ['casque_1', 'epee_longue']);
  // Retour au bouclier, puis à une autre pièce du même jeu.
  void k.hero.setWorn(['casque_1', 'epee_1', 'bouclier_1'], k.sets.bouclier);
  await k.arrive('bouclier/corps', 'bouclier/casque_1', 'bouclier/epee_1', 'bouclier/bouclier_1');
  assert.deepEqual([k.on(), k.mixes], [SHIELD, []]);
});

test('changer d’avis en route : la dernière demande seule compte ; un fichier de l’autre jeu ne s’y mêle jamais', async () => {
  const k = await shielded();
  const a = k.hero.setWorn(['epee_longue'], k.sets.epee2);
  await k.arrive('epee2/corps');
  const b = k.hero.setWorn(['hache_double'], k.sets.hache2);
  await k.arrive('epee2/epee_longue');
  assert.deepEqual([await a, k.on()], [false, SHIELD]);
  void k.hero.setWorn(['casque_2', 'epee_1', 'bouclier_1'], k.sets.bouclier);           // revenu au bouclier, un casque en route
  await k.arrive('hache2/corps', 'hache2/hache_double');
  assert.deepEqual([await b, k.on()], [false, SHIELD]);
  const c = k.hero.setWorn(['casque_2', 'hache_double'], k.sets.hache2);
  await k.arrive('hache2/corps', 'hache2/hache_double', 'hache2/casque_2');
  assert.equal(await c, true);
  await k.arrive('bouclier/casque_2');                                                   // trop tard : son jeu n'est plus là
  assert.deepEqual([k.on(), k.mixes], ['hache2/casque_2 hache2/corps hache2/hache_double', []]);
});

test('jeu incomplet : la tenue d’avant reste entière, et l’échec le dit ; l’essai suivant ne redemande que ce qui manque', async () => {
  const k = await shielded();
  const lost = assert.rejects(k.hero.setWorn(['casque_1', 'epee_longue'], k.sets.epee2), e => e.set === true);
  await k.arrive('epee2/corps', 'epee2/casque_1');
  await k.fail('epee2/epee_longue');
  await lost;
  assert.deepEqual([k.on(), k.hero.worn.length], [SHIELD, 3]);
  const again = k.hero.setWorn(['casque_1', 'epee_longue'], k.sets.epee2);
  assert.deepEqual([...k.late.keys()], ['epee2/epee_longue']);
  await k.arrive('epee2/epee_longue');
  assert.deepEqual([await again, k.on()], [true, 'epee2/casque_1 epee2/corps epee2/epee_longue']);
});

test('changement de style arrivé pendant un combat : hors du GPU, montré à la fin ; tout se libère', async () => {
  const k = await shielded();
  void k.hero.setWorn(['hache_double'], k.sets.hache2);
  k.hero.park();
  await k.arrive('hache2/corps', 'hache2/hache_double');
  assert.equal(k.on(), '');
  k.hero.unpark();
  assert.deepEqual([k.on(), k.mixes], ['hache2/corps hache2/hache_double', []]);
  void k.hero.setWorn(['epee_1'], k.sets.bouclier);
  k.hero.dispose();
  await k.arrive('bouclier/corps', 'bouclier/epee_1');
  assert.equal(k.on(), '');
});
