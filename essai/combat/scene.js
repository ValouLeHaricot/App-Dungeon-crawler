// Écran de combat pixel art : le décor peint de l'étage (arene.js), le chevalier et 1 à 3 créatures en sprites, la
// caméra 2D (camera.js), les effets pixel (effets.js), l'interface (interface.js) et les bruitages de
// La Crypte (sons/audio.js). Implémente l'interface `Scene` que pilote le moteur (moteur.js).
//
// Temps : le moteur renvoie à chaque image le pas ralenti (ralenti des coups parfaits) ; animations,
// déplacements et effets avancent de ce pas ; la caméra, les torches et les messages au temps réel.
import * as THREE from 'three';
import { HeroLayers } from '../hero.js';
import { GAME, topLeftFor } from '../iso.js';
import {
  Sprite, loadTexture, makeLightUniforms, makePost, torchFlicker, DK, QUAD, TORCH, MAX_LIGHTS,
} from '../rendu.js';
import { loadJSON, prefetch } from '../chargement.js';
import { textureBytes, MAX_TEXTURE_SIDE, slotOf } from '../memoire.js';
import { Camera, shotTarget, NAMEPLATE } from './camera.js';
import { Effects, C } from './effets.js';
import { CombatUI } from './interface.js';
import { Gestures } from './gestes.js';
import { Combat } from './moteur.js';
import {
  backdropFor, PLAIN, SHADOW, BODY, METER, TORCHLIGHT, FILL, BLADE, DODGE, toWorld, homeOf, gazeOf, frontOf, asideFor, entranceOf,
} from './arene.js';
import { sfx } from '../sons/audio.js';
import { STYLES, styleOf, statsFor, strikesFrom } from './styles.js';
import { makeRng } from '../regles/util.js';
import { ENEMIES } from '../regles/data.js';

const SHAKE_PX = 20;              // tremblement : pixels de jeu par unité de La Crypte
const LOOPS = new Set(['idle', 'walk', 'run']);
// Éclairage des personnages, accordé au décor peint : une ambiance chaude, la lueur de chaque torche peinte qui descend
// sur le sol devant elle (`y` : hauteur dans l'image, rayon, intensité), et une lumière d'appoint sur le chevalier : il
// montre son dos à la lumière cuite de face et se tient le plus loin des torches ; sans elle il paraît plus sombre que
// les créatures (arene.js : TORCHLIGHT, FILL). L'image, elle, porte déjà sa lumière : elle est montrée telle quelle.
const AMBIENT = new THREE.Color(0.92, 0.88, 0.82);
const HALO = { r: 8 * DK, k: 0.32 };   // halo discret autour des flammes peintes (rayon, intensité)
const BACKDROP_WAIT = 500;        // ms : tout le reste prêt, le décor en retard n'est plus attendu ; il viendra en cours de combat
const GUARD_LOWERED = 0.35;       // s : levée de la garde (premières images de `block`)
const ASIDE_TIME = 0.3;           // s : un monstre s'écarte devant le chevalier, et revient
const GLOW_RADIUS = 2.5;          // yeux de la goule : pixels de flamme émissifs autour de chaque point
const NUM_COLOR = { perfect: C.spark, good: C.bone, miss: C.boneDim, heal: C.sparkHot, poison: C.orange };
const sizeOf = id => (ENEMIES[id]?.boss ? 1.3 : id === 'jailer' ? 1.18 : 1);   // La Crypte

/** Ombre de contact : ellipse au sol en pixels, plus dense au milieu. */
function shadowTexture() {
  const { rx, ry } = SHADOW, cv = document.createElement('canvas');
  cv.width = 2 * rx; cv.height = 2 * ry;
  const g = cv.getContext('2d');
  for (let y = 0; y < cv.height; y++) {
    for (let x = 0; x < cv.width; x++) {
      const d = Math.hypot((x + 0.5 - rx) / rx, (y + 0.5 - ry) / ry);
      if (d > 1) continue;
      g.fillStyle = `rgba(3, 3, 11, ${d > 0.72 ? 0.3 : 0.55})`;
      g.fillRect(x, y, 1, 1);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}

/** Image plate non éclairée (décor, ombres), en pixels du monde. */
function flatMesh(map, w, h, transparent) {
  const mesh = new THREE.Mesh(QUAD, new THREE.MeshBasicMaterial({ map, transparent, depthTest: false, depthWrite: false }));
  mesh.frustumCulled = false;
  mesh.scale.set(w, h, 1);
  return mesh;
}

/** Demande d'avance le décor de combat de l'étage (compressé : rien sur le GPU). Ne rejette jamais. */
export async function prefetchBackdrop(floorIndex) {
  await prefetch('fonds/index.json', { priority: 'low' });
  const index = await loadJSON('fonds/index.json').catch(() => null);
  const file = index?.[backdropFor(floorIndex, index)]?.file;
  if (file) await prefetch(`fonds/${file}`, { priority: 'low' });
}

/** Un acteur : planche(s) composée(s) par HeroLayers, posée comme un sprite éclairé. */
class Actor {
  constructor(key, id, layers, lightUniforms, home) {
    this.key = key;
    this.id = id;
    this.layers = layers;
    this.dir = layers.meta.anims.idle.rects.findIndex(frames => frames?.length);   // la planche n'a qu'une direction
    this.sprite = new Sprite(layers.texture, layers.cell.w, layers.cell.h, lightUniforms);
    this.home = { ...home };
    this.pos = { ...home };
    this.size = key === 'hero' ? 1 : sizeOf(id);
    this.clip = 'idle';
    this.t = 0;
    this.speed = 1;
    this.tween = null;
    this.lift = 0;                              // saut : hauteur (pixels du monde)
    this.kick = { x: 0, y: 0, vx: 0, vy: 0 };   // impulsion (ressort, La Crypte `imp`)
    this.side = { x: 0, y: 0, to: { x: 0, y: 0 } };   // esquive
    this.tint = { color: new THREE.Color(), a: 0 };
    // Hauteur du sprite au repos (du sol au haut de la tête), pour les points d'impact et la caméra.
    const idle = layers.meta.anims.idle.rects[this.dir].filter(r => r[2] > 0);
    this.h = Math.round(layers.anchor.y - Math.min(...idle.map(r => r[5])));
    this.w = Math.round(Math.max(...idle.map(r => r[2])) * 0.8);
    this.cry = this.has('scream') ? this.extent('scream') : null;
    this.face = gazeOf(key);
  }

  /**
   * Pointe de l'arme et milieu du corps dans l'image courante (pixels du monde). La pointe est le coin de l'image de l'arme
   * le plus loin du corps, tel qu'il est à cet instant (debout, accroupi, en l'air) ; null si l'arme est cachée.
   */
  get swing() {
    const { state, frame, layers, anchor } = this.layers, f = this.feet;
    const box = name => {
      const [, , w, h, ox, oy] = layers[name]?.meta.anims[state.name]?.rects[state.dir][frame] ?? [0, 0, 0, 0, 0, 0];
      return w ? { x: f.x - anchor.x + ox, y: f.y - this.lift - anchor.y + oy, w, h } : null;
    };
    const weapon = box(Object.keys(layers).find(n => n !== 'corps' && slotOf(n) === 'epee')), body = box('corps');
    const center = body ? { x: body.x + body.w / 2, y: body.y + body.h / 2 } : this.bone('Spine02');
    if (!weapon) return { tip: null, center };
    const { x, y, w, h } = weapon, away = p => Math.hypot(p.x - center.x, p.y - center.y);
    const tip = [{ x, y }, { x: x + w, y }, { x, y: y + h }, { x: x + w, y: y + h }].reduce((p, q) => (away(q) > away(p) ? q : p));
    return { tip, center };
  }

  /** Place que prend `clip`, toutes images confondues, depuis les pieds (corps seul). */
  extent(clip) {
    const { layers: { meta, anchor } } = this, r = meta.anims[clip].rects[this.dir].filter(q => q[2] > 0);
    return {
      x0: Math.min(...r.map(q => q[4])) - anchor.x, x1: Math.max(...r.map(q => q[4] + q[2])) - anchor.x,
      y0: Math.min(...r.map(q => q[5])) - anchor.y, y1: Math.max(...r.map(q => q[5] + q[3])) - anchor.y,
    };
  }

  has(clip) { return !!this.layers.meta.anims[clip]; }

  play(clip, { from, speed = 1 } = {}) {
    if (clip === 'stand') clip = 'idle';
    if (!this.has(clip)) clip = 'idle';
    if (clip !== this.clip) this.t = from ?? 0;
    else if (from !== undefined) this.t = from;
    this.clip = clip;
    this.speed = speed;
  }

  moveTo(to, dur, height = 0) {
    if (dur <= 0) {
      this.pos = { ...to };
      this.tween = null;
      this.lift = 0;
      return;
    }
    this.tween = { from: { ...this.pos }, to: { ...to }, dur, t: 0, height };
  }

  /** À terre : la chute est finie. */
  get down() {
    return (this.clip === 'death' || this.clip === 'knock') && this.layers.frame === this.layers.meta.anims[this.clip].frames - 1;
  }

  /** Point du monde (pixels) : pieds, avec saut, impulsion et esquive. */
  get feet() {
    const s = toWorld(this.pos);
    return { x: s.x + this.kick.x + this.side.x, y: s.y + this.kick.y + this.side.y };
  }

  /** Point du corps : `Head`, `Spine02` (poitrine) ou les pieds. */
  bone(name) {
    const f = this.feet;
    return { x: f.x, y: f.y - this.lift - this.h * (BODY[name] ?? 0) };
  }

  update(dt) {
    this.t += dt * this.speed;
    if (this.speed < 0 && this.t <= 0) this.play('idle', { from: 0 });
    const tw = this.tween;
    if (tw) {
      tw.t += dt;
      const k = Math.min(1, tw.t / tw.dur);
      this.pos = { gx: tw.from.gx + (tw.to.gx - tw.from.gx) * k, gy: tw.from.gy + (tw.to.gy - tw.from.gy) * k };
      this.lift = tw.height * 4 * k * (1 - k);
      if (k >= 1) {
        this.tween = null;
        this.lift = 0;
        if (this.clip === tw.stepping) this.play('idle');
      }
    }
    // Ressort de l'impulsion, esquive vers sa cible, teinte qui retombe.
    const kk = this.kick;
    kk.vx += (-120 * kk.x - 14 * kk.vx) * dt;
    kk.vy += (-120 * kk.y - 14 * kk.vy) * dt;
    kk.x += kk.vx * dt;
    kk.y += kk.vy * dt;
    const sd = this.side, r = 1 - Math.exp(-dt * 22);
    sd.x += (sd.to.x - sd.x) * r;
    sd.y += (sd.to.y - sd.y) * r;
    this.tint.a *= Math.exp(-dt * 9);
    if (this.tint.a < 0.05) this.tint.a = 0;
  }

  /** Impulsion de La Crypte [avant, haut, côté] (unités de La Crypte). */
  impulse(v) {
    const s = 3;   // pixels/s par unité
    this.kick.vx += (this.face.x * v[0] - this.face.y * v[2]) * s;
    this.kick.vy += (this.face.y * v[0] + this.face.x * v[2]) * s - v[1] * s * 0.5;
  }

  flashTint(hex, a) {
    this.tint.color.setStyle(hex, THREE.LinearSRGBColorSpace);
    this.tint.a = Math.max(this.tint.a, a);
  }

  draw() {
    const a = this.layers.meta.anims[this.clip];
    const loop = LOOPS.has(this.clip) || a.loop;
    this.layers.state = { wanted: this.clip, name: this.clip, mode: loop ? 'loop' : 'once', dir: this.dir, t: Math.max(0, this.t) };
    this.layers.draw();
    // Yeux de la goule : points `glow` de l'image courante, émissifs (flammes de la palette).
    const spots = this.sprite.mesh.material.uniforms.spots.value;
    const glow = a.glow?.[this.dir]?.[this.layers.frame] ?? [];
    spots.forEach((v, i) => (glow[i] ? v.set(glow[i][0] + 0.5, glow[i][1] + 0.5, GLOW_RADIUS) : v.set(0, 0, 0)));
    const u = this.sprite.mesh.material.uniforms.tint.value;
    u.set(this.tint.color.r, this.tint.color.g, this.tint.color.b, Math.round(this.tint.a * 4) / 4);
    const f = this.feet;
    const at = topLeftFor({ x: f.x, y: f.y - this.lift }, this.layers.anchor, this.layers.cell.w);
    this.sprite.moveTo(at.x, at.y);
  }

  /** Boîte à l'écran du monde (pixels) pour viser au toucher. */
  contains(x, y) {
    const f = this.feet;
    return Math.abs(x - f.x) <= this.w / 2 + 6 && y <= f.y + 6 && y >= f.y - this.h - 6;
  }
}

/**
 * Écran de combat. `shared` : { renderer, gameTarget, layer (élément DOM de la couche de combat), view: () => disposition courante (main.js), present(postScene) }.
 * Renvoie { openBattle, frame(dt), active, debug }.
 */
export function makeBattleScreen({ renderer, gameTarget, layer, view, present }) {
  let battle = null;
  let opening = false;   // mise en place en cours (chargements)
  let halted = false;    // jeu arrêté pour de bon : la pause ne se lève plus

  async function load(base, name) {
    const [meta, texture] = await Promise.all([loadJSON(`${base}${name}.json`), loadTexture(`${base}${name}.png`, false)]);
    const { width, height } = texture.image;
    if (Math.max(width, height) > MAX_TEXTURE_SIDE) console.warn(`${base}${name} : ${width} × ${height} px dépasse ${MAX_TEXTURE_SIDE} px`);
    return { meta, texture };
  }

  /**
   * Ouvre un combat. `foes` : ids ou { id, elite, boss } (1 à 3) ; `hero` : { hp, skills, stats? } (stats
   * d'après la tenue `worn` sinon) ; `worn` : pièces portées, dont l'arme choisit les planches et les règles (styles.js).
   * `exit(result)` : attendu (promesse) une fois le combat fini, avant de fermer l'écran — l'écran de
   * combat reste dessiné pendant ce temps (écrans de fin, transition de sortie).
   * `floorIndex` : étage, qui choisit le décor ; `cycle` : donjons déjà vaincus (ennemis plus durs).
   * Options de test : `auto` (jeu automatique du moteur), `seed`.
   * Résout { won, hp, perfects, xp, gold } une fois l'écran de fin passé (onEnd aussi appelé).
   */
  async function openBattle({ foes, hero = {}, worn = [], onEnd = () => {}, exit = null, auto = null, seed = Date.now() % 1e9, floorIndex = 0, cycle = 0 }) {
    if (battle || opening) throw new Error('un combat est déjà ouvert');
    opening = true;
    const list = foes.slice(0, 3).map(f => (typeof f === 'string' ? { id: f } : f));
    const lightUniforms = { ...makeLightUniforms(), ambient: { value: AMBIENT } };
    const scene = new THREE.Scene();
    const camera3 = new THREE.OrthographicCamera(0, 1, 0, -1, -10, 10);
    const post = makePost(gameTarget, GAME, { vignette: 0 });
    // Tout ce que le combat crée, libéré à la fin — ou dès un échec de la mise en place (planche
    // introuvable, erreur du moteur…) : rien ne reste sur le GPU, la couche de combat se referme.
    let backdrop = null, closed = false;   // backdrop : { name, mesh, texture } une fois l'image arrivée
    const shadow = shadowTexture(), shadows = new Map();
    const species = new Map();
    const actors = {};
    let heroLayers = null, effects = null, ui = null, gestures = null, listening = null;
    function dispose() {
      closed = true;
      gestures?.disable();
      if (listening) {
        layer.removeEventListener('pointerdown', listening.onDown);
        layer.removeEventListener('pointerup', listening.onUp);
        document.removeEventListener('visibilitychange', listening.onVisibility);
        removeEventListener('pagehide', listening.onPageHide);
        removeEventListener('pageshow', listening.onPageShow);
      }
      effects?.dispose();
      ui?.clear();
      layer.hidden = true;
      for (const a of Object.values(actors)) {
        a.sprite.mesh.material.dispose();
        if (a.layers !== heroLayers) a.layers.dispose();
      }
      // Une pièce encore en chargement n'est plus voulue : à son arrivée, HeroLayers.ensure la libère
      // au lieu de l'ajouter (et de l'envoyer au GPU).
      heroLayers?.dispose();
      for (const sp of species.values()) sp.texture.dispose();   // planches chargées sans acteur (échec)
      for (const mesh of shadows.values()) mesh.material.dispose();
      shadow.dispose();
      backdrop?.mesh.material.dispose();
      backdrop?.texture.dispose();
      post.mesh.material.dispose();
      post.mesh.geometry.dispose();
    }
    try {

      // Décor peint de l'étage : s'il tarde ou se perd, le combat s'ouvre sur un fond uni ; il s'affiche en arrivant.
      let place = PLAIN;
      const paint = color => { scene.background = new THREE.Color().setStyle(color, THREE.LinearSRGBColorSpace); };
      paint(place.fill);
      const painted = (async () => {
        const index = await loadJSON('fonds/index.json'), name = backdropFor(floorIndex, index);
        const texture = await loadTexture(`fonds/${index[name].file}`);
        if (closed) { texture.dispose(); return; }
        place = index[name];
        paint(place.fill);
        const mesh = flatMesh(texture, place.w, place.h, false);
        mesh.position.set(place.w / 2, -place.h / 2, 0);
        mesh.renderOrder = -1;
        scene.add(mesh);
        backdrop = { name, mesh, texture };
      })().catch(err => console.warn(`décor de combat : ${err.message}`));

      // Planches : tenue de combat du chevalier, une planche par espèce de créature (partagée). Toutes demandées
      // ensemble ; une pièce perdue fait échouer setWorn, plus bas.
      const { combat: folder } = STYLES[styleOf(worn)];
      const pieces = new Map(worn.map(name => [name, load(folder, name)]));
      for (const piece of pieces.values()) piece.catch(() => {});
      const [heroIndex, heroCorps] = await Promise.all([
        loadJSON(`${folder}index.json`), load(folder, 'corps'),
        ...[...new Set(list.map(f => f.id))].map(async id => species.set(id, await load(`monstres/${id}/`, 'corps'))),
      ]);
      heroLayers = new HeroLayers(renderer, heroCorps, { names: heroIndex.calques, load: name => pieces.get(name) });
      await heroLayers.setWorn(worn);
      actors.hero = new Actor('hero', 'hero', heroLayers, lightUniforms, homeOf('hero', list.length));
      // Hauteur du coup final, arme comprise (gros plan).
      const leapClip = heroCorps.meta.coups.final.clip;
      actors.hero.leap = Math.max(...Object.values(heroLayers.layers).map(l => heroLayers.anchor.y
        - Math.min(...l.meta.anims[leapClip].rects[actors.hero.dir].filter(r => r[2] > 0).map(r => r[5]))));
      const foeActors = list.map((f, i) => {
        const layers = new HeroLayers(renderer, species.get(f.id), { names: ['corps'], load: () => Promise.reject(new Error('une seule planche')) });
        return new Actor(i, f.id, layers, lightUniforms, homeOf(i, list.length));
      });
      foeActors.forEach((a, i) => (actors[i] = a));
      for (const a of Object.values(actors)) {
        const mesh = flatMesh(shadow, 2 * Math.round(SHADOW.rx * a.size), 2 * Math.round(SHADOW.ry * a.size), true);
        mesh.renderOrder = 2;
        shadows.set(a, mesh);
        scene.add(mesh, a.sprite.mesh);
      }
      // Le chevalier entre en courant (le moteur le fait courir jusqu'à sa place).
      actors.hero.pos = entranceOf();
      await Promise.race([painted, new Promise(done => { setTimeout(done, BACKDROP_WAIT); })]);

      const floorOrder = 1;           // taches de sang : sur le décor, sous les ombres (2) et les acteurs
      effects = new Effects(scene, { floorOrder, topOrder: 1000, span: () => { const { x, y } = camera.topLeft, z = camera.zoom; return { left: x, right: x + GAME.w / z, top: y + NAMEPLATE / z }; } });
      ui = new CombatUI(layer, { onAct: id => combat?.act(id) });
      layer.hidden = false;

      let combat = null;
      const actor = k => actors[k];
      const box = a => ({ x: a.feet.x, y: a.feet.y, w: a.w, h: a.h, cry: a.cry, leap: a.leap });
      const crown = Math.min(...foeActors.map(a => toWorld(a.home).y - a.h));
      const shown = { get w() { return GAME.w; }, get h() { return GAME.h; }, get scale() { return view().scale; } };
      const camera = new Camera({
        view: shown,
        backdrop: PLAIN,              // mêmes mesures pour tous les décors
        plan: name => shotTarget(name, { view: shown, backdrop: PLAIN, crown, hero: box(actors.hero), target: box(actors[combat ? combat.cur : 0]) }),
      });
      let flash = 0;
      const blade = () => {
        const h = actors.hero, b = h.bone('Spine02');
        return { x: b.x + h.face.x * BLADE.reach, y: b.y + h.face.y * BLADE.reach - BLADE.up };
      };
      const at = (a, opts = {}) => (opts.at === 'blade' ? blade() : a.bone(opts.bone ?? 'Spine02'));

      /** Place d'un `Spot` du moteur pour l'acteur `who`. */
      const spot = (who, s) => {
        if (s === 'home') return actor(who).home;
        const target = actor(s.front), me = actor(who);
        return frontOf(target.pos, who, Math.max(me.size, target.size));
      };

      /** Un monstre qui n'est pas visé laisse au chevalier la place d'où il frappe ; il la reprend quand il recule. */
      const makeRoom = s => {
        for (const i of combat.alive()) {
          const foe = actors[i];
          if (s !== 'home' && i === s.front) continue;
          const to = s === 'home' ? foe.aside && foe.home : asideFor(spot('hero', s), foe.home);
          if (!to) continue;
          foe.aside = s !== 'home';
          foe.play('walk');
          foe.moveTo(to, ASIDE_TIME);
          foe.tween.stepping = 'walk';       // arrivé, il se remet en garde
        }
      };
      const goTo = (a, s, dur, height = 0) => {
        actor(a).moveTo(spot(a, s), dur, height);
        if (a === 'hero') makeRoom(s); else actor(a).aside = false;
      };

      const scenery = {
        play(a, clip, opts = {}) {
          // La garde levée se baisse comme elle s'est levée : ses premières images, à l'envers.
          if (a === 'hero' && clip === 'idle' && actors.hero.clip === 'block') { actors.hero.play('block', { from: GUARD_LOWERED, speed: -1 }); return; }
          actor(a).play(clip, opts);
        },
        has: (a, clip) => actor(a).has(clip),
        moveTo: (a, s, dur) => goTo(a, s, dur),
        hop: (a, s, dur, height) => goTo(a, s, dur, height * METER),
        // Seul le cri d'un gardien (geôlier, roi) rapproche la caméra ; pour les autres monstres elle reste en arrière.
        shot: (name, speed) => camera.shot(name === 'scream' && actors[combat.cur].size === 1 ? 'wide' : name, speed),
        slow: () => {},
        shake: (k, opts) => camera.shake(k * SHAKE_PX, opts),
        flash: k => { flash = Math.max(flash, k); },
        fx(kind, a, o = {}) {
          const who = actor(a);
          const feet = who.feet;
          switch (kind) {
            case 'dust':
              effects.burst(feet.x, feet.y - 2, { n: 10, colors: [C.dust, C.dustLit], speed: 30, up: 0.6, gravity: 40, life: 0.6 });
              break;
            case 'hit': {
              const p = who.bone(o.bone);
              const k = o.k ?? 1;
              if (o.mat === 'flesh') effects.burst(p.x, p.y, { n: Math.round(14 * k), colors: [C.blood, C.bloodLit, C.bloodDark], speed: 90, up: 0.7, gravity: 320, life: 0.8, floor: feet.y, size: 2, stain: 0.6 });
              else if (o.mat === 'bone') effects.burst(p.x, p.y, { n: Math.round(12 * k), colors: [C.bone, C.boneDim], speed: 80, up: 0.6, gravity: 300, life: 0.7, floor: feet.y });
              else effects.burst(p.x, p.y, { n: Math.round(16 * k), colors: [C.sparkHot, C.spark, C.ember], speed: 120, up: 0.4, gravity: 220, life: 0.4 });
              if (k >= 1.4) effects.impact(p.x, p.y, k / 1.4);
              who.flashTint(a === 'hero' ? C.bloodLit : C.sparkHot, a === 'hero' ? 0.6 : 0.75);
              break;
            }
            case 'emit': {
              const p = who.bone(o.bone);
              if (o.kind === 'holy') effects.burst(p.x, p.y, { n: o.n ?? 20, colors: [C.holy, C.sparkHot], speed: 30, up: 1.5, gravity: -40, life: 1 });
              else effects.burst(p.x, p.y, { n: o.n ?? 14, colors: [C.blood, C.bloodLit, C.bloodDark], speed: 70, up: 0.6, gravity: 300, life: 0.8, floor: feet.y, stain: 0.5 });
              break;
            }
            case 'spark': {
              const p = at(who, o);
              effects.burst(p.x, p.y, { n: Math.round((o.n ?? 20) * 0.6), colors: [C.sparkHot, C.spark, C.ember], speed: 130 * (o.k ?? 1), up: 0.3, gravity: 260, life: 0.45 });
              break;
            }
            case 'flare': { const p = at(who, o); effects.flare(p.x, p.y, Math.min(2, (o.k ?? 1) / 1.2)); break; }
            case 'ring': {
              const blade = o.at === 'blade';
              const p = blade ? at(who, o) : feet;
              effects.wave(p.x, p.y, { r: Math.round((o.r ?? 1) * (blade ? 14 : 26)), color: blade ? C.spark : C.dustLit, flat: !blade });
              break;
            }
            case 'embers': { const p = at(who, o); effects.burst(p.x, p.y, { n: o.n ?? 10, colors: [C.ember, C.orange], speed: 40, up: 0.8, gravity: 60, life: 1.1 }); break; }
            case 'impact': { const p = at(who, o); effects.impact(p.x, p.y, o.k ?? 1); break; }
            case 'splat': effects.splat(feet.x, feet.y, o.k ?? 1); break;
            case 'trail':
              effects.setTrail(!!o.on, () => actors.hero.swing);
              break;
            case 'imp': who.impulse(o.v ?? [0, 0, 0]); break;
            case 'push': {
              // Recul de La Crypte (k / taille, en mètres), sur l'axe chevalier → créature.
              const h = actors.hero.pos, d = Math.hypot(who.pos.gx - h.gx, who.pos.gy - h.gy) || 1;
              const m = ((o.k ?? 0.1) / (o.size ?? 1)) * 0.55;   // cases (≈ 1,8 m)
              who.moveTo({ gx: who.pos.gx + (who.pos.gx - h.gx) / d * m, gy: who.pos.gy + (who.pos.gy - h.gy) / d * m }, 0.12);
              break;
            }
            case 'hurt': who.flashTint(C.bloodLit, 0.55 * Math.min(1, o.k ?? 1)); break;
            case 'dodge': {
              const f = who.face, d = DODGE;
              who.side.to = o.g === 'down' ? { x: -f.x * d, y: -f.y * d } : o.g === 'left' ? { x: f.y * d, y: -f.x * d } : { x: -f.y * d, y: f.x * d };
              break;
            }
            case 'dodgeBack': who.side.to = { x: 0, y: 0 }; break;
            case 'vibrate': navigator.vibrate?.(o.ms ?? 30); break;
            default: break;
          }
        },
        ui(event, data) {
          if (event === 'ring') effects.setRing(data, data ? () => actor(data.who).bone(data.bone) : null);
          else if (event === 'ringResult') effects.ringResult(data);
          else if (event === 'num') {
            const p = actor(data.actor).bone('Head');   // au-dessus de la tête, lisible
            const hurtHero = data.actor === 'hero' && String(data.text).startsWith('-');
            // Coup reçu : rouge sang cerné de clair ; le poison d'une créature, orange cerné de sombre comme les autres.
            if (hurtHero && data.kind === 'miss') effects.text(p.x, p.y - 16, data.text, C.bloodLit, C.sparkHot);
            else effects.text(p.x, p.y - 16, data.text, NUM_COLOR[data.kind] ?? C.bone);
          } else {
            if (event === 'bars') {
              // Marque de cible : seulement quand plusieurs créatures restent.
              effects.setMarker(data.alive.length > 1 ? () => {
                const b = actors[combat.cur].bone('Head');
                return { x: b.x, y: b.y - 16 };
              } : null);
            }
            ui.handle(event, data);
          }
        },
        sfx(name, ...args) {
          if (name === 'voice') { sfx.voice = args[0]; sfx.mat = args[1]; return; }
          sfx[name]?.(...args);
        },
      };

      const stats = hero.stats ?? statsFor(worn, {}, hero.skills);
      let resolve;
      const done = new Promise(r => (resolve = r));
      let result = null;
      combat = new Combat({
        scene: scenery,
        foes: list,
        hero: { stats, hp: hero.hp ?? stats.maxHp, skills: hero.skills ?? {}, worn },
        coups: strikesFrom(heroCorps.meta),
        rng: makeRng(seed),
        floorIndex,
        cycle,
        auto,
        onEnd: r => { result = r; },
      });

      // Entrées : gestes au pouce (un toucher sur un bouton n'en est jamais un), cible au toucher.
      gestures = new Gestures(layer, {
        onGesture: (g, t, lag) => combat.gesture(g, t, lag),
        isBlocked: el => !!el.closest?.('button'),
        expected: () => (combat.cue && !combat.cue.res ? combat.cue.g : null),
      });
      gestures.enable();
      const down = new Map();
      const onDown = e => { down.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
      const onUp = e => {
        const d = down.get(e.pointerId);
        down.delete(e.pointerId);
        if (!d || e.target.closest?.('button') || combat.state.mode !== 'choose') return;
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
        const v = view();
        const gx = (e.clientX * v.dpr - v.ox) / v.scale, gy = (e.clientY * v.dpr - v.oy) / v.scale;
        const w = camera.toWorld(gx, gy);
        const hit = combat.alive().find(i => actors[i].contains(w.x, w.y));
        if (hit !== undefined) combat.setTarget(hit);
      };
      layer.addEventListener('pointerdown', onDown);
      layer.addEventListener('pointerup', onUp);
      listening = { onDown, onUp };
      // Appli en arrière-plan (appel, verrouillage) : le combat se met en pause, sans « raté » au retour.
      // pagehide / pageshow aussi (Safari : changement d'onglet, retour arrière depuis le cache).
      const background = hidden => {
        if (halted) return;
        if (hidden) { combat.pause(); sfx.suspend(true); } else { combat.resume(); sfx.suspend(false); }
      };
      const onVisibility = () => background(document.hidden);
      const onPageHide = () => background(true);
      const onPageShow = () => background(false);
      document.addEventListener('visibilitychange', onVisibility);
      addEventListener('pagehide', onPageHide);
      addEventListener('pageshow', onPageShow);
      Object.assign(listening, { onVisibility, onPageHide, onPageShow });

      let time = 0, flickerStep = -1, flicker = [], endT = 0, closing = false;
      const lights = lightUniforms.lights.value, colors = lightUniforms.lightColors.value;

      function step(dt) {
        time += dt;
        const sdt = combat.update(dt);
        for (const a of Object.values(actors)) a.update(sdt);
        effects.update(sdt);
        camera.update(dt);
        ui.update(dt);
        flash *= Math.exp(-dt * 9);
        if (flash < 0.02) flash = 0;
        const s = Math.floor(time * 12);
        if (s !== flickerStep) { flickerStep = s; flicker = torchFlicker(s, place.torches.length); }
        lights.forEach(l => l.set(0, 0, 0, 0));
        const base = camera.base;
        place.torches.forEach((t, i) => {
          const f = flicker[i] ?? 1;
          lights[i].set(t.x, TORCHLIGHT.y, TORCHLIGHT.r, TORCHLIGHT.k * (0.7 + 0.3 * f));
          colors[i].copy(TORCH);
          post.uniforms.glows.value[i].set(t.x - base.x, t.y - base.y, HALO.r * (0.8 + 0.2 * f), backdrop ? HALO.k * f : 0);
        });
        // Lumière d'appoint sur le chevalier (comme la lumière qui le suit en exploration).
        const hf = actors.hero.feet, fill = place.torches.length;
        lights[fill].set(hf.x, hf.y - FILL.up, FILL.r, FILL.k * (0.9 + 0.1 * (flicker[0] ?? 1)));
        colors[fill].setRGB(1.0, 0.84, 0.66);
        post.uniforms.flash.value.set(0.5, 0.06, 0.04).multiplyScalar(0.12 * Math.min(1.5, flash));   // La Crypte : flash × (0,5 ; 0,06 ; 0,04), adouci (sans le bloom)
        if (result && !closing && (endT += dt) > 0.6) {
          closing = true;
          if (!exit) close();
          else Promise.resolve().then(() => exit(result)).catch(err => console.error(err)).then(close);
        }
      }

      function render() {
        const list = Object.values(actors);
        for (const a of list) a.draw();
        // Les corps à terre d'abord, puis du plus loin au plus près : qui a les pieds plus bas est devant.
        let order = 10;
        const depth = a => (a.down ? 0 : 1e4) + toWorld(a.pos).y;
        for (const a of [...list].sort((p, q) => depth(p) - depth(q))) a.sprite.mesh.renderOrder = order++;
        for (const [a, mesh] of shadows) {
          const f = a.feet;
          mesh.position.set(Math.round(f.x), -Math.round(f.y), 0);
          mesh.material.opacity = a.down ? 0 : 1 / (1 + a.lift / 40);
        }
        // Le monde au zoom 1 dans l'image de jeu ; la passe finale en agrandit la partie que la caméra montre.
        const { base, topLeft: tl, zoom: z } = camera;
        camera3.left = base.x; camera3.right = base.x + GAME.w;
        camera3.top = -base.y; camera3.bottom = -(base.y + GAME.h);
        camera3.updateProjectionMatrix();
        post.uniforms.size.value.set(GAME.w, GAME.h);
        const u = (tl.x - base.x) / GAME.w, v = 1 - (tl.y - base.y) / GAME.h, uv = post.mesh.geometry.attributes.uv;
        uv.setXY(0, u, v).setXY(1, u + 1 / z, v).setXY(2, u, v - 1 / z).setXY(3, u + 1 / z, v - 1 / z);
        uv.needsUpdate = true;
        renderer.setRenderTarget(gameTarget);
        renderer.clear();
        renderer.render(scene, camera3);
        renderer.setRenderTarget(null);
        present(post.scene);
      }

      function close() {
        dispose();
        const r = result;
        battle = null;
        onEnd(r);
        resolve(r);
      }

      const gpu = () => {
        const sizes = [
          ...Object.values(heroLayers.layers).map(l => l.texture.image),
          ...[...species.values()].map(s => s.texture.image),
          ...Object.values(actors).map(a => a.layers.cell),
          ...(backdrop ? [backdrop.texture.image] : []),
          { w: GAME.w, h: GAME.h },
        ].map(s => ({ w: s.width ?? s.w, h: s.height ?? s.h }));
        return { bytes: sizes.reduce((s, t) => s + textureBytes(t.w, t.h), 0), maxSide: Math.max(...sizes.map(t => Math.max(t.w, t.h))) };
      };

      // Luminance moyenne (0–255) de chaque acteur vivant tel qu'il est à l'écran : ses pixels opaques
      // (cible de composition), lus dans l'image de jeu (vérification de l'éclairage).
      const luminance = () => {
        const W = GAME.w, H = GAME.h, base = camera.base;
        const game = new Uint8Array(W * H * 4);
        renderer.readRenderTargetPixels(gameTarget, 0, 0, W, H, game);
        const out = {};
        for (const [k, a] of Object.entries(actors)) {
          if (k !== 'hero' && !combat.alive().includes(+k)) continue;
          const { w, h } = a.layers.cell;
          const px = new Uint8Array(w * h * 4);
          renderer.readRenderTargetPixels(a.layers.target, 0, 0, w, h, px);
          let sum = 0, n = 0;
          for (let cy = 0; cy < h; cy++) {
            for (let cx = 0; cx < w; cx++) {
              if (px[((h - 1 - cy) * w + cx) * 4 + 3] < 128) continue;
              const sx = a.sprite.x + cx - base.x, sy = a.sprite.y + cy - base.y;
              if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
              const j = ((H - 1 - sy) * W + sx) * 4;
              sum += 0.299 * game[j] + 0.587 * game[j + 1] + 0.114 * game[j + 2];
              n++;
            }
          }
          out[k] = n ? sum / n : null;
        }
        return out;
      };

      /** Boîte des pixels de chaque acteur à l'écran, pièces portées comprises : [x0, y0, x1, y1] (pixels de jeu). */
      const boxes = () => Object.fromEntries(Object.entries(actors).map(([k, a]) => {
        const { state, frame } = a.layers;
        const rects = Object.values(a.layers.layers).map(l => l.meta.anims[state.name].rects[state.dir][frame]).filter(r => r[2] > 0);
        const from = camera.toScreen(a.sprite.x + Math.min(...rects.map(r => r[4])), a.sprite.y + Math.min(...rects.map(r => r[5])));
        const to = camera.toScreen(a.sprite.x + Math.max(...rects.map(r => r[4] + r[2])), a.sprite.y + Math.max(...rects.map(r => r[5] + r[3])));
        return [k, [from.x, from.y, to.x, to.y]];
      }));

      battle = {
        step, render, combat, camera, actors, effects, ui, gpu, luminance, boxes,
        get backdrop() { return backdrop?.name ?? null; },
        get result() { return result; },
      };
      camera.snap();
      combat.start();
      if (document.hidden) background(true);        // page cachée pendant les chargements
      opening = false;
      return done;
    } catch (err) {
      dispose();
      battle = null;
      opening = false;
      throw err;
    }
  }

  return {
    openBattle,
    get active() { return !!battle; },
    /** Jeu arrêté pour de bon. */
    halt() {
      halted = true;
      battle?.combat.pause();
    },
    frame(dt) { if (!battle) return; const b = battle; b.step(dt); if (battle === b) b.render(); },
    /** État pour la vérification automatique. */
    get debug() {
      if (!battle) return null;
      const b = battle;
      return {
        mode: b.combat.state.mode, cue: b.combat.cue, cur: b.combat.cur, alive: b.combat.alive(),
        shot: b.camera.name, zoom: b.camera.zoom, topLeft: b.camera.topLeft, backdrop: b.backdrop, moving: b.camera.moving, hp: b.combat.s.hp, ehp: b.combat.s.ehp,
        clips: Object.fromEntries(Object.entries(b.actors).map(([k, a]) => [k, a.clip])),
        screen: Object.fromEntries(Object.entries(b.actors).map(([k, a]) => [k, b.camera.toScreen(a.feet.x, a.feet.y)])),
        effects: b.effects.counts, message: b.ui.message, gpu: b.gpu(), result: b.result, timeScale: b.combat.timeScale, worn: b.actors.hero.layers.worn,
      };
    },
    get combat() { return battle?.combat ?? null; },
    /** Luminance à l'écran du chevalier et des créatures vivantes (vérification). */
    get luminance() { return battle?.luminance() ?? null; },
    get boxes() { return battle?.boxes() ?? null; },
  };
}
