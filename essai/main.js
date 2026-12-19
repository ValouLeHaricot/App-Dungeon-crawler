// Page d'essai : une salle isométrique plus grande que l'écran, le héros en calques, lumière de torches.
// Tout est rendu dans une image en pixels de jeu (pixels fins, ruling R26) qui remplit tout l'écran à un
// facteur entier (R37 : ≈ 393 × 852 au facteur 3 sur iPhone 15). Sol et objets en case de 160 × 80, murs
// hauts de 2,2 × le héros (R35) ; un décor qui passe devant le héros devient translucide. La caméra suit
// le héros (R28) ; il marche au joystick virtuel, au pouce (R29).
import * as THREE from 'three';
import {
  TILE, GAME, gridToScreen, gameViewport, drawOrder, topLeftFor, decorPlace, placePoint, litFlames,
  flameOverride, stickInput, stickDirection, gridDirection, moveWithCollision, followCamera,
} from './iso.js';
import { HeroLayers } from './hero.js';
import { textureBytes, megabytes, MAX_TEXTURE_SIDE } from './memoire.js';

const K = 2;                                        // pixels de jeu par pixel « gros » (constantes du héros)
const DK = TILE.w / 36;                             // idem pour le décor (case de 36 px « gros » × DK)
const UI_TOP = 2 / 3;                               // bandeau de commandes : tiers bas de la zone sûre
const ASSETS = new URL('../assets/', import.meta.url); // chemins relatifs : la page reste publiable telle quelle
const CONF = { decor: 'decor/', hero: 'hero/' };

// Centre de la case (0, 0) en coordonnées du monde (pixels de jeu) ; la caméra fait le reste.
const ORIGIN = { x: 0, y: 0 };
const ROOM = 6;
// Héros : où la caméra le garde à l'écran (fraction de la fenêtre de jeu, au-dessus des commandes).
const HERO_ON_SCREEN = { x: 0.5, y: 0.42 };
// Joystick (pixels CSS) : zone morte, rayon de vitesse max ; vitesse max en cases par seconde ; zone
// où le pouce peut se poser (fraction basse de l'écran).
const STICK = { dead: 10, max: 60, zone: 0.6 };
// Mêmes vitesse et rayon à l'écran qu'avec la case de 144 (1,3 et 0,22 case), quelle que soit la case.
const SPEED = 1.3 * 144 / TILE.w;                   // ≈ 1,17 case/s (case 160)
const HERO_RADIUS = 0.22 * 144 / TILE.w;            // ≈ 0,2 case
// Décor qui passe devant le héros (R35) : opacité, et boîte du héros autour de ses pieds (pixels de
// jeu : demi-largeur, hauteur) pour savoir s'il est caché.
const SEE_THROUGH = 0.45;
const HERO_BOX = { half: 26, h: 112 };

// Pièces de décor utilisées par la salle. Leur placement (`place`), leur ancre et leurs flammes
// cuites (`lights`, ruling R18) sont des données de l'index du décor (convention : iso.js).
const DECOR_NAMES = [
  'sol_dalles_a', 'sol_dalles_b', 'mur_arriere_coin', 'arche_grille', 'mur_avant_ruine',
  'mur_arriere_droit_c', 'mur_arriere_droit', 'mur_arriere_droit_b',
  'pilier', 'coffre', 'tonneau', 'squelette_sol',
];
// Rayon (pixels de jeu) autour d'une flamme déclarée dans lequel les pixels couleur de flamme sont
// émissifs (ni assombris ni éclairés) ; ailleurs, la même couleur est éclairée normalement.
const FLAME_RADIUS = 3 * DK;
const MAX_SPOTS = 2;

// --- lumière ---------------------------------------------------------------------------------
const AMBIENT = new THREE.Color(0.38, 0.32, 0.33);   // recalé (tâche 8) : héros Meshy aux textures sombres
const TORCH = new THREE.Color(1.0, 0.56, 0.24);
const MAX_LIGHTS = 6, MAX_SPARKS = 24;

const SPRITE_VERTEX = /* glsl */`
varying vec2 vUv;
varying vec2 vPos;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vPos = vec2(world.x, -world.y);   // pixels de jeu, y vers le bas
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// Bayer 4 × 4 sur la grille des pixels de jeu : paliers de lumière tramés, à la main du pixel art.
const BAYER = /* glsl */`
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[q.y * 4 + q.x]) + 0.5) / 16.0;
}`;

const SPRITE_FRAGMENT = /* glsl */`
uniform sampler2D map;
uniform float flip;
uniform vec2 texSize;                    // taille de l'image (pixels de jeu)
uniform vec3 spots[${MAX_SPOTS}];        // flammes cuites : x, y (pixels de l'image), rayon (0 = aucune)
uniform vec3 ambient;
uniform vec4 lights[${MAX_LIGHTS}];      // x, y, rayon, intensité
uniform vec3 lightColors[${MAX_LIGHTS}];
uniform float opacity;                   // < 1 : décor devant le héros (R35)
varying vec2 vUv;
varying vec2 vPos;
out vec4 fragColor;
${BAYER}
void main() {
  vec4 c = texture(map, vec2(flip > 0.5 ? 1.0 - vUv.x : vUv.x, vUv.y));
  if (c.a < 0.5) discard;
  // Flamme cuite (orange/jaune très clairs, près d'une flamme déclarée) : elle éclaire, rien ne
  // l'assombrit. Ailleurs, les mêmes couleurs (reflets d'armure, crème, pierre éclairée) sont
  // éclairées normalement.
  if (c.r > 0.9 && c.g > 0.55) {
    vec2 t = vec2(flip > 0.5 ? 1.0 - vUv.x : vUv.x, 1.0 - vUv.y) * texSize;
    for (int i = 0; i < ${MAX_SPOTS}; i++) {
      if (spots[i].z > 0.0 && length(t - spots[i].xy) <= spots[i].z) { fragColor = vec4(c.rgb, opacity); return; }
    }
  }
  vec3 light = ambient;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec2 d = (vPos - lights[i].xy) * vec2(1.0, 1.6);
    float f = clamp(1.0 - length(d) / max(lights[i].z, 1.0), 0.0, 1.0);
    light += lightColors[i] * lights[i].w * f * f;
  }
  light = floor(light * 9.0 + 0.5) / 9.0;   // paliers nets, sans dégradé
  fragColor = vec4(min(c.rgb * light, vec3(1.0)), opacity);
}`;

const POST_VERTEX = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const POST_FRAGMENT = /* glsl */`
uniform sampler2D game;
uniform vec2 size;
uniform vec4 glows[${MAX_LIGHTS}];     // halo dans l'air autour des flammes : x, y, rayon, intensité
uniform vec3 glowColor;
uniform vec3 sparks[${MAX_SPARKS}];    // x, y, éclat (0 = éteinte)
varying vec2 vUv;
out vec4 fragColor;
${BAYER}
void main() {
  vec2 g = floor(vUv * size);                       // pixel de jeu (y vers le haut)
  vec2 p = vec2(g.x, size.y - 1.0 - g.y) + 0.5;     // y vers le bas, comme la scène
  vec3 c = texture(game, (g + 0.5) / size).rgb;
  float halo = 0.0;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec2 d = (p - glows[i].xy) * vec2(1.0, 1.25);
    float f = clamp(1.0 - length(d) / max(glows[i].z, 1.0), 0.0, 1.0);
    halo += glows[i].w * f * f * f;
  }
  c += glowColor * floor(halo * 5.0 + bayer4(p)) / 5.0;
  for (int i = 0; i < ${MAX_SPARKS}; i++) {
    if (sparks[i].z > 0.0 && floor(sparks[i].xy) == floor(p)) c = mix(c, vec3(0.98, 0.89, 0.64), sparks[i].z);
  }
  // Coins assombris, par paliers.
  vec2 v = (p / size - 0.5) * vec2(1.3, 1.0);
  c *= 1.0 - floor(clamp(dot(v, v) * 2.2 - 0.25, 0.0, 0.75) * 4.0 + bayer4(p)) / 4.0 * 0.6;
  fragColor = vec4(min(c, vec3(1.0)), 1.0);
}`;

// --- chargement ------------------------------------------------------------------------------
const loader = new THREE.TextureLoader();

async function loadJSON(path) {
  const res = await fetch(new URL(path, ASSETS));
  if (!res.ok) throw new Error(`${path} introuvable (${res.status})`);
  return res.json();
}

async function loadTexture(path, flipY = true) {
  const t = await loader.loadAsync(new URL(path, ASSETS).href);
  t.flipY = flipY;
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

async function loadAssets() {
  const [decorIndex, heroIndex] = await Promise.all([loadJSON(`${CONF.decor}index.json`), loadJSON(`${CONF.hero}index.json`)]);
  const decor = {};
  await Promise.all(DECOR_NAMES.map(async name => {
    if (!decorIndex[name]) throw new Error(`pièce de décor « ${name} » absente de ${CONF.decor}index.json`);
    decor[name] = { meta: decorIndex[name], texture: await loadTexture(`${CONF.decor}${name}.png`) };
  }));
  // Héros : seul le corps est chargé ici ; les pièces le sont quand elles sont portées (R32).
  const corps = await loadHeroLayer('corps');
  return { decor, corps, calques: heroIndex.calques };
}

async function loadHeroLayer(name) {
  const [meta, texture] = await Promise.all([loadJSON(`${CONF.hero}${name}.json`), loadTexture(`${CONF.hero}${name}.png`, false)]);
  const { width, height } = texture.image;
  if (Math.max(width, height) > MAX_TEXTURE_SIDE) {
    console.warn(`${name} : ${width} × ${height} px dépasse ${MAX_TEXTURE_SIDE} px (taille de texture garantie, R32)`);
  }
  return { meta, texture };
}

// --- scène -----------------------------------------------------------------------------------
function tileCenter(gx, gy) {
  const s = gridToScreen(gx, gy);
  return { x: ORIGIN.x + s.x, y: ORIGIN.y + s.y };
}

// `flames` : flammes cuites de l'image [[x, y], …] (pixel central de chaque flamme : colonne, rangée de
// l'image non mirrorée).
function makeSpriteMaterial(texture, w, h, lightUniforms, flip = false, flames = []) {
  const spots = Array.from({ length: MAX_SPOTS }, (_, i) =>
    flames[i] ? new THREE.Vector3(flames[i][0] + 0.5, flames[i][1] + 0.5, FLAME_RADIUS) : new THREE.Vector3());
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SPRITE_VERTEX, fragmentShader: SPRITE_FRAGMENT,
    // Tous transparents : une seule liste triée par renderOrder (ordre du peintre), translucides compris.
    depthTest: false, depthWrite: false, transparent: true,
    uniforms: {
      map: { value: texture }, flip: { value: flip ? 1 : 0 }, opacity: { value: 1 },
      texSize: { value: new THREE.Vector2(w, h) }, spots: { value: spots }, ...lightUniforms,
    },
  });
}

const QUAD = new THREE.PlaneGeometry(1, 1);

class Sprite {
  constructor(texture, w, h, lightUniforms, flip = false, flames = []) {
    this.mesh = new THREE.Mesh(QUAD, makeSpriteMaterial(texture, w, h, lightUniforms, flip, flames));
    this.mesh.frustumCulled = false;
    this.mesh.scale.set(w, h, 1);
    this.w = w; this.h = h;
  }
  // Coin haut-gauche en pixels de jeu (entiers : un texel = un pixel).
  moveTo(x, y) {
    this.x = Math.round(x); this.y = Math.round(y);
    this.mesh.position.set(this.x + this.w / 2, -(this.y + this.h / 2), 0);
  }
  set opacity(v) { this.mesh.material.uniforms.opacity.value = v; }
  get opacity() { return this.mesh.material.uniforms.opacity.value; }
}

// Pose une pièce : son ancre (coin de pixel) tombe en `point` (miroir horizontal possible).
function placeAt(sprite, meta, point, flip) {
  const p = topLeftFor(point, { x: meta.anchor_x, y: meta.anchor_y }, meta.width, flip);
  sprite.moveTo(p.x, p.y);
}

// Salle 6 × 6 : murs arrière droit (cases (g, 0)) et gauche (miroir, cases (0, g)) sur toute la
// longueur, case du coin comprise (sinon un vide entre le coin et le premier mur, R30), le coin par-dessus
// leur raccord ; l'arche dans le mur droit, une torche par mur (variantes à torche cuite, ruling R20 ; le
// mur sans torche ailleurs), murs bas en ruine sur une partie des arêtes avant.
const BACK_RIGHT = ['mur_arriere_droit_c', 'mur_arriere_droit_c', 'arche_grille', 'mur_arriere_droit', 'mur_arriere_droit_c', 'mur_arriere_droit_c'];
const BACK_LEFT = ['mur_arriere_droit_c', 'mur_arriere_droit_c', 'mur_arriere_droit_c', 'mur_arriere_droit_b', 'mur_arriere_droit_c', 'mur_arriere_droit_c'];
const FRONT_LEFT = [0, 1, 4];     // cases (g, ROOM − 1)
const FRONT_RIGHT = [0, 2, 3, 5]; // cases (ROOM − 1, g), miroir
const PROPS = [['tonneau', 0, 2], ['coffre', 2, 0], ['pilier', 5, 0], ['pilier', 4, 3]];

function buildRoom(decor, scene, lightUniforms) {
  const groups = { floor: [], back: [], inside: [], front: [] };
  const blocked = new Map();
  const flames = [];
  const add = (group, name, gx, gy, layer = 0, flip = false) => {
    const { meta, texture } = decor[name];
    const lights = meta.lights ?? [];
    if (lights.length > MAX_SPOTS) {
      console.warn(`${name} : ${lights.length} flammes déclarées, seules les ${MAX_SPOTS} premières sont émissives`);
    }
    const s = new Sprite(texture, meta.width, meta.height, lightUniforms, flip, lights);
    const p = topLeftFor(placePoint(tileCenter(gx, gy), decorPlace(name, meta), flip),
      { x: meta.anchor_x, y: meta.anchor_y }, meta.width, flip);
    s.moveTo(p.x, p.y);
    scene.add(s.mesh);
    groups[group].push({ gx, gy, layer, sprite: s, name, flip });
    // Flamme cuite → lumière de la salle (centre du pixel de flamme, en pixels de jeu) ; `ground` : le sol
    // au pied du mur sous la flamme (base de la face, pente 1 pour 2 depuis le point d'ancre au coin de
    // la case), d'où la lumière éclaire la salle même quand la torche est haut sur un mur haut (R35).
    const anchor = placePoint(tileCenter(gx, gy), decorPlace(name, meta), flip);
    for (const [x, y] of lights) {
      const fx = Math.round(p.x) + (flip ? meta.width - 1 - x : x) + 0.5;
      flames.push({ x: fx, y: Math.round(p.y) + y + 0.5, ground: anchor.y - Math.abs(anchor.x - fx) / 2 });
    }
    return s;
  };

  for (let gx = 0; gx < ROOM; gx++) {
    for (let gy = 0; gy < ROOM; gy++) {
      add('floor', (gx * 7 + gy * 13) % 3 === 0 ? 'sol_dalles_b' : 'sol_dalles_a', gx, gy);
    }
  }
  add('floor', 'squelette_sol', 1, 4, 1);

  for (let g = 0; g < ROOM; g++) {
    add('back', BACK_RIGHT[g], g, 0);
    add('back', BACK_LEFT[g], 0, g, 0, true);          // mur arrière gauche = miroir
  }
  add('back', 'mur_arriere_coin', 0, 0, 1);            // par-dessus le raccord des deux murs
  for (const [name, gx, gy] of PROPS) {
    add('inside', name, gx, gy);
    blocked.set(`${gx},${gy}`, decor[name].meta.footprint ?? true);   // empreinte au sol (R36)
  }
  for (const g of FRONT_LEFT) add('front', 'mur_avant_ruine', g, ROOM - 1);
  for (const g of FRONT_RIGHT) add('front', 'mur_avant_ruine', ROOM - 1, g, 0, true);
  return { groups, blocked, flames };
}

// Case infranchissable : hors de la salle (case entière : les murs sont sur ses arêtes), ou objet
// (tonneau, coffre, pilier) : son empreinte au sol (demi-côté en cases, R36), voir moveWithCollision.
function blockedTile(blocked) {
  return (gx, gy) => (gx < 0 || gy < 0 || gx >= ROOM || gy >= ROOM) || (blocked.get(`${gx},${gy}`) ?? false);
}

// --- interface -------------------------------------------------------------------------------
const SLOT_LABELS = { casque: 'Casque', plastron: 'Plastron', epee: 'Épée', bouclier: 'Bouclier' };
const slotOf = name => name.split('_')[0];

function itemLabel(name, all) {
  const slot = slotOf(name);
  const base = SLOT_LABELS[slot] ?? slot.charAt(0).toUpperCase() + slot.slice(1);
  const suffix = name.slice(slot.length + 1);
  const sameSlot = all.filter(n => slotOf(n) === slot).length;
  return sameSlot > 1 && suffix ? `${base} ${suffix}` : base;
}

// R37 : le canvas couvre tout l'écran (encoche et barre d'accueil comprises), à la résolution exacte de
// l'écran (un pixel de canvas = un pixel physique : le navigateur ne rééchantillonne rien). La fenêtre de
// jeu (GAME, mise à jour en place) est l'écran divisé par le facteur entier `scale`, arrondie au pixel
// de jeu supérieur et centrée (décalage ≤ 0 : rien de noir autour). L'interface reste dans la zone sûre.
function layout(canvas, ui, renderer) {
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  const bw = Math.round(cw * dpr), bh = Math.round(ch * dpr);
  renderer.setPixelRatio(1);
  renderer.setSize(bw, bh, false);
  const { scale, w, h } = gameViewport(bw, bh);
  GAME.w = w; GAME.h = h;
  const pw = w * scale, ph = h * scale;
  const ox = Math.floor((bw - pw) / 2), oy = Math.floor((bh - ph) / 2);   // haut-gauche, pixels physiques
  const safe = ui.parentElement;
  const top = Math.round(safe.clientHeight * UI_TOP);
  Object.assign(ui.style, { left: '0px', top: `${top}px`, width: `${safe.clientWidth}px`, height: `${safe.clientHeight - top}px` });
  return { scale, dpr, ox, oy, pw, ph, bw, bh };
}

function showError(message) {
  const el = document.getElementById('erreur');
  el.textContent = `Impossible de lancer l'essai : ${message}`;
  el.style.display = 'block';
}

// --- programme -------------------------------------------------------------------------------
async function main() {
  const canvas = document.getElementById('jeu');
  const ui = document.getElementById('ui');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL 2 indisponible sur cet appareil');
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // couleurs de la palette telles quelles
  renderer.setClearColor(0x000000, 1);
  // Test (`#fond=test`) : fond magenta au lieu du noir, pour vérifier qu'aucune bande hors de la fenêtre
  // de jeu ne reste à l'écran (R37).
  if (/(?:^#|&)fond=test/.test(location.hash)) renderer.setClearColor(0xff00ff, 1);

  const { decor, corps, calques } = await loadAssets();

  const lightUniforms = {
    ambient: { value: AMBIENT },
    lights: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) },
    lightColors: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Color(0, 0, 0)) },
  };
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, GAME.w, 0, -GAME.h, -10, 10);
  const gameTarget = new THREE.WebGLRenderTarget(GAME.w, GAME.h, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: false,
  });
  const room = buildRoom(decor, scene, lightUniforms);
  // Flammes qui éclairent : bornées au nombre de lumières du shader (une est au héros) ; `#flammes=N`
  // (test) les remplace par N copies des vraies, réparties dans la salle.
  const forced = flameOverride(location.hash);
  if (forced !== null) {
    const src = room.flames.length ? room.flames : [tileCenter(0, 0)];
    room.flames = Array.from({ length: forced }, (_, i) => {
      const c = tileCenter(i % ROOM, Math.floor(i / ROOM) % ROOM);
      return { x: c.x, y: c.y - 20 * DK, ...(i < src.length ? src[i] : {}) };
    });
  }
  const lit = litFlames(room.flames, MAX_LIGHTS);
  if (lit.dropped) console.warn(`${lit.dropped} flamme(s) sans lumière (au plus ${MAX_LIGHTS - 1})`);
  const flames = lit.kept;

  const hero = new HeroLayers(renderer, corps, { names: calques, load: loadHeroLayer });
  const heroSprite = new Sprite(hero.texture, hero.cell.w, hero.cell.h, lightUniforms);
  scene.add(heroSprite.mesh);
  const player = { gx: 2, gy: 2, dir: 0, action: 'idle' };
  const free = blockedTile(room.blocked);
  const heroScreen = () => tileCenter(player.gx, player.gy);
  const camTarget = () => {
    const h = heroScreen();
    return { x: h.x - GAME.w * HERO_ON_SCREEN.x, y: h.y - GAME.h * HERO_ON_SCREEN.y };
  };
  let cam = { ...camTarget(), px: 0, py: 0 };
  cam = followCamera(cam, camTarget(), 1);

  const post = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: POST_VERTEX, fragmentShader: POST_FRAGMENT,
    depthTest: false, depthWrite: false,
    uniforms: {
      game: { value: gameTarget.texture },
      size: { value: new THREE.Vector2(GAME.w, GAME.h) },
      glows: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) },
      glowColor: { value: new THREE.Color(0.55, 0.26, 0.08) },
      sparks: { value: Array.from({ length: MAX_SPARKS }, () => new THREE.Vector3()) },
    },
  }));
  post.frustumCulled = false;
  const postScene = new THREE.Scene().add(post);

  // Équipement : un bouton par pièce, groupés par emplacement ; une seule pièce par emplacement
  // (casque_1 / casque_2…), toucher la pièce portée l'enlève. Tenue de départ : celle du fragment
  // d'URL (`#tenue=casque_1,epee_1`), sinon la première pièce de chaque emplacement.
  const items = hero.items;
  const fromHash = /(?:^#|&)tenue=([^&]*)/.exec(location.hash);
  let worn = fromHash ? decodeURIComponent(fromHash[1]).split(',').filter(n => items.includes(n)) : [];
  if (!fromHash) for (const name of items) if (!worn.some(w => slotOf(w) === slotOf(name))) worn.push(name);
  const buttons = new Map();
  const bar = document.getElementById('equipement');
  const slotGroups = new Map();
  for (const name of items) {
    if (!slotGroups.has(slotOf(name))) {
      const g = document.createElement('span');
      g.className = 'emplacement';
      g.setAttribute('role', 'group');
      g.setAttribute('aria-label', SLOT_LABELS[slotOf(name)] ?? slotOf(name));
      (slotOf(name) === 'epee' || slotOf(name) === 'bouclier' ? document.getElementById('armes') : bar).append(g);
      slotGroups.set(slotOf(name), g);
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = itemLabel(name, items);
    b.addEventListener('click', () => {
      worn = worn.includes(name) ? worn.filter(n => n !== name)
        : [...worn.filter(n => slotOf(n) !== slotOf(name)), name];
      applyWorn();
    });
    slotGroups.get(slotOf(name)).append(b);
    buttons.set(name, b);
  }
  // Le bouton suit le choix tout de suite ; le héros change dès que les pièces sont chargées et
  // envoyées au GPU (la tenue précédente reste affichée d'ici là).
  function applyWorn() {
    for (const [name, b] of buttons) b.setAttribute('aria-pressed', String(worn.includes(name)));
    return hero.setWorn(worn).then(done => { if (done) showDebug(); return done; }, err => {
      console.error(err);
      showError(`équipement : ${err.message}`);
      return false;
    });
  }

  // Attaque au premier contact du doigt (pointerdown) : un `click` n'arrive pas quand un autre doigt
  // tient le joystick. `click` reste pour le clavier et l'accessibilité, ignoré juste après un contact.
  const attackButton = document.getElementById('attaque');
  let pressedAt = -Infinity;
  const attack = () => {
    player.action = 'attack';
    hero.play('attack', player.dir);
    hero.state.t = 0;
  };
  attackButton.addEventListener('pointerdown', () => { pressedAt = performance.now(); attack(); });
  attackButton.addEventListener('click', () => { if (performance.now() - pressedAt > 1000) attack(); });

  // Ligne de débogage : échelle, et mémoire GPU des textures (décor, calques du héros chargés, cibles
  // de rendu ; RGBA 8 bits, budget R32).
  const debug = document.getElementById('debug');
  const gpu = () => {
    const sizes = [
      ...Object.values(decor).map(d => ({ w: d.texture.image.width, h: d.texture.image.height })),
      ...hero.textureSizes, { w: GAME.w, h: GAME.h },
    ];
    return {
      bytes: sizes.reduce((s, t) => s + textureBytes(t.w, t.h), 0),
      maxSide: Math.max(...sizes.map(t => Math.max(t.w, t.h))),
      layers: Object.keys(hero.layers),
    };
  };
  let view;
  const showDebug = () => {
    debug.textContent = `échelle ×${view.scale} · dpr ${view.dpr} · ${GAME.w}×${GAME.h} · textures ${megabytes(gpu().bytes)} Mo`;
  };
  const relayout = () => {
    view = layout(canvas, ui, renderer);
    // La fenêtre de jeu suit l'écran : image de jeu, caméra et post-traitement à la nouvelle taille.
    gameTarget.setSize(GAME.w, GAME.h);
    camera.right = GAME.w; camera.bottom = -GAME.h;
    camera.updateProjectionMatrix();
    post.material.uniforms.size.value.set(GAME.w, GAME.h);
    showDebug();
    return view;
  };
  relayout();
  await applyWorn();
  addEventListener('resize', relayout);

  // Joystick flottant (R29) : il naît là où le pouce se pose dans les 60 % bas de l'écran (hors
  // boutons : ils captent leurs propres touchers), suit le doigt et disparaît au relâcher.
  const stickEl = document.getElementById('joystick'), knob = stickEl.firstElementChild;
  const stick = { id: null, x0: 0, y0: 0, dx: 0, dy: 0 };
  const showStick = () => {
    const m = Math.min(Math.hypot(stick.dx, stick.dy), STICK.max), a = Math.atan2(stick.dy, stick.dx);
    Object.assign(stickEl.style, { display: 'block', left: `${stick.x0}px`, top: `${stick.y0}px` });
    knob.style.transform = `translate(${Math.cos(a) * m}px, ${Math.sin(a) * m}px)`;
  };
  const safe = ui.parentElement;
  safe.addEventListener('pointerdown', e => {
    if (stick.id !== null || e.target.closest('button')) return;
    const r = safe.getBoundingClientRect();
    if (e.clientY - r.top < r.height * (1 - STICK.zone)) return;
    stick.id = e.pointerId;
    stick.x0 = e.clientX - r.left; stick.y0 = e.clientY - r.top; stick.dx = stick.dy = 0;
    safe.setPointerCapture(e.pointerId);
    showStick();
    e.preventDefault();
  });
  safe.addEventListener('pointermove', e => {
    if (e.pointerId !== stick.id) return;
    const r = safe.getBoundingClientRect();
    stick.dx = e.clientX - r.left - stick.x0; stick.dy = e.clientY - r.top - stick.y0;
    showStick();
  });
  const release = e => {
    if (e.pointerId !== stick.id) return;
    stick.id = null; stick.dx = stick.dy = 0;
    stickEl.style.display = 'none';
  };
  safe.addEventListener('pointerup', release);
  safe.addEventListener('pointercancel', release);
  safe.addEventListener('lostpointercapture', release);

  // Braises qui montent des torches.
  const sparks = [];
  let clock = performance.now(), time = 0, flickerStep = -1, flicker = [];

  function step(dt) {
    time += dt;
    // Déplacement au joystick : direction de sprite la plus proche du doigt, marche dans cette
    // direction, vitesse selon l'écart ; l'attaque en cours se termine d'abord.
    if (player.action === 'attack' && hero.finished) player.action = 'idle';
    if (player.action !== 'attack') {
      const input = stickInput(stick.dx, stick.dy, STICK.dead, STICK.max);
      if (input.amount > 0) {
        player.dir = stickDirection(input.x, input.y);
        const g = gridDirection(player.dir), d = SPEED * input.amount * dt;
        Object.assign(player, moveWithCollision(player, { gx: g.gx * d, gy: g.gy * d }, free, HERO_RADIUS));
        player.action = 'walk';
      } else {
        player.action = 'idle';
      }
    }
    cam = followCamera(cam, camTarget(), dt);
    hero.play(player.action, player.dir);
    hero.update(dt);

    // Scintillement des torches, à 12 pas par seconde comme les animations.
    const s = Math.floor(time * 12);
    if (s !== flickerStep) {
      flickerStep = s;
      flicker = flames.map((_, i) => 0.82 + 0.18 * Math.abs(Math.sin(s * 1.7 + i * 2.3) * Math.sin(s * 0.63 + i)));
    }
    const lights = lightUniforms.lights.value, colors = lightUniforms.lightColors.value;
    const glows = post.material.uniforms.glows.value;
    flames.forEach((f, i) => {
      lights[i].set(f.x, f.ground !== undefined ? f.ground - 6 * DK : f.y + 14 * DK, 92 * DK * (0.94 + 0.06 * flicker[i]), 2.0 * flicker[i]);
      colors[i].copy(TORCH);
      glows[i].set(f.x - cam.px, f.y - cam.py, (16 + 3 * flicker[i]) * DK, 0.9 * flicker[i]);   // écran
    });
    const feet = tileCenter(player.gx, player.gy);
    const k = flames.length;
    lights[k].set(feet.x, feet.y - 16 * K, 60 * K, 1.5 * (0.9 + 0.1 * (flicker[0] ?? 1)));   // lumière qui suit le héros
    colors[k].setRGB(1.0, 0.68, 0.38);

    // Braises.
    if (room.flames.length && Math.random() < dt * 7) {
      const f = room.flames[Math.floor(Math.random() * room.flames.length)];
      sparks.push({ x: f.x + (Math.random() * 4 - 2) * DK, y: f.y - 2 * DK, vx: (Math.random() * 6 - 3) * DK, vy: -(10 + Math.random() * 10) * DK, life: 0.6 + Math.random() * 0.7, age: 0 });
    }
    for (const p of sparks) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    while (sparks.length && sparks[0].age > sparks[0].life) sparks.shift();
    const su = post.material.uniforms.sparks.value;
    su.forEach((v, i) => {
      const p = sparks[i];
      v.set(p ? p.x - cam.px : 0, p ? p.y - cam.py : 0, p ? Math.max(0, 1 - p.age / p.life) : 0);
    });
  }

  function render() {
    hero.draw();
    // Héros : pixel d'ancre (le sol sous ses pieds) sur sa position, arrondie au pixel de jeu.
    const at = topLeftFor(tileCenter(player.gx, player.gy), hero.anchor, hero.cell.w);
    heroSprite.moveTo(at.x, at.y);
    // Caméra au pixel de jeu entier.
    camera.position.set(cam.px, -cam.py, 0);
    // Ordre du peintre : sol, murs du fond, intérieur (héros compris), mur avant.
    let order = 0;
    const heroItem = { gx: player.gx, gy: player.gy, layer: 0, sprite: heroSprite };
    for (const group of ['floor', 'back', 'inside', 'front']) {
      const list = group === 'inside' ? [...room.groups.inside, heroItem] : room.groups[group];
      for (const it of drawOrder(list)) it.sprite.mesh.renderOrder = order++;
    }
    // Décor dessiné après le héros (donc devant lui) dont l'image recouvre sa silhouette : translucide.
    const feet = tileCenter(player.gx, player.gy);
    const box = { x0: feet.x - HERO_BOX.half, x1: feet.x + HERO_BOX.half, y0: feet.y - HERO_BOX.h, y1: feet.y };
    for (const group of ['back', 'inside', 'front']) {
      for (const it of room.groups[group]) {
        const s = it.sprite;
        const covers = s.mesh.renderOrder > heroSprite.mesh.renderOrder
          && s.x < box.x1 && s.x + s.w > box.x0 && s.y < box.y1 && s.y + s.h > box.y0;
        s.opacity = covers ? SEE_THROUGH : 1;
      }
    }
    renderer.setRenderTarget(gameTarget);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, view.bw, view.bh);
    renderer.clear();
    renderer.setViewport(view.ox, view.bh - view.oy - view.ph, view.pw, view.ph);
    renderer.render(postScene, camera);
  }

  let frames = 0;   // images affichées (la vérification s'assure que la page s'anime)
  function frame(now) {
    // L'horodatage de requestAnimationFrame est le début de l'image : il peut précéder `clock` (pris
    // juste avant) ; un dt négatif ferait reculer l'animation avant sa première image.
    const dt = Math.min(0.1, Math.max(0, (now - clock) / 1000));
    clock = now;
    step(dt);
    render();
    frames++;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Accès pour la vérification automatique (capture headless) : pose figée, test casque/corps.
  window.__essai = {
    get view() { return view; },
    hero, player, game: GAME, origin: ORIGIN, heroRadius: HERO_RADIUS,
    tileCenter, tile: TILE,
    get camera() { return { x: cam.px, y: cam.py }; },
    /** Position du héros à l'écran (pixels de jeu de la fenêtre). */
    heroOnScreen() { const h = heroScreen(); return { x: h.x - cam.px, y: h.y - cam.py }; },
    get stickVisible() { return stickEl.style.display === 'block'; },
    /** Pièces de décor posées (nom, coin haut-gauche en pixels du monde, miroir), par groupe. */
    get placed() {
      return Object.fromEntries(Object.entries(room.groups).map(([g, list]) =>
        [g, list.map(it => ({ name: it.name, gx: it.gx, gy: it.gy, x: it.sprite.x, y: it.sprite.y, flip: it.flip }))]));
    },
    /** Décor dessiné devant le héros qui recouvre sa silhouette (groupe, case, opacité) ; les murs du
     *  fond n'y figurent jamais (ils sont dessinés avant lui). */
    get occluders() {
      const out = [];
      for (const group of ['back', 'inside', 'front']) {
        for (const it of room.groups[group]) {
          if (it.sprite.mesh.renderOrder > heroSprite.mesh.renderOrder && it.sprite.opacity < 1) {
            out.push({ group, gx: it.gx, gy: it.gy, opacity: it.sprite.opacity });
          }
        }
      }
      return out;
    },

    /** Porte `names` ; résout une fois la tenue affichée. */
    setWorn(names) { worn = names; return applyWorn(); },
    /** Mémoire GPU des textures : octets, plus grand côté, calques du héros chargés. */
    get gpu() { return gpu(); },
    /** Part d'une pièce seule qui reste visible une fois composée avec le corps (image `frame`, direction `dir`). */
    async layerCoverage(item, dir, frame = 0) {
      const { w, h } = hero.cell;
      const saved = { ...hero.state };
      await hero.setWorn([...worn.filter(n => slotOf(n) !== slotOf(item)), item]);
      const read = names => {
        hero.show(names);
        if (!names.includes('corps')) hero.layers.corps.mesh.visible = false;
        hero.state.dir = dir; hero.state.mode = 'loop'; hero.state.t = frame / hero.meta.anims[hero.state.name].fps;
        hero.draw();
        const px = new Uint8Array(w * h * 4);
        renderer.readRenderTargetPixels(hero.target, 0, 0, w, h, px);
        return px;
      };
      const alone = read([item]), both = read(['corps', item]);
      let total = 0, kept = 0;
      for (let i = 0; i < alone.length; i += 4) {
        if (!alone[i + 3]) continue;
        total++;
        if (alone[i] === both[i] && alone[i + 1] === both[i + 1] && alone[i + 2] === both[i + 2]) kept++;
      }
      hero.state = saved;
      await applyWorn();
      return { total, kept, ratio: total ? kept / total : 0 };
    },
    /** Flammes des torches (pixels de jeu) et couleur d'un pixel de l'image de jeu (y vers le bas). */
    /** Nombre d'images affichées depuis le chargement. */
    get frames() { return frames; },
    flameCount: room.flames.length,
    /** Flammes en pixels de la fenêtre de jeu (caméra courante). */
    get flames() { return room.flames.map(f => ({ x: Math.floor(f.x - cam.px), y: Math.floor(f.y - cam.py) })); },
    /** Couleur d'un pixel de la fenêtre de jeu (y vers le bas). */
    gamePixel(x, y) {
      const px = new Uint8Array(4);
      renderer.readRenderTargetPixels(gameTarget, x, GAME.h - 1 - y, 1, 1, px);
      return [...px.slice(0, 3)];
    },
    /** Rend un pixel de couleur `rgb` en (x, y), émissif ou non, et renvoie la couleur obtenue. */
    probe(rgb, x, y, emissive = false) {
      const tex = new THREE.DataTexture(new Uint8Array([...rgb, 255]), 1, 1);
      tex.needsUpdate = true;
      const s = new Sprite(tex, 1, 1, lightUniforms, false, emissive ? [[0, 0]] : []);
      s.moveTo(x + cam.px, y + cam.py);
      s.mesh.renderOrder = 1e6;
      scene.add(s.mesh);
      renderer.setRenderTarget(gameTarget);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      scene.remove(s.mesh);
      s.mesh.material.dispose(); tex.dispose();
      return this.gamePixel(x, y);
    },
    ready: true,
  };
}

main().catch(err => { console.error(err); showError(err.message); });
