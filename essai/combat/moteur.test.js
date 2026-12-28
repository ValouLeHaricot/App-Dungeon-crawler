import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Combat } from './moteur.js';
import { heroStats, heroHitDamage, enemyScaled, goldFor, windowFor } from '../regles/regles.js';
import { xpFor } from '../regles/niveaux.js';
import { GESTURES } from '../regles/data.js';
import { makeRng } from '../regles/util.js';
import { profileFor } from '../regles/equipement.js';
import { STYLES, styleOf, statsFor } from './styles.js';
import { blindScene, strikesOf, shieldTrace } from './rejeu.js';

/** Scène factice : enregistre chaque appel `[méthode, ...arguments]` ; animations d'après les planches livrées. */
function fakeScene(foes, folder) {
  const calls = [];
  return Object.assign(blindScene(foes, folder, (m, args) => void calls.push([m, ...args])), { calls });
}

const DT = 1 / 60;

function make({ foes, auto = null, seed = 7, floorIndex = 0, cycle, worn = ['epee_1', 'bouclier_1'], skills = {} }) {
  const stats = statsFor(worn, {}, skills), folder = STYLES[styleOf(worn)].combat;
  const scene = fakeScene(foes, folder);
  let ended = null;
  let clock = 1000;
  const c = new Combat({
    scene,
    foes,
    hero: { stats, hp: stats.maxHp, skills, worn },
    coups: strikesOf(folder),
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

test('style bouclier : 200 combats rejoués à l’identique d’avant les styles, image par image', () => {
  // Ce qui se joue (gestes, dégâts, vie, rythme, résultats) : empreinte relevée sur le moteur d'avant (commit 2fd191f, lui-même
  // identique à 1b62cd8) avec le même rejeu.js. Elle ne doit jamais changer.
  const seeds = Array.from({ length: 200 }, (_, i) => i + 1);
  assert.equal(shieldTrace(Combat, seeds, { rules: true }), '6f936ec19586bdaf331b727b2a84bec6ce7f8efe7bfb7ae52ec729671357cc29');
  // Tout, poses et textes compris : à relever de nouveau quand les instants d'un clip changent.
  assert.equal(shieldTrace(Combat, seeds), 'f09ba3072265ad761ec3b23d39b7ab8d1014a733c5e2e3cd5fd7c03660e96b3b');
});

const until = (m, cond) => { for (let i = 0; i < 60 * 120 && !cond(); i++) m.step(); assert.ok(cond(), 'jamais arrivé'); };
const uiCalls = (m, event) => m.scene.calls.filter(c => c[0] === 'ui' && c[1] === event).map(c => c[2]);
/** Combat prêt au choix, au premier tour. */
function ready(opts) {
  const m = make(opts);
  m.c.start();
  until(m, () => m.c.state.mode === 'choose');
  return m;
}
/** Joue `act` avec des gestes à `offset` s de l'instant idéal ; au tour suivant, personne ne choisit. */
function strike(m, act, offset = 0) {
  m.c.auto = { offset, pick: () => 'rien' };
  m.c.act(act);
}
const AXE = ['hache_double'], SWORD = ['epee_longue'], PACK = [{ id: 'ghoul' }, { id: 'skeleton' }, { id: 'ghoul' }];
const lifeOf = c => c.list.map((f, i) => (i === c.cur ? c.s.ehp : f.ehp));

test('boutons : les vrais nombres de chaque style', () => {
  const subs = (worn, skills) => ready({ foes: [{ id: 'ghoul' }], worn, skills }).c.acts.map(a => a.sub);
  assert.deepEqual(subs(['epee_1']), ['2 gestes, +1 souffle', '3 gestes', 'Soin, dégâts ÷ 2']);
  assert.deepEqual(subs(SWORD), ['3 gestes, +1 souffle', '3 gestes', 'Soin, dégâts ÷ 2']);
  assert.deepEqual(subs(AXE), ['2 gestes, +1 souffle', '2 gestes sur tous', 'Soin, dégâts −20\u00a0%']);
  assert.equal(subs(SWORD, { double: 2 })[0], '5 gestes, +1 souffle');
  for (const [worn, n] of [[['epee_1'], 2], [SWORD, 3], [AXE, 2]]) {
    const m = ready({ foes: [{ id: 'ghoul' }], worn });
    m.c.act('light');
    assert.equal(uiCalls(m, 'seq').at(-1).list.length, n);
  }
});

test('Review Focus 5 — coup de bouclier : ni affiché ni jouable sans bouclier, appris ou non ; il revient avec', () => {
  const skills = { bouclier: 1, tourbillon: 1 };
  for (const worn of [['epee_1'], SWORD, AXE]) {
    const m = ready({ foes: [{ id: 'ghoul' }], worn, skills });
    assert.deepEqual(m.c.acts.map(a => a.id), ['light', 'heavy', 'guard', 'tourbillon']);
    m.c.act('bouclier');
    assert.equal(m.c.state.mode, 'choose');
  }
  const m = ready({ foes: [{ id: 'ghoul' }], skills });
  assert.ok(m.c.acts.some(a => a.id === 'bouclier'));
  m.c.act('bouclier');
  assert.equal(m.c.state.mode, 'battle');
});

test('Review Focus 4 — tournoiement : chaque créature vivante touchée, son chiffre sur elle ; les mortes, non', () => {
  for (const foes of [PACK.slice(0, 1), PACK.slice(0, 2), PACK]) {
    for (const dead of foes.length === 3 ? [[], [1], [2]] : [[]]) {
      const m = ready({ foes, worn: AXE });
      for (const i of dead) Object.assign(m.c.list[i], { ehp: 0, dead: true });
      const before = lifeOf(m.c), at = m.scene.calls.length;
      strike(m, 'heavy');
      until(m, () => uiCalls(m, 'seqMark').length === 1);
      const nums = m.scene.calls.slice(at).filter(c => c[0] === 'ui' && c[1] === 'num').map(c => c[2]), alive = foes.map((f, i) => i).filter(i => !dead.includes(i));
      assert.deepEqual(nums.map(n => n.actor).sort(), alive);
      const lost = before.map((v, i) => v - lifeOf(m.c)[i]);
      assert.deepEqual(alive.map(i => lost[i]), alive.map(i => nums.find(n => n.actor === i).text));
      for (const i of alive.filter(i => i)) assert.ok(lost[i] < lost[0], 'la créature visée prend le plus');
      for (const i of dead) assert.equal(lost[i], 0);
      assert.equal(m.c.s.perf, 1, 'un geste, une perfection');
    }
  }
});

test('Review Focus 4 — tournoiement : la créature visée meurt, le tour continue ; elle ne joue plus, les autres attaquent', () => {
  const m = ready({ foes: PACK, worn: AXE, cycle: 3 });
  m.c.s.ehp = 5;
  strike(m, 'heavy');
  until(m, () => m.c.state.mode === 'choose' || m.ended());
  assert.equal(uiCalls(m, 'seqMark').filter(Boolean).length >= 2, true, 'les deux gestes sont joués');
  assert.deepEqual([m.c.list[0].dead, m.c.alive(), m.c.cur], [true, [1, 2], 1]);
  assert.deepEqual([...attackersOf(m.scene.calls)].sort(), [1, 2]);
  assert.equal(m.scene.calls.filter(c => c[0] === 'play' && c[1] === 0 && c[2] === 'death').length + m.scene.calls.filter(c => c[0] === 'play' && c[1] === 0 && c[2] === 'knock').length, 1);
});

test('Review Focus 4 — tournoiement : les dernières créatures tombent ensemble, au premier ou au second geste : victoire, tout compté', () => {
  for (const life of [1, 60]) {
    const m = ready({ foes: PACK, worn: AXE });
    m.c.s.ehp = life;
    m.c.list[1].ehp = m.c.list[2].ehp = Math.min(life, 40);
    strike(m, 'heavy');
    until(m, () => m.ended());
    assert.deepEqual([m.ended().won, m.ended().xp, attackersOf(m.scene.calls).size], [true, 2 * xpFor('ghoul') + xpFor('skeleton'), 0], `${life}`);
  }
});

test('tournoiement : coup final seulement quand il reste une créature, porté sur elle', () => {
  const finals = foes => {
    const m = ready({ foes, worn: AXE });
    strike(m, 'heavy');
    until(m, () => uiCalls(m, 'seq').some(s => s?.foe) || m.ended());
    return m.scene.calls.filter(c => c[0] === 'shot' && c[1] === 'final').length;
  };
  assert.deepEqual([finals([{ id: 'jailer' }]), finals([{ id: 'jailer' }, { id: 'jailer' }])], [1, 0]);
  const m = ready({ foes: [{ id: 'ghoul' }, { id: 'jailer' }], worn: AXE });
  m.c.s.ehp = 5;
  strike(m, 'heavy');
  until(m, () => m.scene.calls.some(c => c[0] === 'shot' && c[1] === 'final'));
  assert.ok(m.scene.calls.some(c => c[0] === 'moveTo' && c[1] === 'hero' && c[2].front === 1), 'il va jusqu’à elle');
});

/** Un tour ennemi, contre un geôlier : toucher juste à `offset` s de l'instant idéal. */
function foeTurn(worn, offset, act = 'light') {
  const m = ready({ foes: [{ id: 'jailer' }], worn });
  strike(m, act, offset);
  until(m, () => m.c.state.mode === 'choose' || m.ended());
  return m;
}

test('épée longue : une parade parfaite déclenche une riposte visible ; pas une parade moyenne, ni un autre style', () => {
  const ripostes = m => uiCalls(m, 'msg').filter(x => x.text === 'Riposte').length;
  const m = foeTurn(SWORD, 0);
  assert.equal(ripostes(m), 1);
  const at = m.scene.calls.findIndex(c => c[0] === 'ui' && c[1] === 'msg' && c[2].text === 'Riposte'), after = m.scene.calls.slice(at, at + 200);
  assert.ok(after.some(c => c[0] === 'play' && c[1] === 'hero' && c[2] === 'tap'), 'le chevalier frappe');
  const hit = after.find(c => c[0] === 'ui' && c[1] === 'num' && c[2].actor === 0);
  assert.ok(hit[2].text > 10, `la créature perd ${hit[2].text}`);
  assert.deepEqual([ripostes(foeTurn(SWORD, 0.12)), ripostes(foeTurn(AXE, 0)), ripostes(foeTurn(['epee_1', 'bouclier_1'], 0))], [0, 0, 0]);
});

test('« Pas fantôme » : la riposte ne dépense pas le coup renforcé, et n’en profite pas', () => {
  const after = empowered => {
    const m = ready({ foes: [{ id: 'king' }], worn: SWORD });
    m.c.s.empowered = empowered;
    const life = m.c.s.ehp;
    for (const r = m.c.riposte(1); !r.next(DT).done;);
    return [life - m.c.s.ehp, m.c.s.empowered];
  };
  const [plain, boosted] = [after(false), after(true)];
  assert.deepEqual([plain[1], boosted], [false, [plain[0], true]]);
});

test('riposte mortelle : la créature tombe une fois, et c’est la victoire', () => {
  const m = ready({ foes: [{ id: 'jailer' }], worn: SWORD });
  m.c.s.ehp = 14;
  strike(m, 'guard');
  until(m, () => m.ended());
  assert.equal(m.ended().won, true);
  assert.equal(m.scene.calls.filter(c => c[0] === 'play' && c[1] === 0 && c[2] === 'death').length, 1);
});

test('garde faible de la hache : un geste « Bien » et « Garde » protègent moins qu’à l’épée longue, mais toujours un peu', () => {
  const taken = (worn, res, guard) => {
    const m = ready({ foes: [{ id: 'jailer' }], worn }), hp = m.c.s.hp;
    m.c.s.guard = guard;
    m.c.cue = { res };
    m.c.foeHits('left', 40, false);
    return hp - m.c.s.hp;
  };
  for (const guard of [false, true]) {
    assert.ok(taken(AXE, 'good', guard) > taken(SWORD, 'good', guard) && taken(SWORD, 'good', guard) > taken(['epee_1', 'bouclier_1'], 'good', guard), `${guard}`);
    assert.ok(taken(AXE, 'good', guard) < taken(AXE, 'miss', guard) && taken(AXE, 'perfect', guard) === 0);
  }
  assert.deepEqual([taken(AXE, 'miss', true), taken(SWORD, 'miss', true), taken(AXE, 'miss', false)], [32, 20, 40]);
});

// Au bouclier, rien ne change : l'empreinte plus haut le garantit.
test('à deux mains, un coup finit de revenir en garde avant le suivant', () => {
  for (const worn of [['epee_longue'], ['hache_double']]) {
    const m = make({ foes: [{ id: 'king' }], worn, auto: { pick: () => 'light' } });
    m.c.start();
    for (let i = 0; i < 60 * 12; i++) m.step();
    const poses = m.scene.calls.filter(c => c[0] === 'play' && c[1] === 'hero' && c[3].speed === 0).map(c => ({ clip: c[2], at: c[3].from }));
    const { clip, end } = m.c.coups.tap;                    // premier geste d'un combat
    const last = poses.findLastIndex((p, i) => p.clip === clip && i < poses.findIndex(q => q.clip !== clip));
    assert.ok(end - poses[last].at < 0.04, `${worn} : arrêté à ${poses[last].at} sur ${end}`);
    assert.ok(poses[last + 1].at < 0.4, 'puis le suivant part de la garde');
  }
});

test('chevalier tué : le monstre finit son coup avant de reculer', () => {
  const m = make({ foes: [{ id: 'king' }], auto: { wrong: true } });
  m.c.start();
  const calls = m.scene.calls, dead = () => calls.findIndex(c => c[0] === 'play' && c[1] === 'hero' && c[2] === 'death');
  until(m, () => dead() >= 0);
  for (let i = 0; i < 30; i++) m.step();
  const after = () => calls.slice(dead()).filter(c => c[1] === 0 && (c[0] === 'play' || c[0] === 'moveTo'));
  assert.deepEqual(after(), [], 'une demi-seconde après, il est encore dans son coup');
  until(m, () => after().length === 2 || m.ended());
  assert.deepEqual(after().map(c => c[0]), ['play', 'moveTo']);
  assert.equal(m.ended(), null, 'il recule avant la fin du combat');
});
