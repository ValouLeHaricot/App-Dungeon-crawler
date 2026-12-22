import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyGesture, Gestures } from './gestes.js';

test('classification : toucher court et presque immobile', () => {
  assert.equal(classifyGesture({ dx: 0, dy: 0, dtMs: 80 }), 'tap');
  assert.equal(classifyGesture({ dx: 12, dy: 12, dtMs: 299 }), 'tap'); // 17 px
});

test('classification : glisser dans les 4 directions dominantes, dès 24 px', () => {
  assert.equal(classifyGesture({ dx: -24, dy: 0, dtMs: 100 }), 'left');
  assert.equal(classifyGesture({ dx: 45, dy: -20, dtMs: 100 }), 'right');
  assert.equal(classifyGesture({ dx: 10, dy: -60, dtMs: 100 }), 'up');
  assert.equal(classifyGesture({ dx: -10, dy: 25, dtMs: 900 }), 'down');
});

test('classification : ni toucher ni glisser', () => {
  assert.equal(classifyGesture({ dx: 18, dy: 0, dtMs: 80 }), null);
  assert.equal(classifyGesture({ dx: 23, dy: 0, dtMs: 80 }), null);
  assert.equal(classifyGesture({ dx: 0, dy: 0, dtMs: 300 }), null);
});

/** Élément minimal : les écouteurs, et l'envoi d'événements en objets simples. */
function fakeElement() {
  const listeners = new Map();
  return {
    addEventListener: (type, fn) => listeners.set(type, (listeners.get(type) ?? new Set()).add(fn)),
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    send(type, pointerId, x, y, timeStamp, target = plain) {
      for (const fn of listeners.get(type) ?? []) fn({ pointerId, clientX: x, clientY: y, timeStamp, target });
    },
  };
}
const plain = { closest: () => null };
const button = { closest: (sel) => (sel.includes('button') ? button : null) };

function setup(expected = null, accept = () => true) {
  const el = fakeElement();
  const got = [];
  const lags = [];
  const state = { expected };
  const gestures = new Gestures(el, {
    onGesture: (g, t, lag) => {
      got.push([g, t]);
      lags.push(lag);
      return accept(g);
    },
    isBlocked: (target) => !!target.closest('button'),
    expected: () => state.expected,
  });
  gestures.enable();
  return { el, got, lags, state, gestures };
}

test('un toucher attendu est rendu dès pointerdown, une seule fois', () => {
  const { el, got } = setup('tap');
  el.send('pointerdown', 1, 100, 100, 5000);
  assert.deepEqual(got, [['tap', 5]]);
  el.send('pointermove', 1, 180, 100, 5050);
  el.send('pointerup', 1, 180, 100, 5100);
  assert.equal(got.length, 1);
});

test('un glisser attendu ne donne pas de toucher parasite : un seul geste, au seuil', () => {
  const { el, got } = setup('left');
  el.send('pointerdown', 1, 100, 100, 1000);
  el.send('pointermove', 1, 77, 100, 1020); // 23 px
  assert.deepEqual(got, []);
  el.send('pointermove', 1, 76, 100, 1040); // 24 px
  assert.deepEqual(got, [['left', 1.04]]);
  el.send('pointermove', 1, 20, 100, 1060);
  el.send('pointerup', 1, 20, 100, 1080);
  assert.equal(got.length, 1);
});

test('toucher alors qu’un glisser est attendu : rendu au relâcher', () => {
  const { el, got } = setup('up');
  el.send('pointerdown', 1, 100, 100, 1000);
  assert.deepEqual(got, []);
  el.send('pointerup', 1, 103, 100, 1100);
  assert.deepEqual(got, [['tap', 1.1]]);
});

test('glisser sans pointermove intermédiaire : jugé au relâcher', () => {
  const { el, got } = setup('down');
  el.send('pointerdown', 1, 100, 100, 1000);
  el.send('pointerup', 1, 100, 150, 1070);
  assert.deepEqual(got, [['down', 1.07]]);
});

test('décalage transmis : 25 ms pour un glisser, 0 pour un toucher, instant non retouché', () => {
  const { el, got, lags, state } = setup('right');
  el.send('pointerdown', 1, 0, 0, 1000);
  el.send('pointermove', 1, 40, 0, 1040);
  el.send('pointerdown', 2, 0, 0, 2000);
  el.send('pointerup', 2, 0, 0, 2050);
  state.expected = 'tap';
  el.send('pointerdown', 3, 0, 0, 3000);
  assert.deepEqual(got, [['right', 1.04], ['tap', 2.05], ['tap', 3]]);
  assert.deepEqual(lags, [0.025, 0, 0]);
});

test('glisser refusé (trop tôt) : le même doigt peut encore glisser, sans toucher parasite', () => {
  let open = false;
  const { el, got } = setup('right', () => open);
  el.send('pointerdown', 1, 0, 0, 1000);
  el.send('pointermove', 1, 30, 0, 1030); // refusé
  open = true;
  el.send('pointermove', 1, 40, 0, 1040); // 10 px depuis le refus : rien
  assert.equal(got.length, 1);
  el.send('pointermove', 1, 54, 0, 1060);
  assert.deepEqual(got, [['right', 1.03], ['right', 1.06]]);
  open = false;
  el.send('pointerdown', 2, 0, 0, 2000);
  el.send('pointermove', 2, 30, 0, 2030);
  open = true;
  el.send('pointerup', 2, 31, 0, 2040);
  assert.equal(got.length, 3);
});

test('toucher refusé à pointerdown : pas de second toucher, le doigt reste utilisable', () => {
  const { el, got, state } = setup('tap', () => false);
  el.send('pointerdown', 1, 0, 0, 1000);
  el.send('pointermove', 1, 30, 0, 1030); // toucher attendu : le glisser ne compte pas
  el.send('pointerup', 1, 30, 0, 1050);
  assert.deepEqual(got, [['tap', 1]]);
  el.send('pointerdown', 2, 0, 0, 2000);
  state.expected = 'up';
  el.send('pointermove', 2, 0, -30, 2030);
  assert.deepEqual(got.slice(1), [['tap', 2], ['up', 2.03]]);
});

test('un toucher sur un bouton ne donne aucun geste', () => {
  for (const expected of ['tap', 'right', null]) {
    const { el, got } = setup(expected);
    el.send('pointerdown', 1, 100, 100, 1000, button);
    el.send('pointermove', 1, 200, 100, 1030, button);
    el.send('pointerup', 1, 200, 100, 1060, button);
    assert.deepEqual(got, []);
  }
});

test('l’instant transmis est celui de l’événement, pas celui du traitement', () => {
  const { el, got } = setup('tap');
  el.send('pointerdown', 1, 0, 0, 1234.5);
  assert.equal(got[0][1], 1.2345);
});

test('deux doigts : chacun donne son geste', () => {
  const { el, got, state } = setup('left');
  el.send('pointerdown', 1, 200, 100, 1000);
  el.send('pointerdown', 2, 100, 300, 1010);
  el.send('pointermove', 2, 140, 300, 1040);
  el.send('pointermove', 1, 160, 100, 1050);
  el.send('pointerup', 2, 140, 300, 1060);
  el.send('pointerup', 1, 160, 100, 1070);
  assert.deepEqual(got, [['right', 1.04], ['left', 1.05]]);
  state.expected = 'tap';
  el.send('pointerdown', 1, 0, 0, 2000);
  el.send('pointerdown', 2, 50, 0, 2010);
  assert.deepEqual(got.slice(2), [['tap', 2], ['tap', 2.01]]);
});

test('pointercancel abandonne le contact ; disable coupe, enable ne double pas', () => {
  const { el, got, gestures } = setup();
  el.send('pointerdown', 1, 100, 100, 1000);
  el.send('pointercancel', 1, 100, 100, 1010);
  el.send('pointerup', 1, 100, 100, 1020);
  el.send('pointerdown', 2, 100, 100, 1030);
  gestures.disable();
  el.send('pointerup', 2, 100, 100, 1040);
  el.send('pointerdown', 3, 100, 100, 1050);
  gestures.enable();
  el.send('pointerup', 2, 100, 100, 1060);
  el.send('pointerup', 3, 100, 100, 1070);
  assert.deepEqual(got, []);
  gestures.enable();
  el.send('pointerdown', 4, 100, 100, 2000);
  el.send('pointerup', 4, 100, 100, 2050);
  assert.deepEqual(got, [['tap', 2.05]]);
});

test('la page ne défile ni ne zoome sous un geste (touch-action: none global)', () => {
  const css = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(css, /html[^{]*\{[^}]*touch-action:\s*none/);
});
