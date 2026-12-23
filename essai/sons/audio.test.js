import { test } from 'node:test';
import assert from 'node:assert/strict';

// AudioContext factice : chaque nœud accepte tout ; on compte les contextes et les reprises.
const made = [];
const node = () => new Proxy({}, {
  get(t, k) {
    if (k in t) return t[k];
    if (k === 'connect') return (n) => n ?? node();
    if (k === 'then') return undefined;
    if (['gain', 'frequency', 'Q', 'playbackRate', 'threshold', 'ratio'].includes(k)) return (t[k] = node());
    return () => node();
  },
  set(t, k, v) { t[k] = v; return true; },
});
class FakeContext {
  constructor() { this.state = 'running'; this.sampleRate = 8000; this.currentTime = 0; this.resumed = 0; this.destination = node(); made.push(this); }
  resume() { this.resumed++; this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
  createGain() { return node(); }
  createDynamicsCompressor() { return node(); }
  createConvolver() { return node(); }
  createOscillator() { this.notes = (this.notes ?? 0) + 1; return node(); }
  createBiquadFilter() { return node(); }
  createBufferSource() { return node(); }
  decodeAudioData() { return Promise.reject(new Error('pas de décodage ici')); }
}
globalThis.window = { AudioContext: FakeContext };
const asked = [];
globalThis.fetch = (url, opts) => { asked.push({ url: String(url), ...opts }); return Promise.reject(new Error('hors ligne')); };
const intervals = [], beats = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => { intervals.push(ms); beats.push(fn); return realSetInterval(() => {}, 1e9); };

const { sfx, unlockOn } = await import('./audio.js');

test('les tambours demandés avant le premier toucher démarrent quand le son se débloque', () => {
  // Premier bars() du moteur : aucun contexte audio encore (iPhone : pas de geste de l'utilisateur).
  sfx.combatDrums(true, true);
  assert.equal(intervals.length, 0);
  sfx.init();
  assert.equal(made.length, 1);
  assert.deepEqual(intervals, [230], 'tambours rapides, appliqués à l\'initialisation tardive');
  sfx.combatDrums(false);
});

test('pointerup et click débloquent le son (un pointerdown tactile ne suffit pas sur WebKit), et le reprennent ensuite', () => {
  const listeners = {};
  const el = { addEventListener: (type, fn) => ((listeners[type] ??= []).push(fn)), removeEventListener: (type, fn) => { listeners[type] = listeners[type].filter(f => f !== fn); } };
  const off = unlockOn(el);
  assert.deepEqual(Object.keys(listeners).sort(), ['click', 'pointerup']);
  assert.equal(listeners.pointerdown, undefined);
  const ctx = made[0];
  const before = ctx.resumed;
  listeners.pointerup[0]();      // retour d'arrière-plan (iOS « interrupted ») : le toucher suivant reprend le son
  listeners.click[0]();
  assert.equal(ctx.resumed, before + 2);
  assert.equal(made.length, 1, 'un seul contexte');
  off();
  assert.equal(listeners.pointerup.length + listeners.click.length, 0);
});

test("pas de boucles d'ambiance jamais jouées dans la banque (≈ 28 Mo de PCM décodé), fichiers et index d'accord", async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('./', import.meta.url);
  const idx = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'));
  for (const loop of ['drone', 'water', 'night', 'organ']) assert.equal(idx[loop], undefined, loop);
  const listed = Object.entries(idx).flatMap(([n, k]) => Array.from({ length: k }, (_, i) => `${n}-${i}.mp3`)).sort();
  const files = readdirSync(dir).filter(f => f.endsWith('.mp3')).sort();
  assert.deepEqual(files, listed);
});

test('tambours : rien n’est programmé tant que le son est suspendu (pas de rafale au retour)', () => {
  const ctx = made[0];
  sfx.combatDrums(true);
  const beat = beats.at(-1), n = () => ctx.notes ?? 0;
  const before = n();
  sfx.suspend(true);
  for (let i = 0; i < 8; i++) beat();
  assert.equal(n(), before);
  sfx.suspend(false);
  beat();
  assert.equal(n(), before + 1);
  sfx.combatDrums(false);
});

test('index des sons perdu une fois : redemandé au toucher suivant ; sons en priorité basse, quatre à la fois au plus', async () => {
  const settle = () => new Promise(r => setTimeout(r, 5));
  await settle();
  const index = () => asked.filter(a => a.url.endsWith('index.json')).length;
  const lost = index();
  assert.ok(lost >= 1);
  const offline = globalThis.fetch;
  let open = 0, most = 0;
  globalThis.fetch = async (url, opts) => {
    asked.push({ url: String(url), ...opts });
    if (String(url).endsWith('index.json')) return { json: async () => ({ step: 5, ui: 1, coin: 3 }) };
    most = Math.max(most, ++open);
    await settle();
    open--;
    return { arrayBuffer: async () => new ArrayBuffer(8) };
  };
  sfx.init();
  sfx.init();
  for (let i = 0; i < 8; i++) await settle();
  assert.equal(index(), lost + 1, 'redemandé une fois');
  const files = asked.filter(a => a.url.endsWith('.mp3'));
  assert.equal(files.length, 9);
  assert.ok(files.every(f => f.priority === 'low') && most === 4, `${most} à la fois`);
  sfx.init();
  await settle();
  assert.equal(index(), lost + 1, 'banque chargée : plus rien');
  globalThis.fetch = offline;
});

test('chaque son de la banque est joué par une fonction de sfx, et chaque son joué est dans la banque', async () => {
  const { readFileSync } = await import('node:fs');
  const code = readFileSync(new URL('./audio.js', import.meta.url), 'utf8');
  const idx = Object.keys(JSON.parse(readFileSync(new URL('./index.json', import.meta.url), 'utf8'))).sort();
  const played = [...code.matchAll(/this\.p\(([^,]+),/g)].flatMap(m => [...m[1].matchAll(/'(\w+)'/g)].map(q => q[1]));
  assert.deepEqual([...new Set(played)].sort(), idx);
});

test('arrêt définitif : son suspendu, aucun toucher ne le reprend', () => {
  const ctx = made[0];
  sfx.halt();
  const n = ctx.resumed;
  sfx.init();
  sfx.suspend(false);
  assert.deepEqual([ctx.state, ctx.resumed], ['suspended', n]);
});
