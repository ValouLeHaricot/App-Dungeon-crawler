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
