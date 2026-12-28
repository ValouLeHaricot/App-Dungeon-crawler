// Rendu partagé par la salle d'exploration (main.js) et l'écran de combat (combat/scene.js) : sprites
// éclairés par les torches (paliers tramés, flammes cuites émissives), post-traitement (halo des
// flammes, braises, coins assombris), chargement des planches. Déplacé tel quel de main.js (tâche 6),
// plus une teinte par sprite (`tint`, coup reçu) et un éclair d'écran (`flash`, La Crypte).
import * as THREE from 'three';
import { TILE, topLeftFor, placePoint, decorPlace } from './iso.js';
import { loadBlob, unreadable } from './chargement.js';

export const DK = TILE.w / 36;                      // pixels de jeu par pixel « gros » du décor
// Rayon (pixels de jeu) autour d'une flamme déclarée dans lequel les pixels couleur de flamme sont
// émissifs (ni assombris ni éclairés) ; ailleurs, la même couleur est éclairée normalement.
export const FLAME_RADIUS = 3 * DK;
export const MAX_SPOTS = 2;

// --- lumière ---------------------------------------------------------------------------------
export const AMBIENT = new THREE.Color(0.38, 0.32, 0.33);   // recalé (tâche 8) : héros Meshy aux textures sombres
export const TORCH = new THREE.Color(1.0, 0.56, 0.24);
export const MAX_LIGHTS = 6, MAX_SPARKS = 24;

export const SPRITE_VERTEX = /* glsl */`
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

export const SPRITE_FRAGMENT = /* glsl */`
uniform sampler2D map;
uniform float flip;
uniform vec2 texSize;                    // taille de l'image (pixels de jeu)
uniform vec3 spots[${MAX_SPOTS}];        // flammes cuites : x, y (pixels de l'image), rayon (0 = aucune)
uniform vec3 ambient;
uniform vec4 lights[${MAX_LIGHTS}];      // x, y, rayon, intensité
uniform vec3 lightColors[${MAX_LIGHTS}];
uniform float opacity;                   // < 1 : décor devant le héros (R35)
uniform float shade;                     // brouillard : 1 = en vue, moins = assombri, flammes comprises
uniform float cut;                       // colonnes de l'image dessinées (px, pièce non mirrorée)
uniform vec4 tint;                       // couleur, part (coup reçu : le sprite vire au rouge ou au blanc)
varying vec2 vUv;
varying vec2 vPos;
out vec4 fragColor;
${BAYER}
void main() {
  vec4 c = texture(map, vec2(flip > 0.5 ? 1.0 - vUv.x : vUv.x, vUv.y));
  if (c.a < 0.5 || (flip > 0.5 ? 1.0 - vUv.x : vUv.x) * texSize.x > cut) discard;
  // Flamme cuite (orange/jaune très clairs, près d'une flamme déclarée) : elle éclaire, rien ne
  // l'assombrit. Ailleurs, les mêmes couleurs (reflets d'armure, crème, pierre éclairée) sont
  // éclairées normalement.
  if (c.r > 0.9 && c.g > 0.55) {
    vec2 t = vec2(flip > 0.5 ? 1.0 - vUv.x : vUv.x, 1.0 - vUv.y) * texSize;
    for (int i = 0; i < ${MAX_SPOTS}; i++) {
      if (spots[i].z > 0.0 && length(t - spots[i].xy) <= spots[i].z) { fragColor = vec4(mix(c.rgb, tint.rgb, tint.a) * shade, opacity); return; }
    }
  }
  vec3 light = ambient;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec2 d = (vPos - lights[i].xy) * vec2(1.0, 1.6);
    float f = clamp(1.0 - length(d) / max(lights[i].z, 1.0), 0.0, 1.0);
    light += lightColors[i] * lights[i].w * f * f;
  }
  light = floor(light * 9.0 + 0.5) / 9.0;   // paliers nets, sans dégradé
  fragColor = vec4(mix(min(c.rgb * light, vec3(1.0)), tint.rgb, tint.a) * shade, opacity);
}`;

export const POST_VERTEX = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export const POST_FRAGMENT = /* glsl */`
uniform sampler2D game;
uniform vec2 size;
uniform vec4 glows[${MAX_LIGHTS}];     // halo dans l'air autour des flammes : x, y, rayon, intensité
uniform vec3 glowColor;
uniform vec3 sparks[${MAX_SPARKS}];    // x, y, éclat (0 = éteinte)
uniform float vignette;                // coins assombris : 1, ou 0 (décor peint, qui porte déjà sa lumière)
uniform vec3 flash;                    // éclair d'écran ajouté (La Crypte : rouge orangé), par paliers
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
  c *= 1.0 - floor(clamp(dot(v, v) * 2.2 - 0.25, 0.0, 0.75) * 4.0 + bayer4(p)) / 4.0 * 0.6 * vignette;
  c += floor(flash * 4.0 + bayer4(p) * 0.999) / 4.0;
  fragColor = vec4(min(c, vec3(1.0)), 1.0);
}`;


// --- chargement ------------------------------------------------------------------------------
/** Texture d'une image (décodée hors du fil de la page). */
export async function loadTexture(path, flipY = true) {
  const url = URL.createObjectURL(await loadBlob(path)), image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(unreadable(path));
      image.src = url;
    });
    await image.decode().catch(() => {});       // d'avance seulement : l'image s'affiche de toute façon
  } finally {
    URL.revokeObjectURL(url);
  }
  const t = new THREE.Texture(image);
  t.flipY = flipY;
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** Image décodée hors du fil de la page (rien sur le GPU), pour `sheetTexture`. */
export async function loadBitmap(path) {
  const blob = await loadBlob(path);
  return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    .catch(() => { throw unreadable(path); });
}

const STRIP_BYTES = 3 * 2 ** 20;                    // ≈ ce qui s'envoie au GPU sans faire sauter une image

/**
 * Grande planche envoyée au GPU par bandes, sans figer la page (22 Mo d'un coup : plusieurs images de
 * retard). Renvoie { texture, steps } : place prise tout de suite, une bande par `next()` de `steps()`.
 */
export function sheetTexture(renderer, bitmap) {
  const { width, height } = bitmap;
  const texture = new THREE.DataTexture(null, width, height);
  texture.source.dataReady = false;                 // place seulement : les bandes la remplissent
  texture.unpackAlignment = 4;
  texture.needsUpdate = true;
  renderer.initTexture(texture);
  const rows = Math.max(1, Math.floor(STRIP_BYTES / (4 * width)));
  return {
    texture,
    * steps() {
      const source = new THREE.Texture(bitmap);
      try {
        for (let y = 0; y < height; y += rows) {
          const strip = new THREE.Box2(new THREE.Vector2(0, y), new THREE.Vector2(width, Math.min(height, y + rows)));
          renderer.copyTextureToTexture(source, texture, strip, new THREE.Vector2(0, y));
          yield;
        }
      } finally {
        bitmap.close();
      }
    },
  };
}

// `flames` : flammes cuites de l'image [[x, y], …] (pixel central de chaque flamme : colonne, rangée de
// l'image non mirrorée).
export function makeSpriteMaterial(texture, w, h, lightUniforms, flip = false, flames = []) {
  const spots = Array.from({ length: MAX_SPOTS }, (_, i) =>
    flames[i] ? new THREE.Vector3(flames[i][0] + 0.5, flames[i][1] + 0.5, FLAME_RADIUS) : new THREE.Vector3());
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SPRITE_VERTEX, fragmentShader: SPRITE_FRAGMENT,
    // Tous transparents : une seule liste triée par renderOrder (ordre du peintre), translucides compris.
    depthTest: false, depthWrite: false, transparent: true,
    uniforms: {
      map: { value: texture }, flip: { value: flip ? 1 : 0 }, opacity: { value: 1 }, shade: { value: 1 }, cut: { value: w }, tint: { value: new THREE.Vector4(0, 0, 0, 0) },
      texSize: { value: new THREE.Vector2(w, h) }, spots: { value: spots }, ...lightUniforms,
    },
  });
}

export const QUAD = new THREE.PlaneGeometry(1, 1);

export class Sprite {
  constructor(texture, w, h, lightUniforms, flip = false, flames = []) {
    this.mesh = new THREE.Mesh(QUAD, makeSpriteMaterial(texture, w, h, lightUniforms, flip, flames));
    this.mesh.frustumCulled = false;
    this.mesh.scale.set(w, h, 1);
    this.w = w; this.h = h;
  }
  /** L'image change de taille (jeu de planches du chevalier). */
  resize(w, h) {
    if (w === this.w && h === this.h) return;
    const { texSize, cut } = this.mesh.material.uniforms;
    texSize.value.set(w, h);
    cut.value = w;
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
  set shade(v) { this.mesh.material.uniforms.shade.value = v; }
  get shade() { return this.mesh.material.uniforms.shade.value; }
  set cut(v) { this.mesh.material.uniforms.cut.value = v; }
}

// Pose une pièce de décor sur la case de centre `center` (placement `place` et ancre de l'index du
// décor, miroir possible). Renvoie le sprite et ses flammes cuites en pixels de jeu ; `ground` : le sol
// au pied du mur sous la flamme (base de la face, pente 1 pour 2 depuis le point d'ancre au coin de la
// case), d'où la lumière éclaire la salle même quand la torche est haut sur un mur haut (R35).
export function placeDecor(piece, name, center, lightUniforms, flip = false) {
  const { meta, texture } = piece;
  const lights = meta.lights ?? [];
  if (lights.length > MAX_SPOTS) {
    console.warn(`${name} : ${lights.length} flammes déclarées, seules les ${MAX_SPOTS} premières sont émissives`);
  }
  const sprite = new Sprite(texture, meta.width, meta.height, lightUniforms, flip, lights);
  const anchor = placePoint(center, decorPlace(name, meta), flip);
  const p = topLeftFor(anchor, { x: meta.anchor_x, y: meta.anchor_y }, meta.width, flip);
  sprite.moveTo(p.x, p.y);
  const flames = lights.map(([x, y]) => {
    const fx = Math.round(p.x) + (flip ? meta.width - 1 - x : x) + 0.5;
    return { x: fx, y: Math.round(p.y) + y + 0.5, ground: anchor.y - Math.abs(anchor.x - fx) / 2 };
  });
  return { sprite, flames };
}

/** Ombre de contact : ellipse au sol en pixels (demi-axes `rx`, `ry`), plus dense au milieu. */
export function shadowTexture(rx, ry) {
  const px = new Uint8Array(4 * 2 * rx * 2 * ry);
  for (let y = 0; y < 2 * ry; y++) {
    for (let x = 0; x < 2 * rx; x++) {
      const d = Math.hypot((x + 0.5 - rx) / rx, (y + 0.5 - ry) / ry);
      px.set([3, 3, 11, d > 1 ? 0 : d > 0.72 ? 77 : 140], 4 * (y * 2 * rx + x));
    }
  }
  const t = new THREE.DataTexture(px, 2 * rx, 2 * ry);
  t.needsUpdate = true;
  return t;
}

export function makeLightUniforms() {
  return {
    ambient: { value: AMBIENT },
    lights: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) },
    lightColors: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Color(0, 0, 0)) },
  };
}

// Passe finale : l'image de jeu (pixels de jeu) agrandie au facteur entier sur l'écran.
export function makePost(gameTarget, size, { vignette = 1 } = {}) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: POST_VERTEX, fragmentShader: POST_FRAGMENT,
    depthTest: false, depthWrite: false,
    uniforms: {
      game: { value: gameTarget.texture },
      size: { value: new THREE.Vector2(size.w, size.h) },
      glows: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) },
      glowColor: { value: new THREE.Color(0.55, 0.26, 0.08) },
      sparks: { value: Array.from({ length: MAX_SPARKS }, () => new THREE.Vector3()) },
      flash: { value: new THREE.Vector3() },
      vignette: { value: vignette },
    },
  }));
  mesh.frustumCulled = false;
  return { mesh, scene: new THREE.Scene().add(mesh), uniforms: mesh.material.uniforms };
}

// Scintillement des torches, à 12 pas par seconde comme les animations : facteur par flamme.
export function torchFlicker(step, count) {
  return Array.from({ length: count }, (_, i) => 0.82 + 0.18 * Math.abs(Math.sin(step * 1.7 + i * 2.3) * Math.sin(step * 0.63 + i)));
}

// Lumières des flammes (sol au pied du mur) et halo dans l'air ; `toScreen` : pixels du monde → pixels de
// la fenêtre de jeu. Une flamme peut porter `level` (0 à 1 : elle
// s'allume ou s'éteint) et `haze` (idem pour son halo ; par défaut `level`).
export function lightFlames(flames, flicker, lightUniforms, glows, toScreen) {
  const lights = lightUniforms.lights.value, colors = lightUniforms.lightColors.value;
  flames.forEach((f, i) => {
    const level = f.level ?? 1;
    lights[i].set(f.x, f.ground !== undefined ? f.ground - 6 * DK : f.y + 14 * DK, 92 * DK * (0.94 + 0.06 * flicker[i]), 2.0 * flicker[i] * level);
    colors[i].copy(TORCH);
    const s = toScreen(f.x, f.y);
    glows[i].set(s.x, s.y, (16 + 3 * flicker[i]) * DK, 0.9 * flicker[i] * (f.haze ?? level));
  });
}
