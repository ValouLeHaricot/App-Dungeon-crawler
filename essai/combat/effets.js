// Effets pixel de l'écran de combat : étincelles, sang (gerbe et taches au sol), poussière, chiffres de
// dégâts, anneau de timing sur la cible, traînée d'arme, onde au sol, éclat, marque de cible. Tout est
// en pixels du monde (un effet zoomé grossit avec la caméra, en blocs nets), aux couleurs de la palette,
// non éclairé (les étincelles et les chiffres brillent ; le sang au sol est sombre de lui-même).
// D'après les effets de La Crypte (src/render/fx.js), redessinés en pixels.
// Chiffres et flèches sont en gros pixels (BIG), à l'échelle des personnages.
import * as THREE from 'three';
import { FLATNESS } from './arene.js';

// Couleurs de la palette (assets/palette.json).
export const C = {
  ink: '#03030b', dark: '#15141f', blood: '#72201a', bloodLit: '#95291e', bloodDark: '#441a15',
  bone: '#d6bba6', boneDim: '#a48f8e', spark: '#f9e3a4', sparkHot: '#faf4de', ember: '#f29936',
  orange: '#c86b2b', dust: '#80675f', dustLit: '#95807f', holy: '#f9e3a4', grey: '#a48f8e',
};

// Police pixel 5 × 7 (chiffres de dégâts, « Paré », « Esquivé »).
const FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  a: ['00000', '00000', '01110', '00001', '01111', '10001', '01111'],
  r: ['00000', '00000', '10110', '11001', '10000', '10000', '10000'],
  'é': ['00010', '00100', '01110', '10001', '11111', '10000', '01110'],
  s: ['00000', '00000', '01111', '10000', '01110', '00001', '11110'],
  q: ['00000', '00000', '01111', '10001', '01111', '00001', '00001'],
  u: ['00000', '00000', '10001', '10001', '10001', '10011', '01101'],
  i: ['00100', '00000', '01100', '00100', '00100', '00100', '01110'],
  v: ['00000', '00000', '10001', '10001', '10001', '01010', '00100'],
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
};

const BIG = 2;                    // pixels du monde par pixel de dessin

/** Le même canvas, chaque pixel en bloc de BIG × BIG. */
function enlarged(cv) {
  const out = document.createElement('canvas');
  out.width = cv.width * BIG; out.height = cv.height * BIG;
  const g = out.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(cv, 0, 0, out.width, out.height);
  return out;
}

/** Dessine `text` en police pixel, contour 1 px (la couleur la plus sombre, sauf `outline`) ; renvoie un canvas. */
export function pixelText(text, color, outline = C.ink) {
  const glyphs = [...String(text)].map(ch => FONT[ch] ?? FONT[' ']);
  const w = glyphs.reduce((s, g) => s + g[0].length + 1, 1) + 1, h = 7 + 2;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  const on = [];
  let x = 1;
  for (const gl of glyphs) {
    gl.forEach((row, y) => [...row].forEach((b, i) => b === '1' && on.push([x + i, y + 1])));
    x += gl[0].length + 1;
  }
  g.fillStyle = outline;
  for (const [px, py] of on) g.fillRect(px - 1, py - 1, 3, 3);
  g.fillStyle = color;
  for (const [px, py] of on) g.fillRect(px, py, 1, 1);
  return cv;
}

/** Ellipse en pixels (contour d'épaisseur `t`), vue en raccourci si `flat` (au sol). */
function ringCanvas(r, color, { flat = false, t = 1 } = {}) {
  const ry = flat ? Math.max(1, Math.round(r * FLATNESS)) : r;
  const w = 2 * r + 3, h = 2 * ry + 3;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.fillStyle = color;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x + 0.5 - w / 2) / (r + 0.5), dy = (y + 0.5 - h / 2) / (ry + 0.5);
      const d = Math.hypot(dx, dy);
      if (d <= 1 && d >= 1 - t / Math.max(1, Math.min(r, ry) + 0.5)) g.fillRect(x, y, 1, 1);
    }
  }
  return cv;
}

// Flèche de geste (pointe à droite), tournée selon le geste.
const ARROW = ['0001000', '0001100', '1111110', '1111111', '1111110', '0001100', '0001000'];
function arrowCanvas(g, color) {
  const cv = document.createElement('canvas');
  cv.width = 9; cv.height = 9;
  const c = cv.getContext('2d');
  const rot = { right: 0, down: 1, left: 2, up: 3 }[g] ?? 0;
  const put = (x, y, col) => {
    let [u, v] = [x - 3, y - 3];
    for (let i = 0; i < rot; i++) [u, v] = [-v, u];
    c.fillStyle = col;
    c.fillRect(u + 4, v + 4, 1, 1);
  };
  ARROW.forEach((row, y) => [...row].forEach((b, x) => b === '1' && put(x, y, color)));
  return cv;
}

// Marque de cible : chevron vers le bas.
const MARK = ['1111111', '0111110', '0011100', '0001000'];
function markCanvas() {
  // Pixels doublés : lisible au plan large (zoom 1).
  const cv = document.createElement('canvas');
  cv.width = 16; cv.height = 10;
  const c = cv.getContext('2d');
  const on = [];
  MARK.forEach((row, y) => [...row].forEach((b, x) => b === '1' && on.push([2 * x + 1, 2 * y + 1])));
  c.fillStyle = C.ink;
  for (const [x, y] of on) c.fillRect(x - 1, y - 1, 4, 4);
  c.fillStyle = C.ember;
  for (const [x, y] of on) c.fillRect(x, y, 2, 2);
  return cv;
}

function canvasTexture(cv) {
  const t = new THREE.CanvasTexture(cv);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

const QUAD = new THREE.PlaneGeometry(1, 1);

/** Image plate (canvas) posée en pixels du monde, centre au pixel entier. */
class Flat {
  constructor(parent, order) {
    this.mat = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.5, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Mesh(QUAD, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }
  set(tex) {
    if (this.mat.map === tex) return;
    this.mat.map = tex;
    this.mat.needsUpdate = true;
    this.mesh.scale.set(tex.image.width, tex.image.height, 1);
  }
  at(x, y, opacity = 1) {
    const { width: w, height: h } = this.mat.map.image;
    // Coin haut-gauche entier : un texel = un pixel du monde.
    const x0 = Math.round(x - w / 2), y0 = Math.round(y - h / 2);
    this.mesh.position.set(x0 + w / 2, -(y0 + h / 2), 0);
    this.mat.opacity = opacity;
    this.mesh.visible = true;
  }
  hide() { this.mesh.visible = false; }
  dispose() { this.mesh.parent?.remove(this.mesh); this.mat.dispose(); }
}

const SPREAD = 1.25;              // gerbes : vitesse et gravité
const MAX_PARTICLES = 700, MAX_DECALS = 240;

export class Effects {
  /**
   * @param {THREE.Scene} scene
   * @param {{ floorOrder: number, topOrder: number, span?: () => { left: number, right: number, top: number }, random?: () => number }} opts
   *   ordres de dessin : juste après le sol (taches de sang), par-dessus tout (le reste) ; `span` : bords du monde à
   *   l'écran, sous la barre du monstre ; un chiffre ou un mot ne les dépasse pas.
   */
  constructor(scene, { floorOrder, topOrder, span = () => ({ left: -Infinity, right: Infinity, top: -Infinity }), random = Math.random }) {
    this.scene = scene;
    this.random = random;
    this.span = span;
    this.topOrder = topOrder;
    const make = (max, order) => {
      const m = new THREE.InstancedMesh(QUAD, new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, transparent: true }), max);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
      m.frustumCulled = false;
      m.renderOrder = order;
      m.count = 0;
      scene.add(m);
      return m;
    };
    this.points = make(MAX_PARTICLES, topOrder + 1);
    this.stains = make(MAX_DECALS, floorOrder);
    this.particles = [];
    this.decals = [];
    this.labels = [];
    this.shapes = [];
    this.textures = new Map();
    this.ring = { flat: new Flat(scene, topOrder + 3), outer: new Flat(scene, topOrder + 4), icon: new Flat(scene, topOrder + 5), cue: null, res: null, resT: 0, at: null };
    this.marker = { flat: new Flat(scene, topOrder + 2), at: null, t: 0 };
    this.trail = { on: false, at: null, last: null };
    this.time = 0;
    this.m4 = new THREE.Matrix4();
    this.col = new THREE.Color();
  }

  tex(key, draw) {
    if (!this.textures.has(key)) this.textures.set(key, canvasTexture(draw()));
    return this.textures.get(key);
  }

  /** Gerbe de pixels en (x, y) : `n`, couleurs, vitesse (px/s), montée, gravité, durée, sol (y où ils se posent). */
  burst(x, y, { n = 10, colors = [C.spark], speed = 60, up = 0.5, gravity = 260, life = 0.5, floor = null, size = 1, stain = 0 }) {
    const r = this.random;
    for (let i = 0; i < n && this.particles.length < MAX_PARTICLES; i++) {
      const a = r() * Math.PI * 2, s = speed * SPREAD * (0.35 + 0.65 * r());
      this.particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.6 - speed * SPREAD * up * r(), g: gravity * SPREAD,
        life: life * (0.6 + 0.6 * r()), age: 0, color: colors[Math.floor(r() * colors.length)],
        size: r() < 0.4 ? size + 1 : r() < 0.7 ? 2 : 1, floor, stain,
      });
    }
  }

  /** Tache de sang au sol (reste jusqu'à la fin du combat). */
  splat(x, y, k = 1) {
    const r = this.random;
    const n = Math.round(6 + 10 * k);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * (5 + 6 * k);
      this.stain(x + Math.cos(a) * d, y + Math.sin(a) * d * FLATNESS, r() < 0.5 ? C.bloodDark : C.blood, r() < 0.3 ? 2 : 1);
    }
  }

  stain(x, y, color, size = 1) {
    if (this.decals.length >= MAX_DECALS) this.decals.shift();
    this.decals.push({ x: Math.round(x), y: Math.round(y), color, size });
  }

  /** Chiffre de dégâts ou mot (« Paré ») qui monte au-dessus de (x, y). */
  text(x, y, text, color, outline = C.ink) {
    const tex = this.tex(`t:${text}:${color}:${outline}`, () => enlarged(pixelText(text, color, outline)));
    const f = new Flat(this.scene, this.topOrder + 6);
    f.set(tex);
    const r = this.random;
    this.labels.push({ f, x: x + (r() - 0.5) * 16, y, age: 0, life: 0.95 });
  }

  /** Onde (ellipse au sol si `flat`) ou éclat (cercle plein qui grandit) en (x, y). */
  wave(x, y, { r = 24, color = C.spark, flat = true, life = 0.35 } = {}) {
    this.shapes.push({ x, y, r, color, flat, life, age: 0, f: new Flat(this.scene, this.topOrder + (flat ? 0 : 7)) });
  }

  /** Éclat en étoile (parade, coup final). */
  flare(x, y, k = 1) {
    const n = Math.round(10 * k);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      for (let d = 1; d < 9 + 8 * k; d++) {
        this.particles.push({ x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, vx: 0, vy: 0, g: 0, life: 0.12 + 0.02 * d, age: 0, color: d < 4 ? C.sparkHot : C.spark, size: 2, floor: null });
      }
    }
    this.burst(x, y, { n, colors: [C.sparkHot, C.spark], speed: 40 * k, up: 0, gravity: 0, life: 0.18 });
  }

  /** Traits d'impact rayonnants (coup reçu, parade). */
  impact(x, y, k = 1) {
    const r = this.random;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + r() * 0.3;
      for (let d = 9; d < 16 + 13 * k; d += 1) {
        this.particles.push({ x: x + Math.cos(a) * d, y: y + Math.sin(a) * d * 0.7, vx: Math.cos(a) * 30, vy: Math.sin(a) * 20, g: 0, life: 0.08 + 0.006 * (d - 9), age: 0, color: C.sparkHot, size: d < 16 ? 2 : 1, floor: null });
      }
    }
  }

  /** Traînée d'arme, tant qu'elle est allumée : pixels clairs sur le chemin de la pointe. `at` : () => { tip, center }. */
  setTrail(on, at) {
    if (on !== this.trail.on) this.trail.last = null;
    this.trail.on = on;
    this.trail.at = at;
  }

  /** Anneau de timing sur la cible (`cue` du moteur) ; `at` : () => point du monde (poitrine de la cible). */
  setRing(cue, at) {
    this.ring.cue = cue;
    this.ring.at = at;
    this.ring.res = null;
    if (!cue) for (const k of ['flat', 'outer', 'icon']) this.ring[k].hide();
  }

  ringResult(res) {
    this.ring.res = res;
    this.ring.resT = 0;
  }

  /** Marque de la créature visée (groupe) ; null : aucune. */
  setMarker(at) { this.marker.at = at; if (!at) this.marker.flat.hide(); }

  update(dt) {
    this.time += dt;
    // Particules.
    for (const p of this.particles) {
      p.age += dt;
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.floor !== null && p.y >= p.floor && p.vy > 0) {
        if (p.stain && this.random() < p.stain) this.stain(p.x, p.floor, C.blood, 1);
        p.y = p.floor; p.vy *= -0.2; p.vx *= 0.4; p.g = 0; p.vy = 0;
      }
    }
    this.particles = this.particles.filter(p => p.age < p.life);
    // Traînée d'arme : quand l'image change, un arc autour du chevalier relie la pointe d'avant à la nouvelle.
    const tr = this.trail;
    if (tr.on && tr.at) {
      const { tip, center: c } = tr.at(), from = tr.last;
      if (tip && from && (tip.x !== from.x || tip.y !== from.y)) {
        const [a, b] = [from, tip].map(p => ({ r: Math.hypot(p.x - c.x, p.y - c.y), t: Math.atan2(p.y - c.y, p.x - c.x) }));
        const turn = Math.atan2(Math.sin(b.t - a.t), Math.cos(b.t - a.t)), n = Math.min(40, Math.ceil(Math.hypot(tip.x - from.x, tip.y - from.y) / 3));
        for (let i = 0; i <= n; i++) {
          const k = i / Math.max(1, n), t = a.t + turn * k, r = a.r + (b.r - a.r) * k;
          this.particles.push({ x: c.x + Math.cos(t) * r, y: c.y + Math.sin(t) * r, vx: 0, vy: 0, g: 0, life: 0.05 + 0.1 * k, age: 0, color: k > 0.6 ? C.sparkHot : C.boneDim, size: k > 0.4 ? 2 : 1, floor: null });
        }
      }
      tr.last = tip;
    }
    // Chiffres.
    const { left, right, top } = this.span();
    for (const l of this.labels) {
      l.age += dt;
      const k = l.age / l.life;
      const { width, height } = l.f.mat.map.image, half = width / 2 + 1;
      l.f.at(Math.min(Math.max(l.x, left + half), right - half), Math.max(top + height / 2, l.y - 8 - 30 * (1 - (1 - k) ** 2)), 1);
      if (l.age > l.life) l.f.dispose();
    }
    this.labels = this.labels.filter(l => l.age <= l.life);
    // Ondes.
    for (const s of this.shapes) {
      s.age += dt;
      const k = Math.min(1, s.age / s.life);
      const r = Math.max(2, Math.round(s.r * (0.3 + 0.7 * k)));
      s.f.set(this.tex(`w:${r}:${s.color}:${s.flat}`, () => ringCanvas(r, s.color, { flat: s.flat, t: 2 })));
      s.f.at(s.x, s.y);
      if (s.age > s.life) s.f.dispose();
    }
    this.shapes = this.shapes.filter(s => s.age <= s.life);
    this.updateRing(dt);
    // Marque de cible : chevron qui monte et descend d'un pixel au-dessus de la tête.
    const m = this.marker;
    if (m.at) {
      m.t += dt;
      const p = m.at();
      m.flat.set(this.tex('mark', markCanvas));
      m.flat.at(p.x, p.y - 6 + (Math.floor(m.t * 3) % 2));
    }
    this.flush();
  }

  updateRing(dt) {
    const rg = this.ring, cue = rg.cue;
    if (!cue || !rg.at) return;
    const p = rg.at();
    const foe = cue.kind === 'foe';
    const RIN = 16;
    // L'anneau extérieur se resserre jusqu'à l'anneau de la cible à l'instant idéal (La Crypte :
    // échelle max(0,8 ; 1 + 1,9 k), k = temps restant / délai).
    const k = cue.T > 0 ? (cue.T - cue.t) / cue.T : 0;
    const r = Math.max(Math.round(RIN * 0.8), Math.round(RIN * (1 + Math.max(0, k) * 1.9)));
    let color = foe ? C.ember : C.spark;
    if (rg.res) {
      rg.resT += dt;
      color = rg.res === 'perfect' ? C.sparkHot : rg.res === 'good' ? C.bone : C.bloodLit;
    }
    rg.flat.set(this.tex(`r:${RIN}:${color}:2`, () => ringCanvas(RIN, color, { t: 3 })));
    rg.flat.at(p.x, p.y);
    if (!rg.res && k > -0.3) {
      rg.outer.set(this.tex(`r:${r}:${color}:1`, () => ringCanvas(r, color, { t: 2 })));
      rg.outer.at(p.x, p.y);
    } else rg.outer.hide();
    if (cue.g !== 'tap') {
      rg.icon.set(this.tex(`a:${cue.g}:${color}`, () => enlarged(arrowCanvas(cue.g, color))));
      rg.icon.at(p.x, p.y);
    } else rg.icon.hide();
  }

  flush() {
    const write = (mesh, list, pos) => {
      mesh.count = list.length;
      list.forEach((p, i) => {
        const s = p.size ?? 1;
        const [x, y] = pos(p);
        this.m4.makeScale(s, s, 1).setPosition(Math.round(x) + s / 2, -(Math.round(y) + s / 2), 0);
        mesh.setMatrixAt(i, this.m4);
        mesh.setColorAt(i, this.col.setStyle(p.color, THREE.LinearSRGBColorSpace));   // palette telle quelle (sortie linéaire)
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    write(this.points, this.particles, p => [p.x, p.y]);
    write(this.stains, this.decals, p => [p.x, p.y]);
  }

  /** Nombre d'éléments affichés (vérification). */
  get counts() {
    return { particles: this.particles.length, decals: this.decals.length, labels: this.labels.length, ring: !!this.ring.cue, marker: !!this.marker.at };
  }

  dispose() {
    for (const l of this.labels) l.f.dispose();
    for (const s of this.shapes) s.f.dispose();
    for (const k of ['flat', 'outer', 'icon']) this.ring[k].dispose();
    this.marker.flat.dispose();
    for (const m of [this.points, this.stains]) { this.scene.remove(m); m.material.dispose(); m.dispose(); }
    for (const t of this.textures.values()) t.dispose();
  }
}
