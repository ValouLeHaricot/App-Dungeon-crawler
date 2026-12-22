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
  constructor() { this.sampleRate = 8000; this.currentTime = 0; this.resumed = 0; this.destination = node(); made.push(this); }
  resume() { this.resumed++; return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
  createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
  createGain() { return node(); }
  createDynamicsCompressor() { return node(); }
  createConvolver() { return node(); }
  createOscillator() { return node(); }
  createBiquadFilter() { return node(); }
  createBufferSource() { return node(); }
  decodeAudioData() { return Promise.reject(new Error('pas de décodage ici')); }
}
globalThis.window = { AudioContext: FakeContext };
globalThis.fetch = () => Promise.reject(new Error('hors ligne'));
const intervals = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => { intervals.push(ms); return realSetInterval(() => {}, 1e9); };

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
