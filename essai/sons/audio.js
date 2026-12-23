// Repris de La Crypte (ValouLeHaricot/app-test-Iphone), src/core/audio.js
// Changements : les fichiers sont à côté de ce module (essai/sons/) au lieu de public/sfx/ ; sans les
// boucles d'ambiance (voir loadBank) ; tambours et déblocage au geste pour iPhone (combatDrums, unlockOn).
// Bruitages : vrais enregistrements (public/sfx, voir CREDITS.md) joués avec
// de petites variations de hauteur, plus quelques sons synthétisés (cœur,
// tambours, crépitement du feu) et en secours tant que les fichiers chargent.
// Tout passe par un écho de donjon (réverbération générée).
let ctx = null;
let master = null;
let dry = null;
let wet = null;
let verb = null;
let noise = null;
let ambience = [];
let timers = [];
let drums = null;
// Tambours demandés avant que le son soit débloqué (premier bars() du moteur, avant tout geste) :
// appliqués par init().
let wantDrums = null;
let muted = false;
const rnd = (a, b) => a + Math.random() * (b - a);
const bank = {};
let bankReady = false;
let lastPick = {};
const BASE = new URL('./', import.meta.url).href;
function decode(buf) {
  return new Promise((res, rej) => {
    const r = ctx.decodeAudioData(buf, res, rej);
    r?.then?.(res, rej);
  });
}
async function loadBank() {
  try {
    const idx = await (await fetch(`${BASE}index.json`)).json();
    // Essai : pas de boucles d'ambiance (drone, water, night, organ de La Crypte) — jamais jouées ici,
    // ≈ 28 Mo de PCM une fois décodées ; `sfx.drone` retombe sur son secours (vent synthétisé).
    const one = (name) =>
      Promise.all(
        Array.from({ length: idx[name] }, (_, i) =>
          fetch(`${BASE}${name}-${i}.mp3`)
            .then((r) => r.arrayBuffer())
            .then(decode)
            .catch(() => null),
        ),
      ).then((list) => {
        bank[name] = list.filter(Boolean);
      });
    await Promise.all(Object.keys(idx).map(one));
    bankReady = true;
  } catch {}
}

/** Réponse impulsionnelle d’une salle de pierre : bruit qui décroît, plus sourd avec le temps. */
function makeImpulse(seconds, decay, dark) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const k = dark * t;
      lp = lp * k + (Math.random() * 2 - 1) * (1 - k);
      d[i] = lp * Math.pow(1 - t, decay) * (i < rate * 0.012 ? i / (rate * 0.012) : 1);
    }
  }
  return buf;
}


/**
 * Débloque (ou reprend) le son au geste de l'utilisateur sur `el`. Sur iPhone (WebKit), un pointerdown
 * tactile n'est pas une « activation » : seuls touchend / pointerup / click le sont (La Crypte débloquait
 * dans un click). Chaque geste reprend aussi un contexte suspendu par iOS (état « interrupted » après un
 * appel ou un verrouillage). Renvoie la fonction qui retire les écouteurs.
 */
export function unlockOn(el) {
  const on = () => sfx.init();
  el.addEventListener('pointerup', on);
  el.addEventListener('click', on);
  return () => {
    el.removeEventListener('pointerup', on);
    el.removeEventListener('click', on);
  };
}

export const sfx = {
  bank,
  mat: 'flesh',
  voice: 'ghoul',
  init() {
    if (ctx) return ctx.resume?.();
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.85;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 4;
      master.connect(comp).connect(ctx.destination);
      dry = ctx.createGain();
      dry.connect(master);
      verb = ctx.createConvolver();
      verb.buffer = makeImpulse(2.6, 2.4, 0.55);
      wet = ctx.createGain();
      wet.gain.value = 0.32;
      verb.connect(wet).connect(master);
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      loadBank();
      if (wantDrums) this.combatDrums(true, wantDrums.fast);
    } catch {
      ctx = null;
    }
  },
  setMuted(m) {
    muted = m;
    if (master) master.gain.value = m ? 0 : 0.85;
  },
  suspend(on) {
    if (!ctx) return;
    on ? ctx.suspend() : ctx.resume();
  },
  /** Sortie : un peu de son direct, un peu d’écho. */
  out(node, send = 1) {
    node.connect(dry);
    if (send > 0) {
      const g = ctx.createGain();
      g.gain.value = send;
      node.connect(g).connect(verb);
    }
  },
  /** Joue un enregistrement (variante au hasard, jamais deux fois la même). */
  p(name, vol = 1, rate = 1, { send = 0.4, delay = 0, jitter = 0.05, loop = false } = {}) {
    if (!ctx || muted) return null;
    const list = bank[name];
    if (!list?.length) return null;
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && i === lastPick[name]) i = (i + 1) % list.length;
    lastPick[name] = i;
    const src = ctx.createBufferSource();
    src.buffer = list[i];
    src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * jitter);
    src.loop = loop;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(g);
    this.out(g, send);
    src.start(ctx.currentTime + delay);
    return { src, g };
  },
  n(dur, f0, f1, vol, type = 'bandpass', q = 1, delay = 0, send = 1) {
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(8e-4, t + dur);
    s.connect(f).connect(g);
    this.out(g, send);
    s.start(t, Math.random());
    s.stop(t + dur + 0.05);
  },
  o(dur, f0, f1, vol, type = 'sine', delay = 0, send = 1) {
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(8e-4, t + dur);
    o.connect(g);
    this.out(g, send);
    o.start(t);
    o.stop(t + dur + 0.05);
  },

  // ————— Ambiances —————
  /** Ambiance d’un lieu : camp, crypt, prison, throne (ou boss). */
  drone(kind) {
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const n of ambience) {
      n.g.gain.setTargetAtTime(0, now, 0.6);
      n.src.stop(now + 4);
    }
    ambience = [];
    timers.forEach(clearInterval);
    timers = [];
    if (kind === 'boss') kind = 'throne';
    wet.gain.setTargetAtTime(kind === 'camp' ? 0.12 : kind === 'throne' ? 0.4 : 0.3, now, 0.5);
    this.amb = kind;
    const bed = (name, vol, rate = 1, send = 0.3) => {
      const s = this.p(name, 0, rate, { loop: true, send, jitter: 0 });
      if (!s) return;
      s.g.gain.setTargetAtTime(vol, now, 1.8);
      ambience.push(s);
    };
    const every = (ms, chance, fn) => timers.push(setInterval(() => !muted && Math.random() < chance && fn(), ms));
    // Sons lointains : beaucoup d’écho, peu de son direct.
    const far = (name, vol, rate = 1) => this.p(name, vol, rate, { send: 1.4, jitter: 0.08 });
    if (kind === 'camp') {
      bed('night', 0.28, 0.9, 0.1);
      // Feu qui crépite.
      every(90, 0.35, () => this.n(rnd(0.01, 0.04), rnd(1500, 5000), 800, rnd(0.02, 0.08), 'highpass', 1, 0, 0.1));
      every(2500, 0.3, () => this.n(0.5, 300, 120, 0.05, 'lowpass', 1, 0, 0.1));
    } else if (kind === 'crypt') {
      bed('drone', 0.32);
      bed('water', 0.1, 0.8, 0.8);
      every(9000, 0.45, () => far(['whisper', 'farcreak', 'groan'][(Math.random() * 3) | 0], 0.1, rnd(0.8, 1)));
    } else if (kind === 'prison') {
      bed('drone', 0.3, 0.85);
      every(6000, 0.5, () => far('chains', 0.12, rnd(0.8, 1)));
      every(11000, 0.45, () => far(['scratch', 'farcreak', 'groan'][(Math.random() * 3) | 0], 0.1, rnd(0.75, 0.95)));
    } else if (kind === 'throne') {
      bed('drone', 0.3, 0.75);
      bed('organ', 0.12, 0.9, 1);
      every(12000, 0.45, () => far(['whisper', 'strings'][(Math.random() * 2) | 0], 0.1, rnd(0.85, 1)));
    }
    if (!bankReady && !ambience.length && kind !== 'camp') {
      // Secours tant que les enregistrements chargent : vent sourd.
      this.n(3, 260, 200, 0.03, 'bandpass', 1, 0, 0.5);
    }
  },

  /** Tambours de combat (battement lent, plus rapide quand la vie est basse). */
  combatDrums(on, fast = false) {
    wantDrums = on ? { fast } : null;
    if (!ctx) return;
    if (drums) clearInterval(drums);
    drums = null;
    if (!on) return;
    let beat = 0;
    drums = setInterval(() => {
      if (muted) return;
      const b = beat++ % 8;
      if (b === 0 || b === 3 || b === 6) this.o(0.5, 70, 40, b === 0 ? 0.32 : 0.2, 'sine', 0, 0.6);
      if (b === 0 || b === 6) this.n(0.2, 200, 80, 0.12, 'lowpass', 1, 0, 0.6);
      if (b === 4) this.n(0.08, 900, 500, 0.05, 'bandpass', 2, 0, 0.8);
    }, fast ? 230 : 300);
  },

  // ————— Bruitages —————
  whoosh(heavy = false) {
    if (this.p('swoosh', heavy ? 0.75 : 0.6, heavy ? 0.82 : 1, { send: 0.25 })) {
      if (heavy) this.p('whoosh', 0.35, 0.7, { send: 0.2 });
      if (Math.random() < (heavy ? 0.7 : 0.3)) this.p('effort', 0.32, rnd(0.95, 1.05), { send: 0.2 });
      if (Math.random() < 0.5) this.p('gear', 0.18, 1, { send: 0.1 });
      return;
    }
    this.n(heavy ? 0.36 : 0.26, rnd(400, 600), rnd(2200, 3000), heavy ? 0.34 : 0.26, 'bandpass', 1.4, 0, 0.3);
  },
  /** Impact d’une arme sur la créature, selon sa matière. */
  hit(s = 1) {
    const m = this.mat;
    // Coup sourd commun, puis la matière.
    if (this.p('punch', 0.45 * s, 0.75, { send: 0.3 })) {
      if (m === 'flesh') {
        this.p('flesh', 0.85 * s, 0.85, { send: 0.35 });
        this.p('gore', 0.4 * s, rnd(1, 1.2), { send: 0.3, delay: 0.02 });
      } else if (m === 'bone') {
        this.p('bone', 0.8 * s, rnd(0.95, 1.1), { send: 0.4 });
        this.p('flesh', 0.35 * s, 0.9);
      } else {
        this.p('metal', 0.75 * s, 0.85, { send: 0.5 });
        this.p('plate', 0.5 * s, 0.8, { send: 0.4 });
      }
      return;
    }
    this.o(0.26, 140, 40, 0.75 * s, 'sine', 0, 0.5);
    this.n(0.14, 1600, 200, 0.6 * s, 'lowpass');
  },
  /** Le héros encaisse : choc sur l’armure et cri. */
  hurt(s = 1) {
    this.p('plate', 0.5 * s, 0.75, { send: 0.4 });
    this.p('punch', 0.5 * s, 0.7);
    this.p('hurt', 0.55 * s, rnd(0.92, 1.02), { send: 0.3, delay: 0.03 });
  },
  /** Fer contre fer (parade). */
  clang(s = 1) {
    if (this.p('clash', 0.85 * s, rnd(0.9, 1.05), { send: 0.7 })) {
      if (s >= 1) this.p('scrape', 0.3, 1.1, { send: 0.5, delay: 0.08 });
      return;
    }
    const base = rnd(0.95, 1.06);
    for (const f of [523, 811, 1370, 2190, 3310]) this.o(0.5 + Math.random() * 0.5, f * base * 1.01, f * base, 0.09 * s, 'triangle', 0, 1.2);
  },
  /** Grognement selon la voix de la créature. */
  growl(pitch = 1) {
    const r = 0.85 + 0.15 * pitch;
    const v = this.voice;
    if (v === 'skeleton') {
      this.p('troll', 0.45, 1.35 * r, { send: 0.6 });
      this.rattle(0.6);
    } else if (v === 'jailer') this.p('ogre', 0.6, 0.85 * r, { send: 0.5 });
    else if (v === 'king') this.p('giant', 0.65, 0.85 * r, { send: 0.8 });
    else if (!this.p('ghoul', 0.55, 1.05 * r, { send: 0.6 })) this.n(0.6, 420, 170, 0.3, 'bandpass', 3);
  },
  scream(pitch = 1) {
    const r = 0.85 + 0.15 * pitch;
    const v = this.voice;
    if (v === 'skeleton') {
      this.p('trollcry', 0.5, 1.3 * r, { send: 0.8 });
      this.rattle(1);
    } else if (v === 'jailer') this.p('ogrecry', 0.65, 0.8 * r, { send: 0.7 });
    else if (v === 'king') {
      this.p('giantcry', 0.7, 0.8 * r, { send: 1 });
      this.p('boom', 0.35, 0.8, { send: 1 });
    } else if (!this.p('ghoulcry', 0.6, 1 * r, { send: 0.8 })) this.n(1.2, 2400, 700, 0.3, 'bandpass', 2.5);
  },
  /** Mort d’une créature. */
  foeDeath() {
    const v = this.voice;
    if (v === 'jailer') this.p('ogredeath', 0.7, 0.85, { send: 0.7 });
    else if (v === 'king') this.p('giantdeath', 0.8, 0.85, { send: 1 });
    else if (v === 'skeleton') {
      this.p('bone', 0.7, 0.8, { send: 0.6 });
      this.p('trollcry', 0.35, 0.9, { send: 0.8, delay: 0.1 });
    } else this.p('ghoulcry', 0.55, 0.7, { send: 0.9 });
  },
  rattle(s = 1) {
    if (this.p('bone', 0.25 * s, rnd(1.5, 1.8), { send: 0.5 })) return;
    for (let i = 0; i < 7; i++) this.n(0.04, rnd(2200, 3200), 1500, 0.18 * s, 'bandpass', 5, i * rnd(0.04, 0.07), 0.6);
  },
  chains(s = 0.1) {
    this.p('chains', Math.min(0.6, s * 3), rnd(0.9, 1.1), { send: 0.8 });
  },
  perfect() {
    this.p('bell', 0.3, rnd(1.1, 1.25), { send: 1 });
    this.o(1.1, 1866, 1860, 0.03, 'sine', 0, 1.2);
  },
  /** Grand coup final, entrée du roi. */
  boom(v = 0.6) {
    this.p('boom', v, 0.9, { send: 1 });
  },
  /** Choc sourd au sol (corps qui tombe, masse qui s’abat). */
  thud(s = 1) {
    if (this.p('land', 0.6 * s, 0.6, { send: 0.5 })) this.p('punch', 0.5 * s, 0.55, { send: 0.5 });
    else this.o(0.26, 140, 40, 0.6 * s, 'sine', 0, 0.5);
  },
  /** Pas sur la pierre, avec cliquetis d’armure en courant. */
  step(run = false) {
    if (this.p(run ? 'run' : 'step', run ? 0.32 : 0.26, 0.85, { send: 0.25, jitter: 0.08 })) {
      if (run && Math.random() < 0.35) this.p('gear', 0.1, 1, { send: 0.1 });
      return;
    }
    this.o(0.06, rnd(90, 120), 50, 0.12, 'sine', 0, 0.3);
  },
  heart() {
    this.o(0.22, 62, 38, 0.55, 'sine', 0, 0.2);
    this.o(0.2, 58, 36, 0.4, 'sine', 0.22, 0.2);
  },
  miss() {
    if (!this.p('whoosh', 0.3, 1.2)) this.n(0.1, 300, 200, 0.2);
  },
  /** Porte qu’on pousse en entrant dans une salle. */
  door() {
    // Discret : on passe des portes sans arrêt.
    this.p('door', 0.16, rnd(0.8, 0.9), { send: 0.35 });
  },
  /** Grille de l'escalier qui se lève (gardien vaincu) : chaînes, fer, pierre. */
  gate() {
    this.chains(0.25);
    this.p('creak', 0.5, 0.7, { send: 0.8, delay: 0.25 });
    this.thud(1);
  },
  chest() {
    this.p('unlock', 0.45, 0.9, { send: 0.5 });
    this.p('creak', 0.35, 1.25, { send: 0.6, delay: 0.35 });
    this.p('case', 0.4, 0.8, { delay: 0.3 });
  },
  coin() {
    this.p('coin', 0.4, rnd(0.95, 1.1), { send: 0.4 });
  },
  forge() {
    if (!this.p('anvil', 0.7, rnd(0.95, 1.05), { send: 0.4 })) this.clang(1.2);
    this.n(0.8, 3000, 800, 0.05, 'highpass', 1, 0.15); // vapeur
  },
  holy() {
    this.p('spell', 0.45, 0.9, { send: 0.9 });
  },
  death() {
    this.p('herodeath', 0.65, 0.95, { send: 0.8 });
    this.p('defeat', 0.45, 0.9, { send: 0.6, delay: 1.2, jitter: 0 });
    this.o(2.5, 80, 30, 0.4, 'sine', 0, 1.5);
  },
  victory() {
    if (!this.p('victory', 0.4, 0.9, { send: 0.7, jitter: 0 })) for (const [f, d] of [[293.7, 0], [370, 0.2], [440, 0.4], [587.3, 0.7]]) this.o(1.8, f, f, 0.07, 'triangle', d, 1.5);
  },
  ui() {
    if (!this.p('ui', 0.35, 1, { send: 0, jitter: 0.03 })) this.o(0.06, 900, 700, 0.05, 'triangle', 0, 0);
  },
};
