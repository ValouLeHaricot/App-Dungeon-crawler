// Repris de La Crypte (ValouLeHaricot/app-test-Iphone), src/game/combat.js
// Le combat au tour par tour, sans rendu : tu choisis une action, puis tu suis
// une suite de gestes au bon moment. Le déroulé (méthodes, délais, enchaînements)
// est celui de La Crypte ; toute la géométrie 3D, les animations, la caméra, les
// effets, l'interface et les bruitages passent par la scène injectée (`Scene`).
import { clamp, lerp, smooth, wait } from '../regles/util.js';
import { ENEMY_ATTACKS, HERO_MOVES, SKILLS, GESTURES } from '../regles/data.js';
import { judge, heroHitDamage, damageTaken, enemyScaled, goldFor } from '../regles/regles.js';
import { xpFor } from '../regles/niveaux.js';
import { STYLES, styleOf, canUse } from './styles.js';

/**
 * Interface `Scene`, appelée par le moteur (implémentée par la scène pixel art).
 * Acteurs : `'hero'` ou l'index d'un monstre dans `foes`.
 * Les durées sont en temps de combat : la scène avance ses animations et ses
 * déplacements du pas renvoyé par `Combat.update(dt)` (ralenti compris).
 *
 * @typedef {'hero' | number} Actor
 * @typedef {'home' | { front: Actor }} Spot  `home` : la place de l'acteur ;
 *   `{ front: x }` : la place d'attaque devant l'acteur x.
 * @typedef {object} Scene
 * @property {(actor: Actor, clip: string, opts?: { from?: number, speed?: number, fade?: number }) => void} play
 *   Joue une animation. `from` : instant dans l'animation (s) ; absent → l'animation
 *   en cours garde son instant (sinon elle part de 0). `speed: 0` fige la pose à
 *   `from` : le moteur rappelle alors `play` à chaque image avec le même clip pour
 *   piloter la pose (armé, impact…), comme La Crypte avec `action.time`.
 * @property {(actor: Actor, clip: string) => boolean} has  L'acteur a-t-il cette animation ?
 * @property {(actor: Actor, spot: Spot, dur: number) => void} moveTo  Déplacement en ligne droite (dur 0 : placement immédiat).
 * @property {(actor: Actor, spot: Spot, dur: number, height: number) => void} hop  Saut en cloche (écrasement au départ).
 * @property {(name: 'wide'|'push'|'foe'|'final'|'scream'|'dead'|'win', speed?: number) => void} shot  Plan de caméra.
 * @property {(sec: number) => void} slow  Ralenti demandé (le moteur garde la main sur l'échelle de temps).
 * @property {(k: number, opts?: { atLeast?: boolean }) => void} shake  Tremblement (atLeast : max avec l'actuel).
 * @property {(k: number) => void} flash
 * @property {(kind: string, actor: Actor, opts?: object) => void} fx
 *   Effets : dust, hit {mat,k,bone}, emit {n,kind,bone}, spark {n,k}, flare {k}, ring {r,color},
 *   embers {n}, impact {k}, splat {k}, trail {on}, imp {v:[x,y,z]}, push {k, size} (recul de
 *   La Crypte = k / size, size = facteur de taille de la créature), hurt {k},
 *   dodge {g}, dodgeBack, vibrate {ms}.
 * @property {(event: 'actions'|'seq'|'seqMark'|'ring'|'ringResult'|'bars'|'msg'|'num'|'toast'|'hud', data?: any) => void} ui
 *   actions {list, breath} | null ; seq {list, foe, actor} | null ; seqMark res ; ring cue | null ;
 *   ringResult res ; bars {s, foe, name, skills, target, alive} ; msg {text, kind, dur} ;
 *   num {actor, bone, text, kind} ; toast {text, dur} ; hud bool.
 * @property {(name: string, ...args: any[]) => void} sfx  Bruitages de La Crypte (`sfx.<name>(...args)`).
 */

const RECOIL = { tap: [-0.9, 0, 0], left: [-0.3, 1.5, 0.5], right: [-0.3, -1.5, -0.5], up: [-1.6, 0, 0], down: [1.5, 0, 0] };
/** Course du héros jusqu'à sa place à l'entrée (durée minimale de La Crypte). */
const INTRO_RUN = 0.35;
/** Pas de temps maximal (comme la boucle de La Crypte) : un retour d'arrière-plan ne fait pas de saut. */
const MAX_DT = 0.05;
/** Riposte : du recul à l'impact (s). */
const RIPOSTE_TIME = 0.24;
const RECOVERY = 0.16;            // s : au début d'un geste, l'arme à deux mains finit son retour en garde

/** Facteur de taille de La Crypte (roi 1,3, geôlier 1,18). */
const sizeOf = (def) => (def.boss ? 1.3 : def.id === 'jailer' ? 1.18 : 1);

function clipPhase(m, t, total, split = 0.6) {
  const r = total * split;
  return t < r ? lerp(m.w, m.r, smooth(t / r)) : lerp(m.r, m.h, Math.pow(clamp((t - r) / (total - r)), 1.6));
}

export class Combat {
  static FIELDS = ['ehp', 'emax', 'poison', 'burn', 'stun', 'phase2', 'lastFoe'];

  /**
   * `hero.worn` : tenue, qui donne le style (styles.js). `coups` : table livrée avec les planches du style (corps.json) :
   * pour chaque geste, `final` et, s'il y en a un, `lourd` : { clip, w, r, h, e, end } (armé, recul, impact, fin, bout du clip, en s : `strikesFrom`).
   * @param {{ scene: Scene, foes: { id: string, elite?: boolean, boss?: boolean }[], coups: object,
   *   hero: { stats: object, hp: number, skills: object, worn: string[] }, rng: { next(): number },
   *   floorIndex: number, cycle?: number, auto?: { offset?: number, wrong?: boolean, pick?: Function } | null,
   *   onEnd?: (r: { won: boolean, hp: number, perfects: number, xp: number, gold: number }) => void,
   *   now?: () => number }} ctx  `now` : horloge en secondes (par défaut `performance.now() / 1000`).
   */
  constructor({ scene, foes, hero, coups, rng, floorIndex = 0, cycle = 0, auto = null, onEnd = () => {}, now }) {
    this.scene = scene;
    this.stats = hero.stats;
    this.skills = hero.skills ?? {};
    this.worn = hero.worn;
    this.style = STYLES[styleOf(hero.worn)];
    this.coups = coups;
    this.rng = rng;
    this.floorIndex = floorIndex;
    this.auto = auto;
    this.onEnd = onEnd;
    this.now = now ?? (() => performance.now() / 1000);
    // Un combat oppose le héros à 1, 2 ou 3 créatures.
    this.list = foes.map((f) => {
      const def = enemyScaled(f.id, floorIndex, cycle, foes.length);
      return { id: f.id, elite: f.elite ?? !!def.elite, boss: f.boss ?? !!def.boss, def, ehp: def.maxHp, emax: def.maxHp, poison: 0, burn: 0, stun: false, phase2: false, lastFoe: '', dead: false };
    });
    this.cur = 0;
    this.def = this.list[0].def;
    const d = this.def;
    this.s = {
      hp: hero.hp,
      max: this.stats.maxHp,
      ehp: d.maxHp,
      emax: d.maxHp,
      breath: Math.min(4, this.stats.breath),
      guard: false,
      perf: 0,
      turn: 0,
      lastFoe: '',
      lateT: 0,
      poison: 0,
      burn: 0,
      stun: false,
      empowered: false,
      phase2: false,
    };
    this.cue = null;
    this.co = null;
    this.mode = 'intro';
    this.slow = 0;
    this.timeScale = 1;
    this.paused = false;
    this.frameSec = this.now();
    this.clips = new Map(); // dernière animation jouée par acteur
    this.acts = [];
    this.autoPick = null;
    this.dodging = false;
    this.voice(this.def);
  }

  /** État lisible par la scène et l'interface. */
  get state() {
    return { mode: this.mode, s: this.s, cue: this.cue, list: this.list, cur: this.cur, paused: this.paused, timeScale: this.timeScale };
  }

  // ————— Scène —————
  play(actor, clip, from, speed, fade) {
    this.clips.set(actor, clip);
    this.scene.play(actor, clip, { from: from ?? undefined, speed: speed ?? 1, fade });
  }
  /** Pose figée à l'instant `time` de l'animation (équivalent de `action.time`). */
  pose(actor, clip, time) {
    this.clips.set(actor, clip);
    this.scene.play(actor, clip, { from: time, speed: 0 });
  }
  /**
   * Pose d'un coup `m` à `t` s de son début, sur `total` s jusqu'à l'impact. Un coup à deux mains part de la garde (w = 0) :
   * celui d'avant (`last`) y revient d'abord, sans rien changer aux instants.
   */
  strikePose(m, last, t, total, split) {
    if (last && !m.w && t < RECOVERY) this.pose('hero', last.clip, lerp(last.e, last.end, t / RECOVERY));
    else this.pose('hero', m.clip, clipPhase(m, t, total, split));
  }
  has(actor, clip) {
    return this.scene.has ? this.scene.has(actor, clip) : true;
  }
  fx(kind, actor, opts) {
    this.scene.fx(kind, actor, opts);
  }
  sfx(name, ...args) {
    this.scene.sfx(name, ...args);
  }
  ui(event, data) {
    this.scene.ui(event, data);
  }
  setSlow(sec) {
    this.slow = sec;
    this.scene.slow(sec);
  }
  msg(text, kind = '', dur = 1) {
    this.ui('msg', { text, kind, dur });
  }
  num(actor, bone, text, kind) {
    this.ui('num', { actor, bone, text, kind });
  }

  // ————— Groupe —————
  /** Change la créature « courante » (visée par le héros ou qui attaque). */
  bind(i) {
    const s = this.s;
    const a = this.list[this.cur];
    for (const k of Combat.FIELDS) a[k] = s[k];
    const b = this.list[i];
    for (const k of Combat.FIELDS) s[k] = b[k];
    this.cur = i;
    this.voice(b.def);
    this.def = b.def;
  }
  voice(def) {
    this.sfx('voice', def.id, def.id === 'ghoul' ? 'flesh' : def.id === 'skeleton' ? 'bone' : 'metal');
  }
  get mat() {
    return this.def.id === 'ghoul' ? 'flesh' : this.def.id === 'skeleton' ? 'bone' : 'metal';
  }
  alive() {
    return this.list.map((f, i) => i).filter((i) => (i === this.cur ? this.s.ehp > 0 : !this.list[i].dead && this.list[i].ehp > 0));
  }
  markDead() {
    this.list[this.cur].dead = true;
  }
  /** Le joueur touche une créature pour la viser (pendant le choix d'action). */
  setTarget(i) {
    if (this.mode !== 'choose' || i === this.cur || !this.alive().includes(i)) return false;
    this.bind(i);
    this.bars();
    this.sfx('ui');
    return true;
  }

  // ————— Outils —————
  shot(name, speed = 2.6) {
    this.scene.shot(name, speed);
  }
  setCue(T, kind, g, who, bone, on) {
    this.cue = { T, t: 0, kind, g, who, bone, on, res: null };
    this.ui('ring', this.cue);
  }
  /**
   * Appelé par les entrées : un geste du joueur, à l'instant `tSec` de l'événement
   * (même horloge que `now`), moins le retard de détection `lag` (s). Renvoie vrai si le geste a été jugé.
   */
  gesture(g, tSec, lag = 0) {
    const c = this.cue;
    if (this.paused || !c || c.res) return false;
    // `lag` : retard de détection propre au geste (0,025 s pour un glisser dans La Crypte,
    // core/input.js ; 0 pour un toucher), retiré après la borne et hors ralenti.
    const t = c.t + clamp(tSec - this.frameSec, -0.05, 0.05) * this.timeScale - lag;
    if (t < c.T - 0.36) return false;
    const ok = g === c.g;
    c.res = judge(ok, t - c.T, c.kind, this.stats.focus);
    c.why = !ok ? 'Mauvais geste' : t < c.T ? 'Trop tôt' : 'Trop tard';
    this.ui('ringResult', c.res);
    c.on?.(c.res, g);
    if (c.res === 'miss') this.sfx('miss');
    return true;
  }
  closeCue() {
    const res = this.cue?.res || 'miss';
    const why = this.cue?.res ? this.cue.why : 'Trop tard';
    this.cue = null;
    this.ui('ring', null);
    this.ui('seqMark', res);
    return [res, why];
  }
  /** Course (la scène fait le déplacement, le moteur attend sa durée). */
  *run(actor, spot, dur, clip) {
    this.play(actor, clip, null, 1, 0.12);
    this.scene.moveTo(actor, spot, dur);
    yield* wait(dur);
  }
  *hop(actor, spot, dur, height, clip, at) {
    if (clip) this.play(actor, clip, at, 1, 0.1);
    this.sfx('step');
    this.scene.hop(actor, spot, dur, height);
    yield* wait(dur);
    this.fx('imp', actor, { v: [0.9, 0, 0] });
    this.sfx('step');
    this.fx('dust', actor);
  }
  impact(bone, result, heavy, finisher) {
    const k = finisher ? 2 : result === 'perfect' ? 1.4 : result === 'good' ? 1 : 0.5;
    this.sfx('hit', heavy ? 1.2 : 0.9);
    if (finisher) {
      this.setSlow(0.5);
      this.sfx('boom', 0.5);
      this.sfx('o', 0.9, 70, 26, 0.9);
    } else if (result === 'perfect') {
      this.sfx('perfect');
      this.setSlow(0.13);
    } else this.setSlow(0.05);
    this.fx('hit', this.cur, { mat: this.mat, k, bone });
    if (this.mat === 'metal') this.sfx('clang', 0.35 + 0.15 * k);
    this.scene.shake((heavy ? 0.15 : 0.1) * k);
    this.scene.flash(Math.min(1.5, k));
  }
  bars() {
    const low = this.s.hp > 0 && this.s.hp <= this.s.max * 0.3;
    if (low !== this.lowDrums && this.mode !== 'end') {
      this.lowDrums = low;
      this.sfx('combatDrums', true, low);
    }
    const n = this.alive().length;
    const name = n > 1 ? `${this.def.name} (+${n - 1})` : this.def.name;
    this.ui('bars', { s: this.s, foe: this.def, name, skills: this.skills, target: this.cur, alive: this.alive() });
  }

  // ————— Déroulé —————
  start() {
    this.co = this.intro();
    this.co.next();
  }

  pause() {
    this.paused = true;
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.frameSec = this.now();
  }

  /** Avance le combat ; renvoie le pas de temps ralenti à appliquer à la scène. */
  update(dt) {
    if (this.paused) return 0;
    dt = clamp(dt, 0, MAX_DT);
    this.frameSec = this.now();
    if (this.slow > 0) {
      this.slow -= dt;
      this.timeScale = this.slow > 0.12 ? 0.18 : 0.12;
    } else this.timeScale = Math.min(1, this.timeScale + dt * 6);
    const sdt = dt * this.timeScale;
    if (this.co && this.mode !== 'choose' && this.mode !== 'end') {
      const r = this.co.next(sdt);
      if (r.done) this.co = null;
    }
    // Jeu automatique (tests) : geste parfait au bon moment.
    if (this.auto && this.cue && !this.cue.res && this.cue.t >= this.cue.T + (this.auto.offset ?? 0)) {
      const g = this.auto.wrong ? GESTURES.find((x) => x !== this.cue.g) : this.cue.g;
      this.gesture(g, this.frameSec);
    }
    // Choix automatique, entre deux images (comme le `setTimeout` de La Crypte).
    if (this.autoPick && this.mode === 'choose') {
      const pick = this.autoPick;
      this.autoPick = null;
      this.act(pick);
    }
    return sdt;
  }

  *intro() {
    this.mode = 'battle';
    const d = this.def;
    this.shot('wide');
    yield* this.run('hero', 'home', INTRO_RUN, 'run');
    this.play('hero', 'idle', null, 1, 0.2);
    this.shot('scream', 4.5);
    const cry = this.has(this.cur, 'scream') ? 'scream' : 'hit';
    this.play(this.cur, cry, cry === 'scream' ? (d.id === 'ghoul' ? 0.35 : 0.2) : 0, 1.25, 0.15);
    for (let i = 1; i < this.list.length; i++) this.play(i, this.has(i, 'scream') ? 'scream' : 'idle', 0.3, 1, 0.2);
    yield* wait(0.35);
    if (d.id === 'skeleton') this.sfx('rattle');
    else this.sfx('scream', d.boss ? 0.6 : d.id === 'jailer' ? 0.75 : 1);
    this.scene.shake(0.07);
    this.msg(this.list.length > 1 ? `${this.list.length} ennemis !` : d.cry, 'foe', 1.4);
    let t = 0;
    const len = d.boss ? 1.9 : 1.1;
    while (t < len) {
      t += yield;
      if (t < 0.8) this.scene.shake(d.boss ? 0.06 : 0.035, { atLeast: true });
    }
    for (let i = 0; i < this.list.length; i++) this.play(i, 'idle', null, 1, 0.3);
    this.shot('wide', 3.2);
    this.ui('hud', true);
    if (this.list.length > 1) this.ui('toast', { text: 'Touche une créature pour la viser', dur: 2.4 });
    this.bars();
    yield* wait(0.55);
    this.choose();
  }

  choose() {
    this.s.guard = false;
    this.s.turn++;
    this.bars();
    this.ui('seq', null);
    this.shot('wide');
    this.mode = 'choose';
    const { light, heavy, guard } = this.style;
    const acts = [
      { id: 'light', name: 'Frapper', sub: `${light.gestures + (this.skills.double ?? 0)} gestes, +1 souffle` },
      { id: 'heavy', name: 'Coup lourd', sub: `${heavy.gestures} gestes${heavy.all ? ' sur tous' : ''}`, cost: 2 },
      { id: 'guard', name: 'Garde', sub: guard.stance === 1 ? 'Soin, dégâts ÷ 2' : `Soin, dégâts −${Math.round(100 - 50 * guard.stance)}\u00a0%` },
    ];
    for (const id of ['tourbillon', 'sang', 'bouclier'])
      if (this.skills[id] && canUse(id, this.worn)) acts.push({ id, name: SKILLS[id].name, sub: `${SKILLS[id].cost} souffle${SKILLS[id].cost > 1 ? 's' : ''}`, cost: SKILLS[id].cost, skill: true });
    this.acts = acts;
    this.ui('actions', { list: acts, breath: this.s.breath });
    if (this.auto) this.autoPick = this.auto.pick?.(acts, this.s) ?? (this.s.breath >= 2 && this.s.turn % 2 === 0 ? 'heavy' : 'light');
  }

  act(id) {
    if (this.mode !== 'choose' || !this.acts.some((a) => a.id === id)) return;
    const cost = id === 'heavy' ? 2 : SKILLS[id]?.cost ?? 0;
    if (this.s.breath < cost) return;
    this.ui('actions', null);
    this.mode = 'battle';
    this.co = id === 'guard' ? this.guard() : this.attack(id);
    this.co.next();
  }

  *guard() {
    const s = this.s;
    s.guard = true;
    s.breath = Math.min(4, s.breath + 1);
    const heal = 8 + Math.round(this.stats.maxHp * 0.03);
    s.hp = Math.min(s.max, s.hp + heal);
    this.num('hero', 'Head', '+' + heal, 'heal');
    this.bars();
    this.play('hero', 'block', 0, 1, 0.2);
    this.fx('imp', 'hero', { v: [0.8, 0, 0] });
    this.msg('En garde', '', 0.9);
    yield* wait(0.8);
    yield* this.foeTurn();
  }

  *attack(kind) {
    const s = this.s;
    const sk = this.skills;
    const { light } = this.style;
    const heavy = kind === 'heavy';
    const move = heavy ? this.style.heavy : light;
    let n = heavy ? move.gestures : light.gestures + (sk.double ?? 0);
    let gapMul = 1;
    let dmgBase = move.dmg;
    // Les compétences gardent le rythme de La Crypte, quel que soit le style.
    const pace = kind === 'light' || heavy ? move.gap : HERO_MOVES.light.gap;
    if (kind === 'tourbillon') (n = 4), (gapMul = 0.72), (dmgBase = this.skillDmg(9) * (1 + 0.4 * sk.tourbillon));
    if (kind === 'sang') (n = 3), (dmgBase = 10);
    if (kind === 'bouclier') (n = 1), (dmgBase = 6 + (sk.bouclier > 1 ? 15 : 0));
    const seq = [];
    while (seq.length < n) {
      const g = GESTURES[Math.floor(this.rng.next() * GESTURES.length)];
      if (kind === 'bouclier') {
        seq.push('tap');
        break;
      }
      if (g !== seq.at(-1) && !(seq.length === 0 && s.turn === 1 && g !== 'tap')) seq.push(g);
    }
    if (kind === 'light') s.breath = Math.min(4, s.breath + 1);
    else if (kind === 'heavy') s.breath -= 2;
    else s.breath -= SKILLS[kind].cost;
    this.bars();
    this.ui('seq', { list: seq, foe: false, actor: 'hero' });
    if (s.turn === 1) this.msg('Suis la suite : touche, puis glisse', '', 1.8);
    this.shot('push', 2);
    const spot = { front: this.cur };
    const ease = s.turn === 1 ? 1.25 : 1;
    const results = [];
    let dead = false;
    let dealt = 0;
    let pushed = false;
    let last = null;                 // coup d'avant dans la suite
    const firstT = 1.12 * ease;
    const runT = 0.44;
    const cueKind = heavy ? 'heavy' : kind === 'light' ? 'light' : 'skill';
    this.setCue(firstT, cueKind, seq[0], this.cur, 'Spine02');
    {
      this.play('hero', 'run', null, 1, 0.12);
      this.scene.moveTo('hero', spot, runT);
      let t = 0;
      while (t < runT) {
        const dt = yield;
        t += dt;
        this.cue.t = t;
      }
    }
    for (let i = 0; i < n && !dead; i++) {
      const g = seq[i];
      const m = (heavy && this.coups.lourd) || this.coups[g];
      const T = i ? pace * ease * gapMul : firstT;
      const start = i ? 0 : runT;
      if (i) this.setCue(T, cueKind, g, this.cur, 'Spine02');
      if (!last || m.w) this.play('hero', m.clip, m.w, 0, i ? 0.11 : 0.14);
      let t = start;
      let swung = false;
      while (t < T) {
        const dt = yield;
        t += dt;
        this.cue.t = t;
        this.strikePose(m, last, t - start, T - start);
        if (!swung && t - start > (T - start) * 0.6) {
          swung = true;
          this.fx('trail', 'hero', { on: true });
          this.sfx('whoosh', heavy);
          this.sfx('step');
        }
      }
      let late = 0;
      while (!this.cue.res && late < 0.155) {
        const dt = yield;
        late += dt;
        this.cue.t += dt;
        this.pose('hero', m.clip, m.h + late * 0.25);
      }
      const [res, why] = this.closeCue();
      results.push(res);
      if (move.all) dead = this.hitAll(res, why, move, g);
      else {
        const out = this.hitFoe(res, why, dmgBase, g, heavy, false);
        dead = out.dead;
        dealt += out.dmg;
      }
      pushed ||= !dead;
      let r = 0;
      while (r < 0.17) {
        r += yield;
        this.pose('hero', m.clip, lerp(m.h, m.e, 1 - Math.pow(1 - clamp(r / 0.17), 2)));
      }
      this.fx('trail', 'hero', { on: false });
      last = m;
    }
    if (kind === 'sang' && dealt > 0) {
      const heal = Math.round(dealt * 0.25 * sk.sang);
      s.hp = Math.min(s.max, s.hp + heal);
      this.num('hero', 'Head', '+' + heal, 'heal');
      this.fx('emit', 'hero', { n: 20, kind: 'holy', bone: 'Spine02' });
    }
    if (kind === 'bouclier' && results[0] === 'perfect' && !dead) {
      s.stun = true;
      this.msg('Étourdi', 'perfect', 1);
    }
    const noMiss = !results.includes('miss');
    const allPerfect = results.every((r) => r === 'perfect');
    // Après un tournoiement, le coup final attend qu'il ne reste qu'une créature.
    const closed = move.all && this.alive().length > 1;
    if (!dead && !closed && (kind === 'light' || heavy) && (heavy ? noMiss : allPerfect)) {
      this.ui('seq', null);
      this.msg('Coup final', 'perfect', 1);
      this.shot('final', 5);
      const f = this.coups.final;
      if (f.w) this.play('hero', f.clip, f.w, 0, 0.12);
      // Le tournoiement a pu abattre la créature visée : le bond du coup final porte sur la suivante.
      if (move.all) this.scene.moveTo('hero', { front: this.cur }, 0.4);
      let t = 0;
      let swung = false;
      const T = 0.82;
      while (t < T) {
        t += yield;
        this.strikePose(f, last, t, T, 0.62);
        if (!swung && t > T * 0.6) {
          swung = true;
          this.fx('trail', 'hero', { on: true });
          this.sfx('whoosh');
          this.sfx('o', 0.4, 90, 200, 0.2, 'sawtooth');
        }
      }
      dead = this.hitFoe('perfect', '', move.final, 'down', true, true).dead;
      if (this.stats.burn) s.burn = Math.max(s.burn, this.stats.burn);
      this.fx('dust', this.cur);
      let p = 0;
      while (p < 0.55) {
        p += yield;
        this.pose('hero', f.clip, lerp(f.h, f.e, smooth(p / 0.55)));
      }
      this.fx('trail', 'hero', { on: false });
      yield* wait(0.12);
    }
    this.ui('seq', null);
    if (dead) {
      this.markDead();
      const rest = this.alive();
      if (!rest.length) {
        yield* wait(0.25);
        this.play('hero', 'stand', null, 1, 0.4);
        this.shot('win', 1.7);
        yield* wait(2.1);
        this.finish(true);
        return;
      }
      // D'autres créatures restent : le héros recule et elles attaquent.
      yield* wait(0.5);
      this.shot('wide', 3);
      yield* this.hop('hero', 'home', 0.42, 0.2, 'dodge', 0.35);
      this.play('hero', 'idle', null, 1, 0.2);
      this.bind(rest[0]);
      this.bars();
      yield* wait(0.2);
      yield* this.foeTurn();
      return;
    }
    this.shot('wide', 3);
    yield* this.hop('hero', 'home', 0.42, 0.2, 'dodge', 0.35);
    this.play('hero', 'idle', null, 1, 0.2);
    // Repoussées par les coups, les créatures touchées reviennent à leur place.
    const struck = move.all ? this.alive() : [this.cur];
    if (!struck.includes(this.cur)) {
      this.bind(struck[0]);
      this.bars();
    }
    for (const i of struck) this.play(i, 'idle', null, 1, 0.3);
    if (pushed) {
      for (const i of struck) {
        this.play(i, 'walk', null, 1, 0.12);
        this.scene.moveTo(i, 'home', 0.35);
      }
      yield* wait(0.35);
    }
    for (const i of struck) this.play(i, 'idle', null, 1, 0.2);
    yield* wait(0.15);
    yield* this.foeTurn();
  }

  /** Dégâts `base` d'une compétence de La Crypte, à la mesure des coups lourds du style. */
  skillDmg(base) {
    return (base * this.style.heavy.dmg) / HERO_MOVES.heavy.dmg;
  }

  /** Tournoiement (`move`) : le même coup touche chaque créature vivante, la visée d'abord et le plus fort. Renvoie vrai s'il n'en reste aucune. */
  hitAll(res, why, move, g) {
    const target = this.cur;
    const { empowered } = this.s;
    for (const i of this.alive().sort((a, b) => (b === target) - (a === target))) {
      this.bind(i);
      this.s.empowered = empowered; // un seul coup : renforcé pour toutes
      if (this.hitFoe(res, why, move.dmg * (i === target ? 1 : move.side), g, true, false, i !== target).dead) this.markDead();
    }
    const rest = this.alive();
    this.bind(rest.includes(target) || !rest.length ? target : rest[0]);
    this.bars();
    return !rest.length;
  }

  /** Touche la créature courante. `extra` : pas un geste de plus (autres cibles d'un tournoiement, riposte) : ni compte, ni soin, ni message. */
  hitFoe(res, why, base, g, heavy, finisher, extra = false) {
    const s = this.s;
    const bone = g === 'up' ? 'Head' : 'Spine02';
    const dmg = heroHitDamage({ base, result: res, stats: this.stats, skills: this.skills, hp: s.hp, maxHp: s.max, finisher, heavy, empowered: s.empowered, rand: this.rng.next() });
    s.empowered = false;
    s.ehp = Math.max(0, s.ehp - dmg);
    if (res === 'perfect' && !extra) s.perf++;
    if (res !== 'miss' && this.skills.poison) s.poison += 2 * this.skills.poison;
    if (res === 'perfect' && !extra && this.skills.vampire) {
      const h = 2 * this.skills.vampire;
      s.hp = Math.min(s.max, s.hp + h);
    }
    if (res === 'perfect' && this.stats.stun && this.rng.next() < this.stats.stun) {
      s.stun = true;
      this.msg('Étourdi', 'perfect', 0.9);
    }
    const dead = s.ehp <= 0;
    const k = res === 'perfect' ? 1.25 : res === 'good' ? 1 : 0.5;
    this.impact(bone, res, heavy, finisher);
    this.num(this.cur, bone, dmg, res);
    if (!finisher && !extra) this.msg(res === 'perfect' ? 'Parfait' : res === 'good' ? 'Bien' : why, res, 0.6);
    this.bars();
    const rc = RECOIL[g];
    if (dead) {
      const clip = this.has(this.cur, 'knock') && (finisher || heavy) ? 'knock' : 'death';
      this.play(this.cur, clip, clip === 'knock' ? 0.22 : this.def.id === 'ghoul' ? 0.55 : 0.1, 1.15, 0.05);
      this.sfx('foeDeath');
    } else {
      this.fx('imp', this.cur, { v: [rc[0] * 9 * k, rc[1] * 9 * k, rc[2] * 9 * k] });
      if (finisher || res === 'perfect') this.play(this.cur, 'hit', this.def.id === 'jailer' ? 0.05 : 0.12, 1.25, 0.06);
      this.fx('push', this.cur, { k: finisher ? 0.45 : 0.1 * k, size: sizeOf(this.def) });
    }
    this.fx('imp', 'hero', { v: [0.6 * k, 0, 0] });
    return { dead, dmg };
  }

  pickFoeAttack() {
    const d = this.def;
    const s = this.s;
    let list = d.attacks.filter((a) => !ENEMY_ATTACKS[a].phase2 || s.phase2);
    if (s.turn <= list.length && !d.boss) return list[s.turn - 1];
    if (s.phase2 && s.lastFoe !== 'decret' && this.rng.next() < 0.4) return 'decret';
    const opts = list.filter((a) => a !== s.lastFoe);
    return opts[Math.floor(this.rng.next() * opts.length)];
  }

  /** Tour ennemi : chaque créature vivante attaque à son tour. */
  *foeTurn() {
    const target = this.cur;
    const order = this.alive().sort((a, b) => (a === target ? -1 : b === target ? 1 : a - b));
    for (const i of order) {
      if (this.list[i].dead) continue;
      this.bind(i);
      this.bars();
      const r = yield* this.foeAttack();
      if (r === 'hero') return;
      if (r === 'dead') this.markDead();
      if (!this.alive().length) {
        this.shot('win', 1.7);
        yield* wait(2);
        this.finish(true);
        return;
      }
    }
    const rest = this.alive();
    this.bind(rest.includes(target) ? target : rest[0]);
    this.choose();
  }

  *foeAttack() {
    const s = this.s;
    const d = this.def;
    const me = this.cur;
    // Poison et brûlure au début du tour ennemi.
    const dot = s.poison + s.burn;
    if (dot > 0) {
      s.ehp = Math.max(0, s.ehp - dot);
      this.num(me, 'Spine02', dot, 'poison');
      this.fx('emit', me, { n: 14, kind: 'blood', bone: 'Spine02' });
      s.burn = Math.max(0, s.burn - 2);
      this.bars();
      yield* wait(0.5);
      if (s.ehp <= 0) {
        this.play(me, 'death', 0.1, 1, 0.08);
        this.sfx('foeDeath');
        yield* wait(0.8);
        return 'dead';
      }
    }
    if (d.boss && !s.phase2 && s.ehp < s.emax * 0.5) {
      s.phase2 = true;
      this.shot('scream', 4);
      this.play(me, this.has(me, 'scream') ? 'scream' : 'idle', 0.2, 1, 0.15);
      this.sfx('scream', 0.5);
      this.scene.shake(0.12);
      this.msg('Le roi entre en fureur', 'foe', 1.6);
      this.fx('emit', me, { n: 40, kind: 'holy', bone: 'Spine02' });
      yield* wait(1.6);
      this.play(me, 'idle', null, 1, 0.3);
    }
    if (s.stun) {
      s.stun = false;
      this.msg(`${d.name} est étourdi`, 'perfect', 1.2);
      this.fx('imp', me, { v: [3, 0, 2] });
      yield* wait(1.2);
      return 'ok';
    }
    const id = this.pickFoeAttack();
    const A = ENEMY_ATTACKS[id];
    const clip = this.has(me, A.clip) ? A.clip : 'attack';
    s.lastFoe = id;
    let parried = 0; // parades parfaites, rendues d'un coup une fois l'assaut fini
    this.ui('seq', { list: A.hits.map((h) => h.g), foe: true, actor: me });
    this.shot('foe', 2.6);
    this.sfx('growl', d.boss ? 0.6 : d.id === 'jailer' ? 0.8 : 1);
    const hint = s.turn === 1 ? 'Touche pour parer, glisse pour esquiver' : A.hint;
    if (hint) this.msg(hint, 'foe', 1.5);
    const spot = { front: 'hero' };
    this.dodgeBack();
    this.play('hero', 'block', this.clips.get('hero') === 'block' ? null : 0, 1, 0.2);
    const speed = (d.boss && s.phase2 ? 0.88 : 1) * (s.turn <= 3 ? 1.08 : 1);
    const T = ((A.run ? 1.2 : 1.55) + this.rng.next() * 0.4 + (s.turn === 1 ? 0.25 : 0)) * speed;
    const react = (res, g) => {
      if (res === 'miss') return;
      if (g === 'tap') {
        this.play('hero', 'parry', 0.45, 1.4, 0.06);
        this.fx('imp', 'hero', { v: [5, -3, 0] });
      } else {
        this.sfx('n', 0.22, 900, 300, 0.25);
        this.play('hero', 'dodge', 0.3, 1.7, 0.07);
        this.dodging = true;
        this.fx('dodge', 'hero', { g });
        this.fx('imp', 'hero', { v: [g === 'down' ? -5 : 0, 0, g === 'left' ? 5 : g === 'right' ? -5 : 0] });
      }
    };
    this.setCue(T, 'foe', A.hits[0].g, 'hero', 'Spine02', react);
    const runT = 0.42;
    let t = 0;
    let started = false;
    let leapt = false;
    let moved = false;
    if (A.run) {
      this.play(me, 'run', null, 1, 0.12);
      this.scene.moveTo(me, spot, runT);
    }
    const f = A.run ? runT : 0;
    const g0 = T - A.tail;
    while (t < T) {
      const dt = yield;
      t += dt;
      this.cue.t = t;
      if (A.run && t < runT) continue;
      if (!started) {
        started = true;
        this.play(me, clip, A.s0, 0, 0.14);
      }
      this.pose(me, clip, t < g0 ? lerp(A.s0, A.r0, smooth((t - f) / (g0 - f))) : lerp(A.r0, A.hits[0].h, clamp((t - g0) / A.tail)));
      if (!A.run && t > g0) {
        if (!leapt) {
          leapt = true;
          this.sfx('growl');
          this.fx('dust', me);
        }
        // Le bond part 0,06 s après l'armé et arrive à l'impact.
        if (!moved && t > g0 + 0.06) {
          moved = true;
          this.scene.moveTo(me, spot, Math.max(0, T - t));
        }
      }
    }
    if (!A.run && !moved) this.scene.moveTo(me, spot, 0);
    for (let i = 0; i < A.hits.length; i++) {
      const hit = A.hits[i];
      if (i) {
        const from = A.hits[i - 1].h + s.lateT * 0.6;
        const gap = hit.gap * (s.turn <= 3 ? 1.1 : lerp(0.88, 1.1, this.rng.next())) * speed;
        this.setCue(gap, 'foe', hit.g, 'hero', 'Spine02', react);
        let c = 0;
        while (c < gap) {
          const dt = yield;
          c += dt;
          this.cue.t = c;
          const b = c / gap;
          this.pose(me, clip, lerp(from, hit.h, b < 0.55 ? b * 0.75 : lerp(0.4125, 1, (b - 0.55) / 0.45)));
          if (c > 0.16 && !this.cue.res) this.dodgeBack();
        }
      }
      let late = 0;
      while (!this.cue.res && late < 0.155) {
        const dt = yield;
        late += dt;
        this.cue.t += dt;
        this.pose(me, clip, hit.h + late * 0.6);
      }
      s.lateT = late;
      this.sfx('n', 0.16, 1200, 400, 0.22);
      if (this.foeHits(hit.g, A.dmg * d.dmgMul, !A.run) === 'perfect' && hit.g === 'tap') parried++;
      if (!A.run) {
        this.scene.shake(0.16, { atLeast: true });
        this.fx('dust', me);
        this.fx('ring', me, { r: 0.9, color: 0xb08060 });
        this.sfx('thud', 0.8);
      }
      if (s.hp <= 0) break;
    }
    this.play(me, clip, null, 0.9);
    if (s.hp <= 0) {
      this.ui('seq', null);
      yield* this.heroDeath();
      return 'hero';
    }
    if (parried && this.style.riposte && s.ehp > 0 && (yield* this.riposte(parried))) return 'dead';
    let c = 0;
    while (c < 0.4) {
      c += yield;
      if (c > 0.2) this.dodgeBack();
    }
    this.ui('seq', null);
    if (s.ehp <= 0) {
      this.play(me, 'death', 0.1, 1, 0.08);
      this.sfx('foeDeath');
      yield* wait(1);
      return 'dead';
    }
    this.shot('wide', 3);
    this.play('hero', 'idle', null, 1, 0.25);
    this.scene.moveTo('hero', 'home', 0);
    yield* this.hop(me, 'home', 0.45, 0.28 / sizeOf(d), 'idle');
    yield* wait(0.15);
    return 'ok';
  }

  /** Riposte (épée longue) : une estoc aussitôt, plus forte s'il y a eu plusieurs parades parfaites. Renvoie vrai si la créature en meurt. */
  *riposte(parries) {
    const m = this.coups.tap;
    this.ui('seq', null);
    this.dodgeBack();
    this.msg('Riposte', 'perfect', 0.9);
    this.fx('trail', 'hero', { on: true });
    this.sfx('whoosh');
    let t = 0;
    this.play('hero', m.clip, m.r, 0, 0.06);
    while (t < RIPOSTE_TIME) {
      t += yield;
      this.pose('hero', m.clip, lerp(m.r, m.h, clamp(t / RIPOSTE_TIME)));
    }
    const { empowered } = this.s; // « Pas fantôme » : pour le prochain coup du joueur, pas pour la riposte
    this.s.empowered = false;
    const { dead } = this.hitFoe('perfect', '', this.style.riposte * parries, 'tap', false, false, true);
    this.s.empowered = empowered;
    let r = 0;
    while (r < 0.25) {
      r += yield;
      this.pose('hero', m.clip, lerp(m.h, m.e, clamp(r / 0.25)));
    }
    this.fx('trail', 'hero', { on: false });
    this.play('hero', 'idle', null, 1, 0.2);
    if (dead) yield* wait(0.8);
    return dead;
  }

  /** Fin d'esquive : le héros revient sur sa place (le décalage de La Crypte retombe à 0). */
  dodgeBack() {
    if (!this.dodging) return;
    this.dodging = false;
    this.fx('dodgeBack', 'hero');
  }

  /** Un coup de la créature arrive ; renvoie ce que valait le geste du joueur. */
  foeHits(g, dmg, heavyBlow) {
    const s = this.s;
    const [res, why] = this.closeCue();
    const { soft, stance } = this.style.guard;
    const taken = damageTaken({ dmg: dmg * (res === 'good' ? soft : 1) * (s.guard ? stance : 1), result: res, stats: this.stats, guard: s.guard });
    s.hp = Math.max(0, s.hp - taken);
    const parry = g === 'tap';
    if (res === 'perfect') {
      s.perf++;
      s.breath = Math.min(4, s.breath + 1);
      this.setSlow(0.24);
      this.num('hero', 'Spine02', parry ? 'Paré' : 'Esquivé', 'perfect');
      this.sfx('perfect');
      if (parry) {
        const rip = 4 + 6 * (this.skills.riposte ?? 0) + (this.stats.riposte ?? 0);
        s.ehp = Math.max(0, s.ehp - rip);
        if (rip > 4) this.num(this.cur, 'Spine02', rip, 'good');
        this.sfx('clang');
        // Au point de contact des lames.
        this.fx('spark', 'hero', { n: 60, k: 1.5, at: 'blade' });
        this.fx('flare', 'hero', { k: 2.4, at: 'blade' });
        this.fx('ring', 'hero', { r: 1.4, color: 0xffc070, at: 'blade' });
        this.fx('embers', 'hero', { n: 14, at: 'blade' });
        this.fx('impact', 'hero', { k: 1.4, at: 'blade' });
        this.scene.flash(1);
        this.scene.shake(0.06);
        this.fx('imp', this.cur, { v: [-11, 4, 0] });
      } else {
        this.scene.shake(0.02);
        if (this.skills.fantome) {
          s.breath = Math.min(4, s.breath + this.skills.fantome);
          s.empowered = true;
        }
      }
    } else if (res === 'good') {
      if (parry) {
        this.sfx('clang', 0.6);
        this.fx('spark', 'hero', { n: 26, k: 1, at: 'blade' });
        this.fx('flare', 'hero', { k: 1.3, at: 'blade' });
        this.fx('impact', 'hero', { k: 0.7, at: 'blade' });
      }
      this.sfx('hurt', 0.5);
      this.scene.shake(0.08 * soft);
      this.fx('hurt', 'hero', { k: 0.3 * soft });
      this.num('hero', 'Spine02', '-' + taken, 'good');
      this.fx('imp', 'hero', { v: [-4, 0, 2] });
    } else {
      this.sfx('hurt', heavyBlow ? 1.2 : 1);
      this.fx('hit', 'hero', { mat: 'metal', k: heavyBlow ? 1.5 : 1.1, bone: 'Spine02' });
      this.fx('emit', 'hero', { n: 18, kind: 'blood', bone: 'Spine02' });
      this.fx('splat', 'hero', { k: 0.8 });
      this.scene.shake(heavyBlow ? 0.3 : 0.2);
      this.fx('hurt', 'hero', { k: 1 });
      this.setSlow(0.06);
      this.num('hero', 'Spine02', '-' + taken, 'miss');
      this.msg(why, 'foe', 0.6);
      if (s.hp > 0) this.play('hero', 'hit', 0.1, 1.3, 0.05);
      this.fx('imp', 'hero', { v: [g === 'right' ? -4 : -9, g === 'right' ? -9 : 0, 4] });
      this.fx('vibrate', 'hero', { ms: 40 });
    }
    this.bars();
    if (s.hp > 0 && s.hp <= s.max * 0.25) this.sfx('heart');
    return res;
  }

  *heroDeath() {
    this.sfx('combatDrums', false);
    this.sfx('death');
    this.sfx('heart');
    this.setSlow(0.35);
    this.shot('dead', 1.4);
    this.play('hero', 'death', 0.25, 1.15, 0.1);
    // Le monstre finit son coup (le roi frappe en plein bond) avant de reculer.
    yield* wait(0.7);
    this.play(this.cur, 'idle', null, 1, 0.5);
    this.scene.moveTo(this.cur, 'home', 0.7);
    yield* wait(1.4);
    this.sfx('thud', 0.6);
    this.fx('dust', 'hero');
    yield* wait(0.9);
    this.finish(false);
  }

  finish(won) {
    this.sfx('combatDrums', false);
    if (won) this.sfx('victory');
    this.mode = 'end';
    this.cue = null;
    this.ui('ring', null);
    this.ui('seq', null);
    this.ui('actions', null);
    this.ui('hud', false);
    this.fx('trail', 'hero', { on: false });
    // Expérience et or des créatures vaincues (niveaux de donjon).
    const beaten = this.list.filter((f, i) => (i === this.cur ? this.s.ehp <= 0 : f.dead || f.ehp <= 0));
    const xp = beaten.reduce((n, f) => n + xpFor(f.id, { elite: f.elite, boss: f.boss }), 0);
    const gold = beaten.reduce((n, f) => n + goldFor(f.id, this.floorIndex, this.rng), 0);
    this.onEnd({ won, hp: Math.ceil(this.s.hp), perfects: this.s.perf, xp, gold });
  }
}
