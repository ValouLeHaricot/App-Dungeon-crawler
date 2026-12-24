import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Combat } from './moteur.js';
import { heroStats, heroHitDamage, enemyScaled, goldFor, windowFor } from '../regles/regles.js';
import { xpFor } from '../regles/niveaux.js';
import { GESTURES } from '../regles/data.js';
import { makeRng } from '../regles/util.js';
import { profileFor } from '../regles/equipement.js';

// Animations disponibles (spec 6.7) : la scène factice répond à `has` comme la vraie.
const CLIPS = {
  hero: 'idle walk run attack slashr upper thrust finish dodge parry block hit death',
  ghoul: 'idle walk run attack leap reap scream hit death knock',
  skeleton: 'attack death hit idle run spin thrust walk',
  jailer: 'attack charge death hit idle run scream slam walk',
  king: 'attack cast combo death hit idle run scream sweep walk',
};

/** Scène factice : enregistre chaque appel `[méthode, ...arguments]`. */
function fakeScene(foes) {
  const calls = [];
  const rec = (name) => (...args) => void calls.push([name, ...args]);
  const scene = { calls };
  for (const m of ['play', 'moveTo', 'hop', 'shot', 'slow', 'shake', 'flash', 'fx', 'ui', 'sfx']) scene[m] = rec(m);
  scene.has = (actor, clip) => CLIPS[actor === 'hero' ? 'hero' : foes[actor].id].split(' ').includes(clip);
  return scene;
}

const DT = 1 / 60;

function make({ foes, auto = null, seed = 7, floorIndex = 0, cycle, worn = ['epee_1', 'bouclier_1'] }) {
  const stats = heroStats(profileFor(worn), {});
  const scene = fakeScene(foes);
  let ended = null;
  let clock = 1000;
  const c = new Combat({
    scene,
    foes,
    hero: { stats, hp: stats.maxHp, skills: {} },
    rng: makeRng(seed),
    floorIndex,
    cycle,
    auto,
    now: () => clock,
    onEnd: (r) => (ended = r),
  });
  const step = (dt = DT) => {
    clock += dt;
    c.update(dt);
  };
  return { c, scene, step, ended: () => ended, clock: () => clock };
}

function play(opts) {
  const m = make(opts);
  m.c.start();
  for (let i = 0; i < 60 * 60 * 20 && !m.ended(); i++) m.step();
  assert.ok(m.ended(), 'le combat doit se terminer');
  return { ...m, result: m.ended() };
}
const run = (opts) => play(opts).result;
const runCalls = (opts) => play(opts).scene.calls;
const attackersOf = (calls) => new Set(calls.filter((c) => c[0] === 'ui' && c[1] === 'seq' && c[2]?.foe).map((c) => c[2].actor));

/** Combat goule sans jeu automatique, arrêté juste avant l'instant idéal du premier geste. */
function atFirstCue() {
  const m = make({ foes: [{ id: 'ghoul' }] });
  m.c.start();
  while (m.c.state.mode !== 'choose') m.step();
  m.c.act('light');
  while (!(m.c.state.cue && m.c.state.cue.t >= m.c.state.cue.T - 0.03)) m.step();
  return m;
}

test('goule seule, gestes parfaits : victoire', () => {
  const r = run({ foes: [{ id: 'ghoul' }], auto: {} });
  assert.equal(r.won, true);
  assert.ok(r.perfects > 0);
  assert.ok(r.hp > 0);
});

test('gestes faux : défaite', () => {
  const r = run({ foes: [{ id: 'ghoul' }], auto: { wrong: true } });
  assert.equal(r.won, false);
  assert.equal(r.hp, 0);
});

test('groupe de 3 : les trois attaquent à leur tour', () => {
  const calls = runCalls({ foes: [{ id: 'ghoul' }, { id: 'skeleton' }, { id: 'ghoul' }], auto: {} });
  assert.deepEqual([...attackersOf(calls)].sort(), [0, 1, 2]);
});

test('roi : phase 2 sous 50 % de vie', () => {
  const calls = runCalls({ foes: [{ id: 'king', boss: true }], auto: {}, floorIndex: 2 });
  assert.ok(calls.some((c) => c[0] === 'ui' && c[1] === 'msg' && c[2]?.text?.includes('fureur')));
});

test('seul le premier geste est jugé', () => {
  const { c, clock } = atFirstCue();
  assert.equal(c.state.cue.res, null);
  assert.equal(c.gesture(c.state.cue.g, clock()), true);
  assert.equal(c.state.cue.res, 'perfect');
  assert.equal(c.gesture(c.state.cue.g, clock()), false);
  assert.equal(c.state.cue.res, 'perfect');
});

test('geste trop tôt (plus de 0,36 s avant) : ignoré', () => {
  const m = make({ foes: [{ id: 'ghoul' }] });
  m.c.start();
  while (m.c.state.mode !== 'choose') m.step();
  m.c.act('light');
  m.step();
  assert.equal(m.c.gesture(m.c.state.cue.g, m.clock()), false);
  assert.equal(m.c.state.cue.res, null);
});

test('l\'instant du geste compte, pas celui de l\'image : écart borné à ±0,05 s', () => {
  const { c, clock } = atFirstCue();
  const cue = c.state.cue;
  // Le geste est arrivé 0,03 s après la dernière image, au plus près de l'instant idéal.
  const late = cue.T - cue.t;
  assert.equal(c.gesture(cue.g, clock() + late), true);
  assert.equal(cue.res, 'perfect');
});

test('glisser : le retard de détection (0,025 s) est retiré après la borne, hors ralenti', () => {
  for (const timeScale of [1, 0.12]) {
    const judged = (lag) => {
      const { c, clock } = atFirstCue();
      c.timeScale = timeScale;
      const cue = c.state.cue;
      const [perfect] = windowFor(cue.kind, c.stats.focus);
      // Dernière image 0,015 s après la fin de la fenêtre parfaite ; geste 0,04 s après l'image.
      cue.t = cue.T + perfect + 0.015 - 0.04 * timeScale;
      assert.equal(c.gesture(cue.g, clock() + 0.04, lag), true);
      return cue.res;
    };
    assert.equal(judged(0), 'good', `sans retard (timeScale ${timeScale})`);
    assert.equal(judged(0.025), 'perfect', `avec retard (timeScale ${timeScale})`);
  }
});

test('pause : le temps du geste attendu ne court plus', () => {
  const { c, step, clock } = atFirstCue();
  const t0 = c.state.cue.t;
  c.pause();
  c.update(5);
  assert.equal(c.gesture(c.state.cue.g, clock()), false, 'aucun geste jugé en pause');
  c.resume();
  assert.equal(c.state.cue.res, null);
  assert.equal(c.state.cue.t, t0);
  step();
  assert.equal(c.state.cue.res, null, 'pas de raté automatique au retour');
});

test('un très grand pas de temps (retour d\'arrière-plan) est borné à 0,05 s', () => {
  const { c } = atFirstCue();
  const t0 = c.state.cue.t;
  c.update(3);
  assert.ok(c.state.cue.t - t0 <= 0.05 + 1e-9);
});

test('mêmes dégâts que La Crypte pour un même tirage', () => {
  const seed = 11;
  const m = make({ foes: [{ id: 'ghoul' }], auto: {}, seed });
  m.c.start();
  let ehpAtFoeTurn = null;
  while (ehpAtFoeTurn == null && !m.ended()) {
    m.step();
    const seq = m.scene.calls.find((c) => c[0] === 'ui' && c[1] === 'seq' && c[2]?.foe);
    if (seq) ehpAtFoeTurn = m.c.state.s.ehp;
  }
  // Rejoue le tirage de La Crypte : suite de 2 gestes (le 1er tour commence par « tap »),
  // deux coups parfaits puis le coup final (16 de base).
  const rng = makeRng(seed);
  const seq = [];
  while (seq.length < 2) {
    const g = GESTURES[Math.floor(rng.next() * GESTURES.length)];
    if (g !== seq.at(-1) && !(seq.length === 0 && g !== 'tap')) seq.push(g);
  }
  const stats = heroStats(profileFor(['epee_1', 'bouclier_1']), {});
  const hit = (base, finisher) => heroHitDamage({ base, result: 'perfect', stats, skills: {}, hp: stats.maxHp, maxHp: stats.maxHp, finisher, heavy: false, empowered: false, rand: rng.next() });
  const dealt = hit(9, false) + hit(9, false) + hit(16, true);
  const emax = enemyScaled('ghoul', 0, 0, 1).maxHp;
  assert.equal(ehpAtFoeTurn, Math.max(0, emax - dealt));
});

test('fin de combat : expérience et or des ennemis vaincus', () => {
  const foes = [{ id: 'jailer', elite: true }];
  const m = play({ foes, auto: {}, seed: 3, floorIndex: 1 });
  assert.equal(m.result.won, true);
  assert.equal(m.result.xp, xpFor('jailer', { elite: true }));
  assert.ok(m.result.gold >= goldFor('jailer', 1, { next: () => 0 }));
  assert.ok(m.result.gold <= goldFor('jailer', 1, { next: () => 1 }));
});

test('élite et boss par défaut depuis ENEMIES', () => {
  const r = run({ foes: [{ id: 'king' }], auto: {}, floorIndex: 2 });
  assert.equal(r.won, true);
  assert.equal(r.xp, xpFor('king', { boss: true }));
  const m = make({ foes: [{ id: 'jailer' }, { id: 'ghoul', elite: true }] });
  assert.deepEqual(m.c.state.list.map((f) => [f.elite, f.boss]), [[true, false], [true, false]]);
});

test('groupe : xp de chaque ennemi vaincu', () => {
  const r = run({ foes: [{ id: 'ghoul' }, { id: 'skeleton' }], auto: {} });
  assert.equal(r.won, true);
  assert.equal(r.xp, xpFor('ghoul') + xpFor('skeleton'));
});

test('viser une autre créature pendant le choix', () => {
  const m = make({ foes: [{ id: 'ghoul' }, { id: 'skeleton' }] });
  m.c.start();
  while (m.c.state.mode !== 'choose') m.step();
  assert.equal(m.c.state.cur, 0);
  assert.equal(m.c.setTarget(1), true);
  assert.equal(m.c.state.cur, 1);
  assert.equal(m.c.state.s.emax, enemyScaled('skeleton', 0, 0, 2).maxHp);
  assert.equal(m.c.setTarget(1), false);
  assert.equal(m.c.setTarget(5), false);
});

test('action inconnue ou trop chère : ignorée', () => {
  const m = make({ foes: [{ id: 'ghoul' }] });
  m.c.start();
  while (m.c.state.mode !== 'choose') m.step();
  m.c.act('tourbillon');
  assert.equal(m.c.state.mode, 'choose');
  m.c.act('foo');
  assert.equal(m.c.state.mode, 'choose');
  const breath = m.c.state.s.breath;
  m.c.state.s.breath = 1; // coup lourd : 2 souffles
  m.c.act('heavy');
  assert.equal(m.c.state.mode, 'choose');
  m.c.state.s.breath = breath;
  m.c.act('heavy'); // 2 souffles au départ : possible
  assert.equal(m.c.state.mode, 'battle');
});

test('garde : soigne et passe la main aux ennemis', () => {
  const m = make({ foes: [{ id: 'ghoul' }] });
  m.c.start();
  while (m.c.state.mode !== 'choose') m.step();
  m.c.state.s.hp = 50;
  m.c.act('guard');
  assert.equal(m.c.state.s.guard, true);
  assert.equal(m.c.state.s.hp, 50 + 8 + Math.round(m.c.state.s.max * 0.03));
  assert.ok(m.scene.calls.some((c) => c[0] === 'ui' && c[1] === 'msg' && c[2].text === 'En garde'));
});

test('le moteur n\'importe pas three.js', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('./moteur.js', import.meta.url), 'utf8');
  assert.ok(!/from\s+['"]three['"]/.test(src));
});

test('cycle : les ennemis ont plus de vie et frappent plus fort ; cycle 0 sans le dire', () => {
  for (const id of ['ghoul', 'skeleton', 'jailer', 'king']) {
    const [base, first, second] = [undefined, 1, 2].map(cycle => make({ foes: [{ id }], floorIndex: 1, cycle }).c.list[0].def);
    assert.deepEqual(base, enemyScaled(id, 1, 0, 1));
    assert.deepEqual(first, enemyScaled(id, 1, 1, 1));
    assert.ok(base.maxHp < first.maxHp && first.maxHp < second.maxHp && base.dmgMul < first.dmgMul && first.dmgMul < second.dmgMul, id);
  }
});
