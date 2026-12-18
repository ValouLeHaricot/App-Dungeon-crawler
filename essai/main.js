// Page d'essai : une petite salle isométrique, le héros en calques, lumière de torches.
// Tout est rendu dans une image de 170 × 370 pixels de jeu, affichée à un facteur entier.
import * as THREE from 'three';
import { TILE, gridToScreen, screenToGrid, directionIndex, integerScale, drawOrder } from './iso.js';
import { HeroLayers } from './hero.js';

const GAME = { w: 170, h: 370 };
const UI_TOP = Math.round(GAME.h * 2 / 3);          // bandeau de commandes : tiers bas
const ASSETS = new URL('../assets/', import.meta.url); // chemins relatifs : la page reste publiable telle quelle

// Centre de la case (0, 0) dans la fenêtre de jeu : la salle 6 × 6 et ses murs tiennent dans les deux
// tiers hauts. Les décalages ci-dessous sont en pixels de jeu ; à recaler avec TILE (tâche 8).
const ORIGIN = { x: 85, y: 111 };
const ROOM = 6;

// Où tombe le pixel d'ancre de chaque pièce (milieu de sa rangée la plus basse), par rapport au centre
// de sa case. Valeurs du décor provisoire (`python -m pixel.placeholders --offsets`) ; à recaler
// pour les vraies images nettoyées.
const PLACE = {
  sol_dalles_a: [-1, 7], sol_dalles_b: [-1, 7],
  mur_arriere_droit: [15, 0],   // mur le long du bord haut-droit de la case (gy = −½)
  mur_arriere_coin: [-1, -8],   // poteau d'angle au coin haut de la case
  mur_avant_ruine: [3, 10],     // le long du bord bas-droit (gx = +½)
  arche_grille: [31, 8],        // deux cases le long du bord haut-droit
  pilier: [-1, 5], coffre: [1, 5], tonneau: [-1, 4], squelette_sol: [2, 5],
};
// Objets accrochés : pixel d'ancre par rapport au milieu de la face du mur, au sol.
const MOUNT = { torche_murale: [0, -22], banniere_rouge: [-1, -12] };
// Pièces dont les pixels de flamme ne sont pas assombris (et seulement elles).
const EMISSIVE = new Set(['torche_murale']);

// --- lumière ---------------------------------------------------------------------------------
const AMBIENT = new THREE.Color(0.30, 0.25, 0.27);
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
uniform float emissive;                  // 1 : pièce qui porte une flamme (torche)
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
  // Flamme d'une pièce émissive (orange/jaune très clairs) : elle éclaire, rien ne l'assombrit.
  // Ailleurs, les mêmes couleurs (reflets d'armure, crème de la palette) sont éclairées normalement.
  if (emissive > 0.5 && c.r > 0.9 && c.g > 0.55) { fragColor = vec4(c.rgb, 1.0); return; }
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
  const [decorIndex, heroIndex] = await Promise.all([loadJSON('decor/index.json'), loadJSON('hero/index.json')]);
  const names = Object.keys(PLACE).concat(Object.keys(MOUNT));
  const decor = {};
  await Promise.all(names.map(async name => {
    if (!decorIndex[name]) throw new Error(`pièce de décor « ${name} » absente de decor/index.json`);
    decor[name] = { meta: decorIndex[name], texture: await loadTexture(`decor/${name}.png`) };
  }));
  const sheets = {};
  const layers = ['corps', ...heroIndex.calques.filter(n => n !== 'corps')];
  const loaded = await Promise.all(layers.map(async name =>
    [name, { meta: await loadJSON(`hero/${name}.json`), texture: await loadTexture(`hero/${name}.png`, false) }]));
  for (const [name, sheet] of loaded) sheets[name] = sheet;   // ordre de dessin : corps d'abord
  return { decor, sheets };
}

// --- scène -----------------------------------------------------------------------------------
function tileCenter(gx, gy) {
  const s = gridToScreen(gx, gy);
  return { x: ORIGIN.x + s.x, y: ORIGIN.y + s.y };
}

function makeSpriteMaterial(texture, lightUniforms, flip = false, emissive = false) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SPRITE_VERTEX, fragmentShader: SPRITE_FRAGMENT,
    depthTest: false, depthWrite: false,
    uniforms: { map: { value: texture }, flip: { value: flip ? 1 : 0 }, emissive: { value: emissive ? 1 : 0 }, ...lightUniforms },
  });
}

const QUAD = new THREE.PlaneGeometry(1, 1);

class Sprite {
  constructor(texture, w, h, lightUniforms, flip = false, emissive = false) {
    this.mesh = new THREE.Mesh(QUAD, makeSpriteMaterial(texture, lightUniforms, flip, emissive));
    this.mesh.frustumCulled = false;
    this.mesh.scale.set(w, h, 1);
    this.w = w; this.h = h;
  }
  // Coin haut-gauche en pixels de jeu (entiers : un texel = un pixel).
  moveTo(x, y) { this.mesh.position.set(Math.round(x) + this.w / 2, -(Math.round(y) + this.h / 2), 0); }
}

// Pose une pièce : son pixel d'ancre tombe en `point` (miroir horizontal possible).
function placeAt(sprite, meta, point, flip) {
  const ax = flip ? meta.width - 1 - meta.anchor_x : meta.anchor_x;
  sprite.moveTo(point.x - ax, point.y - meta.anchor_y);
}

function anchorPoint(name, gx, gy, flip) {
  const c = tileCenter(gx, gy);
  const [dx, dy] = PLACE[name];
  return { x: c.x + (flip ? -dx - 1 : dx), y: c.y + dy };
}

function buildRoom(decor, scene, lightUniforms) {
  const groups = { floor: [], back: [], inside: [], front: [] };
  const blocked = new Set();
  const torches = [];
  const add = (group, name, gx, gy, layer = 0, flip = false, point = null) => {
    const { meta, texture } = decor[name];
    const s = new Sprite(texture, meta.width, meta.height, lightUniforms, flip, EMISSIVE.has(name));
    placeAt(s, meta, point ?? anchorPoint(name, gx, gy, flip), flip);
    scene.add(s.mesh);
    groups[group].push({ gx, gy, layer, sprite: s });
    return s;
  };
  // Accroché au milieu de la face du mur arrière droit (flip = false) ou gauche (flip = true).
  const mount = (name, gx, gy, flip) => {
    const c = tileCenter(gx, gy);
    const [dx, dy] = MOUNT[name];
    const p = { x: c.x + (flip ? -TILE.w / 4 - dx - 1 : TILE.w / 4 + dx), y: c.y - TILE.h / 4 + dy };
    add('back', name, gx, gy, 1, flip, p);
    return p;
  };

  for (let gx = 0; gx < ROOM; gx++) {
    for (let gy = 0; gy < ROOM; gy++) {
      add('floor', (gx * 7 + gy * 13) % 3 === 0 ? 'sol_dalles_b' : 'sol_dalles_a', gx, gy);
    }
  }
  add('floor', 'squelette_sol', 1, 4, 1);

  add('back', 'mur_arriere_coin', 0, 0, -1);
  for (let g = 0; g < ROOM; g++) {
    if (g === 2) add('back', 'arche_grille', 2, 0);
    else if (g !== 3) add('back', 'mur_arriere_droit', g, 0);
    add('back', 'mur_arriere_droit', 0, g, 0, true);      // mur arrière gauche = miroir
  }
  torches.push(mount('torche_murale', 4, 0, false));
  torches.push(mount('torche_murale', 0, 2, true));
  mount('banniere_rouge', 0, 4, true);

  for (const [name, gx, gy] of [['pilier', 0, 5], ['tonneau', 1, 0], ['coffre', 5, 1]]) {
    add('inside', name, gx, gy);
    blocked.add(`${gx},${gy}`);
  }
  for (const gy of [0, 1, 3, 4, 5]) add('front', 'mur_avant_ruine', 5, gy);

  // Flamme : quelques pixels au-dessus du pixel d'ancre de la torche.
  const flames = torches.map(p => ({ x: p.x + 0.5, y: p.y - 8 }));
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

  const hero = new HeroLayers(renderer, sheets);
  const heroSprite = new Sprite(hero.texture, hero.cell.w, hero.cell.h, lightUniforms);
  scene.add(heroSprite.mesh);
  const player = { gx: 3, gy: 3, path: [], dir: 0, action: 'idle' };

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

  // Équipement : un bouton par pièce ; une seule pièce par emplacement (casque_1 / casque_2…).
  const items = hero.items;
  let worn = [];
  for (const name of items) if (!worn.some(w => slotOf(w) === slotOf(name))) worn.push(name);
  const buttons = new Map();
  const bar = document.getElementById('equipement');
  for (const name of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = itemLabel(name, items);
    b.addEventListener('click', () => {
      worn = worn.includes(name) ? worn.filter(n => n !== name)
        : [...worn.filter(n => slotOf(n) !== slotOf(name)), name];
      applyWorn();
    });
    bar.append(b);
    buttons.set(name, b);
  }
  function applyWorn() {
    hero.setWorn(worn);
    for (const [name, b] of buttons) b.setAttribute('aria-pressed', String(worn.includes(name)));
  }
  applyWorn();

  document.getElementById('attaque').addEventListener('click', () => {
    player.path = [];
    player.gx = Math.round(player.gx); player.gy = Math.round(player.gy);
    player.action = 'attack';
    hero.play('attack', player.dir);
    hero.state.t = 0;
  });

  let view = layout(canvas, ui, renderer);
  addEventListener('resize', () => { view = layout(canvas, ui, renderer); });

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
      let move = dt * 2.6;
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
      flicker = room.flames.map((_, i) => 0.82 + 0.18 * Math.abs(Math.sin(s * 1.7 + i * 2.3) * Math.sin(s * 0.63 + i)));
    }
    const lights = lightUniforms.lights.value, colors = lightUniforms.lightColors.value;
    const glows = post.material.uniforms.glows.value;
    room.flames.forEach((f, i) => {
      lights[i].set(f.x, f.y + 14, 92 * (0.94 + 0.06 * flicker[i]), 2.0 * flicker[i]);
      colors[i].copy(TORCH);
      glows[i].set(f.x, f.y, 20 + 3 * flicker[i], 0.9 * flicker[i]);
    });
    const feet = tileCenter(player.gx, player.gy);
    const k = room.flames.length;
    lights[k].set(feet.x, feet.y - 10, 56, 0.9 * (0.9 + 0.1 * flicker[0]));
    colors[k].setRGB(1.0, 0.68, 0.38);

    // Braises.
    if (Math.random() < dt * 7) {
      const f = room.flames[Math.floor(Math.random() * room.flames.length)];
      sparks.push({ x: f.x + (Math.random() * 4 - 2), y: f.y - 2, vx: Math.random() * 6 - 3, vy: -(10 + Math.random() * 10), life: 0.6 + Math.random() * 0.7, age: 0 });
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
    const feet = tileCenter(player.gx, player.gy);
    heroSprite.moveTo(feet.x - hero.anchor.x, feet.y - hero.anchor.y);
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

  function frame(now) {
    const dt = Math.min(0.1, (now - clock) / 1000);
    clock = now;
    step(dt);
    render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Accès pour la vérification automatique (capture headless) : pose figée, test casque/corps.
  window.__essai = {
    get view() { return view; },
    hero, player,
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
      const s = new Sprite(tex, 1, 1, lightUniforms, false, emissive);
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
