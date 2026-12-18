// Page d'essai : une petite salle isométrique, le héros en calques, lumière de torches.
// Tout est rendu dans une image de 170 × 370 pixels de jeu (densité « gros ») ou 340 × 740 (« fin »,
// ruling R19), affichée à un facteur entier. La densité se choisit par le fragment d'URL
// (`#pixels=fin`) ; le bouton « Pixels » le change et recharge la page.
import * as THREE from 'three';
import {
  TILE, DENSITIES, densityFromHash, setTile, gridToScreen, screenToGrid, directionIndex, integerScale,
  drawOrder, topLeftFor, decorPlace, placePoint, litFlames, flameOverride,
} from './iso.js';
import { HeroLayers } from './hero.js';

const DENSITY = densityFromHash(location.hash);
const CONF = DENSITIES[DENSITY];
setTile(CONF.tile);
const GAME = CONF.game;
const K = CONF.k;                                   // pixels de jeu par pixel « gros » (1 ou 2)
const UI_TOP = Math.round(GAME.h * 2 / 3);          // bandeau de commandes : tiers bas
const ASSETS = new URL('../assets/', import.meta.url); // chemins relatifs : la page reste publiable telle quelle

// Centre de la case (0, 0) dans la fenêtre de jeu : la salle 5 × 5 et ses murs tiennent dans les deux
// tiers hauts. En pixels « gros » (× K).
const ORIGIN = { x: GAME.w / 2, y: 104 * K };
const ROOM = 5;

// Pièces de décor utilisées par la salle. Leur placement (`place`), leur ancre et leurs flammes
// cuites (`lights`, ruling R18) sont des données de l'index du décor (convention : iso.js).
const DECOR_NAMES = [
  'sol_dalles_a', 'sol_dalles_b', 'mur_arriere_coin', 'arche_grille', 'mur_avant_ruine',
  'mur_arriere_droit_c', 'mur_arriere_droit', 'mur_arriere_droit_b',
  'pilier', 'coffre', 'tonneau', 'squelette_sol',
];
// Rayon (pixels de jeu) autour d'une flamme déclarée dans lequel les pixels couleur de flamme sont
// émissifs (ni assombris ni éclairés) ; ailleurs, la même couleur est éclairée normalement.
const FLAME_RADIUS = 3 * K;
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
      if (spots[i].z > 0.0 && length(t - spots[i].xy) <= spots[i].z) { fragColor = vec4(c.rgb, 1.0); return; }
    }
  }
  vec3 light = ambient;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec2 d = (vPos - lights[i].xy) * vec2(1.0, 1.6);
    float f = clamp(1.0 - length(d) / max(lights[i].z, 1.0), 0.0, 1.0);
    light += lightColors[i] * lights[i].w * f * f;
  }
  light = floor(light * 9.0 + 0.5) / 9.0;   // paliers nets, sans dégradé
  fragColor = vec4(min(c.rgb * light, vec3(1.0)), 1.0);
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
  const sheets = {};
  const layers = ['corps', ...heroIndex.calques.filter(n => n !== 'corps')];
  const loaded = await Promise.all(layers.map(async name =>
    [name, { meta: await loadJSON(`${CONF.hero}${name}.json`), texture: await loadTexture(`${CONF.hero}${name}.png`, false) }]));
  for (const [name, sheet] of loaded) sheets[name] = sheet;   // ordre de dessin : corps d'abord
  return { decor, sheets };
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
    depthTest: false, depthWrite: false,
    uniforms: {
      map: { value: texture }, flip: { value: flip ? 1 : 0 },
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
  moveTo(x, y) { this.mesh.position.set(Math.round(x) + this.w / 2, -(Math.round(y) + this.h / 2), 0); }
}

// Pose une pièce : son ancre (coin de pixel) tombe en `point` (miroir horizontal possible).
function placeAt(sprite, meta, point, flip) {
  const p = topLeftFor(point, { x: meta.anchor_x, y: meta.anchor_y }, meta.width, flip);
  sprite.moveTo(p.x, p.y);
}

// Salle 5 × 5 : coin au fond, murs arrière droit (cases (g, 0)) et gauche (miroir, cases (0, g)),
// l'arche dans le mur droit, une torche par mur (variantes à torche cuite, ruling R20 ; le mur sans
// torche ailleurs), mur en ruine sur une partie des arêtes avant.
const BACK_RIGHT = [null, 'mur_arriere_droit_c', 'arche_grille', 'mur_arriere_droit', 'mur_arriere_droit_c'];
const BACK_LEFT = [null, 'mur_arriere_droit_c', 'mur_arriere_droit_c', 'mur_arriere_droit_b', 'mur_arriere_droit_c'];
const FRONT_LEFT = [0, 1, 3];     // cases (g, ROOM − 1)
const FRONT_RIGHT = [0, 2, 3];    // cases (ROOM − 1, g), miroir
const PROPS = [['tonneau', 0, 1], ['coffre', 1, 0], ['pilier', 4, 0]];

function buildRoom(decor, scene, lightUniforms) {
  const groups = { floor: [], back: [], inside: [], front: [] };
  const blocked = new Set();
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
    groups[group].push({ gx, gy, layer, sprite: s });
    // Flamme cuite → lumière de la salle (centre du pixel de flamme, en pixels de jeu).
    for (const [x, y] of lights) {
      flames.push({ x: Math.round(p.x) + (flip ? meta.width - 1 - x : x) + 0.5, y: Math.round(p.y) + y + 0.5 });
    }
    return s;
  };

  for (let gx = 0; gx < ROOM; gx++) {
    for (let gy = 0; gy < ROOM; gy++) {
      add('floor', (gx * 7 + gy * 13) % 3 === 0 ? 'sol_dalles_b' : 'sol_dalles_a', gx, gy);
    }
  }
  add('floor', 'squelette_sol', 1, 3, 1);

  add('back', 'mur_arriere_coin', 0, 0, -1);
  for (let g = 1; g < ROOM; g++) {
    add('back', BACK_RIGHT[g], g, 0);
    add('back', BACK_LEFT[g], 0, g, 0, true);          // mur arrière gauche = miroir
  }
  for (const [name, gx, gy] of PROPS) {
    add('inside', name, gx, gy);
    blocked.add(`${gx},${gy}`);
  }
  for (const g of FRONT_LEFT) add('front', 'mur_avant_ruine', g, ROOM - 1);
  for (const g of FRONT_RIGHT) add('front', 'mur_avant_ruine', ROOM - 1, g, 0, true);
  return { groups, blocked, flames };
}

// Plus court chemin sur la grille, 8 directions, sans couper les coins.
function findPath(from, to, blocked) {
  const key = (x, y) => `${x},${y}`;
  const free = (x, y) => x >= 0 && y >= 0 && x < ROOM && y < ROOM && !blocked.has(key(x, y));
  if (!free(to.gx, to.gy)) return null;
  const prev = new Map([[key(from.gx, from.gy), null]]);
  const queue = [[from.gx, from.gy]];
  while (queue.length) {
    const [x, y] = queue.shift();
    if (x === to.gx && y === to.gy) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!free(nx, ny) || prev.has(key(nx, ny))) continue;
      if (dx && dy && (!free(x + dx, y) || !free(x, y + dy))) continue;
      prev.set(key(nx, ny), [x, y]);
      queue.push([nx, ny]);
    }
  }
  if (!prev.has(key(to.gx, to.gy))) return null;
  const path = [];
  for (let p = [to.gx, to.gy]; p; p = prev.get(key(...p))) path.unshift({ gx: p[0], gy: p[1] });
  return path.slice(1);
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

// Le canvas couvre toute la zone sûre, à la résolution exacte de l'écran (un pixel de canvas = un
// pixel physique : le navigateur ne rééchantillonne rien). L'image de jeu y est dessinée au facteur
// entier `scale`, centrée, à un décalage entier en pixels physiques.
function layout(canvas, ui, renderer) {
  const safe = canvas.parentElement;
  const dpr = window.devicePixelRatio || 1;
  const cw = safe.clientWidth, ch = safe.clientHeight;
  const bw = Math.round(cw * dpr), bh = Math.round(ch * dpr);
  renderer.setPixelRatio(1);
  renderer.setSize(bw, bh, false);
  Object.assign(canvas.style, { width: `${cw}px`, height: `${ch}px`, left: '0px', top: '0px' });
  const scale = integerScale(cw, ch, dpr, GAME);
  const pw = GAME.w * scale, ph = GAME.h * scale;
  const ox = Math.floor((bw - pw) / 2), oy = Math.floor((bh - ph) / 2);   // haut-gauche, pixels physiques
  const uiTop = (oy + ph * UI_TOP / GAME.h) / dpr;
  Object.assign(ui.style, {
    left: `${ox / dpr}px`, top: `${uiTop}px`, width: `${pw / dpr}px`, height: `${(oy + ph) / dpr - uiTop}px`,
  });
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

  const { decor, sheets } = await loadAssets();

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
      return { x: c.x, y: c.y - 20 * K, ...(i < src.length ? src[i] : {}) };
    });
  }
  const lit = litFlames(room.flames, MAX_LIGHTS);
  if (lit.dropped) console.warn(`${lit.dropped} flamme(s) sans lumière (au plus ${MAX_LIGHTS - 1})`);
  const flames = lit.kept;

  const hero = new HeroLayers(renderer, sheets);
  const heroSprite = new Sprite(hero.texture, hero.cell.w, hero.cell.h, lightUniforms);
  scene.add(heroSprite.mesh);
  const player = { gx: 2, gy: 2, path: [], dir: 0, action: 'idle' };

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
  // d'URL (gardée au changement de densité), sinon la première pièce de chaque emplacement.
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
  function applyWorn() {
    hero.setWorn(worn);
    for (const [name, b] of buttons) b.setAttribute('aria-pressed', String(worn.includes(name)));
  }
  applyWorn();

  // Densité de pixels : recharge la page avec l'autre jeu d'assets, même tenue.
  const pixels = document.getElementById('pixels');
  pixels.textContent = `Pixels : ${DENSITY === 'fin' ? 'fins' : 'gros'}`;
  pixels.addEventListener('click', () => {
    const other = DENSITY === 'fin' ? 'gros' : 'fin';
    location.hash = `pixels=${other}&tenue=${encodeURIComponent(worn.join(','))}`;
    location.reload();
  });

  document.getElementById('attaque').addEventListener('click', () => {
    player.path = [];
    player.gx = Math.round(player.gx); player.gy = Math.round(player.gy);
    player.action = 'attack';
    hero.play('attack', player.dir);
    hero.state.t = 0;
  });

  const debug = document.getElementById('debug');
  const relayout = () => {
    const v = layout(canvas, ui, renderer);
    debug.textContent = `pixels ${DENSITY} · échelle ×${v.scale} · dpr ${v.dpr} · ${GAME.w}×${GAME.h}`;
    return v;
  };
  let view = relayout();
  addEventListener('resize', () => { view = relayout(); });

  // Toucher une dalle : le héros y va.
  canvas.addEventListener('pointerdown', e => {
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) * view.dpr - view.ox) / view.scale;
    const y = ((e.clientY - r.top) * view.dpr - view.oy) / view.scale;
    const t = screenToGrid(x - ORIGIN.x, y - ORIGIN.y);
    const from = { gx: Math.round(player.gx), gy: Math.round(player.gy) };
    const path = findPath(from, t, room.blocked);
    if (!path || !path.length) return;
    player.path = path;
    player.action = 'walk';
  });

  // Braises qui montent des torches.
  const sparks = [];
  let clock = performance.now(), time = 0, flickerStep = -1, flicker = [];

  function step(dt) {
    time += dt;
    // Déplacement.
    if (player.action === 'walk') {
      let move = dt * 2.6;   // cases par seconde
      while (move > 0 && player.path.length) {
        const n = player.path[0];
        const dx = n.gx - player.gx, dy = n.gy - player.gy, d = Math.hypot(dx, dy);
        if (d > 1e-6) player.dir = directionIndex(dx, dy);
        if (d <= move) { player.gx = n.gx; player.gy = n.gy; player.path.shift(); move -= d; }
        else { player.gx += dx / d * move; player.gy += dy / d * move; move = 0; }
      }
      if (!player.path.length) player.action = 'idle';
    }
    if (player.action === 'attack' && hero.finished) player.action = 'idle';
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
      lights[i].set(f.x, f.y + 14 * K, 92 * K * (0.94 + 0.06 * flicker[i]), 2.0 * flicker[i]);
      colors[i].copy(TORCH);
      glows[i].set(f.x, f.y, (16 + 3 * flicker[i]) * K, 0.9 * flicker[i]);
    });
    const feet = tileCenter(player.gx, player.gy);
    const k = flames.length;
    lights[k].set(feet.x, feet.y - 16 * K, 60 * K, 1.5 * (0.9 + 0.1 * (flicker[0] ?? 1)));   // lumière qui suit le héros
    colors[k].setRGB(1.0, 0.68, 0.38);

    // Braises.
    if (room.flames.length && Math.random() < dt * 7) {
      const f = room.flames[Math.floor(Math.random() * room.flames.length)];
      sparks.push({ x: f.x + (Math.random() * 4 - 2) * K, y: f.y - 2 * K, vx: (Math.random() * 6 - 3) * K, vy: -(10 + Math.random() * 10) * K, life: 0.6 + Math.random() * 0.7, age: 0 });
    }
    for (const p of sparks) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    while (sparks.length && sparks[0].age > sparks[0].life) sparks.shift();
    const su = post.material.uniforms.sparks.value;
    su.forEach((v, i) => {
      const p = sparks[i];
      v.set(p ? p.x : 0, p ? p.y : 0, p ? Math.max(0, 1 - p.age / p.life) : 0);
    });
  }

  function render() {
    hero.draw();
    // Héros : pixel d'ancre (le sol sous ses pieds) sur sa position, arrondie au pixel de jeu.
    const at = topLeftFor(tileCenter(player.gx, player.gy), hero.anchor, hero.cell.w);
    heroSprite.moveTo(at.x, at.y);
    // Ordre du peintre : sol, murs du fond, intérieur (héros compris), mur avant.
    let order = 0;
    const heroItem = { gx: player.gx, gy: player.gy, layer: 0, sprite: heroSprite };
    for (const group of ['floor', 'back', 'inside', 'front']) {
      const list = group === 'inside' ? [...room.groups.inside, heroItem] : room.groups[group];
      for (const it of drawOrder(list)) it.sprite.mesh.renderOrder = order++;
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
    const dt = Math.min(0.1, (now - clock) / 1000);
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
    hero, player, density: DENSITY, game: GAME, origin: ORIGIN,
    tileCenter,
    setWorn(names) { worn = names; applyWorn(); },
    /** Part d'une pièce seule qui reste visible une fois composée avec le corps (image `frame`, direction `dir`). */
    layerCoverage(item, dir, frame = 0) {
      const { w, h } = hero.cell;
      const saved = { ...hero.state };
      const read = names => {
        hero.setWorn(names);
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
      applyWorn();
      return { total, kept, ratio: total ? kept / total : 0 };
    },
    /** Flammes des torches (pixels de jeu) et couleur d'un pixel de l'image de jeu (y vers le bas). */
    /** Nombre d'images affichées depuis le chargement. */
    get frames() { return frames; },
    flameCount: room.flames.length,
    flames: room.flames.map(f => ({ x: Math.floor(f.x), y: Math.floor(f.y) })),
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
      s.moveTo(x, y);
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
