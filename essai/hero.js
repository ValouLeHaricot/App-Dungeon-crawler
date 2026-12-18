// Héros en calques : chaque pièce (corps, casque, épée…) est une planche couleur + profondeur
// produite par la fabrique (tâche 6). Les calques portés sont composés par test de profondeur dans
// une cible de rendu de la taille d'une cellule, puis cette cible est posée dans la scène comme un
// seul sprite (HeroLayers.texture).
//
// Planche : moitié gauche couleur, moitié droite profondeur (R = profondeur 1..255, plus grand = plus
// proche ; 0 = vide). Cellule (ligne row0 + k, colonne i) à x = i·w, y = (row0 + k)·h ; moitié
// profondeur décalée de cols·w, cols = nombre d'images de l'animation la plus longue.
import * as THREE from 'three';

const VERTEX = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Lecture texel à texel (aucun filtrage) ; profondeur de la planche → gl_FragDepth. À égalité, le
// calque dessiné en dernier l'emporte (LessEqual) : l'équipement, dessiné après le corps.
const FRAGMENT = /* glsl */`
uniform sampler2D sheet;
uniform ivec2 cell;
uniform ivec2 colorOrigin;
uniform ivec2 depthOrigin;
out vec4 fragColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 t = ivec2(p.x, cell.y - 1 - p.y);
  vec4 c = texelFetch(sheet, colorOrigin + t, 0);
  if (c.a < 0.5) discard;
  float d = texelFetch(sheet, depthOrigin + t, 0).r;
  gl_FragDepth = 1.0 - d;
  fragColor = vec4(c.rgb, 1.0);
}`;

// Animation à jouer quand `wanted` manque dans la planche (ex. fixture qui n'a que `bend`) :
// la première disponible — immobile sur sa 1re image pour idle, en boucle pour walk, une fois sinon.
export function resolveAnim(anims, wanted) {
  if (anims[wanted]) return { name: wanted, mode: anims[wanted].loop ? 'loop' : 'once' };
  const first = Object.keys(anims)[0];
  return { name: first, mode: wanted === 'idle' ? 'still' : wanted === 'walk' ? 'loop' : 'once' };
}

// Tous les calques doivent partager cellule, ancre et animations (même rendu de la fabrique) ; sinon
// la composition par profondeur mélangerait des images décalées. Lève une erreur nommant le calque.
export function checkLayers(sheets) {
  const ref = sheets.corps.meta;
  const animsOf = m => JSON.stringify(Object.entries(m.anims).map(([n, a]) => [n, a.frames, a.loop, a.row0, a.fps]));
  for (const [name, { meta }] of Object.entries(sheets)) {
    const diffs = [];
    if (String(meta.cell) !== String(ref.cell)) diffs.push(`cellule ${meta.cell} au lieu de ${ref.cell}`);
    if (String(meta.anchor) !== String(ref.anchor)) diffs.push(`ancre ${meta.anchor} au lieu de ${ref.anchor}`);
    if (animsOf(meta) !== animsOf(ref)) diffs.push('animations différentes de celles du corps');
    if ((meta.directions ?? 8) !== (ref.directions ?? 8)) diffs.push(`${meta.directions} directions au lieu de ${ref.directions}`);
    if (diffs.length) {
      throw new Error(`calque « ${name} » incompatible avec « corps » : ${diffs.join(', ')} — relancer la fabrique avec toutes les pièces ensemble`);
    }
  }
}

export class HeroLayers {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {{[name: string]: {meta: object, texture: THREE.Texture}}} sheets  `corps` obligatoire ;
   *   l'ordre des clés est l'ordre de dessin (corps d'abord).
   */
  constructor(renderer, sheets) {
    if (!sheets.corps) throw new Error('planche « corps » manquante');
    checkLayers(sheets);
    this.renderer = renderer;
    this.meta = sheets.corps.meta;
    const [w, h] = this.meta.cell;
    this.cell = { w, h };
    this.anchor = { x: this.meta.anchor[0], y: this.meta.anchor[1] };
    this.target = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthBuffer: true, generateMipmaps: false,
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.layers = {};
    const quad = new THREE.PlaneGeometry(2, 2);
    Object.entries(sheets).forEach(([name, { meta, texture }], order) => {
      texture.magFilter = texture.minFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
      const material = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader: FRAGMENT,
        depthTest: true, depthWrite: true, depthFunc: THREE.LessEqualDepth,
        uniforms: {
          sheet: { value: texture },
          cell: { value: new THREE.Vector2(w, h) },
          colorOrigin: { value: new THREE.Vector2() },
          depthOrigin: { value: new THREE.Vector2() },
        },
      });
      const mesh = new THREE.Mesh(quad, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      mesh.visible = name === 'corps';
      const cols = Math.max(...Object.values(meta.anims).map(a => a.frames));
      this.layers[name] = { mesh, meta, cols };
      this.scene.add(mesh);
    });
    this.worn = [];
    this.state = { name: null, mode: 'still', dir: 0, t: 0 };
    this.play('idle', 0);
  }

  /** Noms des pièces d'équipement disponibles (hors corps), dans l'ordre de dessin. */
  get items() { return Object.keys(this.layers).filter(n => n !== 'corps'); }

  /** Texture du héros composé, à poser dans la scène (ancre = this.anchor). */
  get texture() { return this.target.texture; }

  setWorn(names) {
    this.worn = names.filter(n => this.layers[n] && n !== 'corps');
    for (const [name, layer] of Object.entries(this.layers)) {
      layer.mesh.visible = name === 'corps' || this.worn.includes(name);
    }
  }

  /** Joue `anim` dans la direction `dir` (0..7) ; ne repart pas de zéro si rien ne change. */
  play(anim, dir = this.state.dir) {
    const r = resolveAnim(this.meta.anims, anim);
    if (this.state.wanted === anim && this.state.name === r.name) { this.state.dir = dir; return; }
    this.state = { wanted: anim, name: r.name, mode: r.mode, dir, t: 0 };
  }

  /** Vrai quand une animation jouée une fois est arrivée au bout. */
  get finished() {
    const a = this.meta.anims[this.state.name];
    return this.state.mode === 'once' && this.state.t * a.fps >= a.frames;
  }

  get frame() {
    const a = this.meta.anims[this.state.name];
    if (this.state.mode === 'still') return 0;
    const i = Math.floor(this.state.t * a.fps);
    return this.state.mode === 'loop' ? i % a.frames : Math.min(i, a.frames - 1);
  }

  update(dt) { this.state.t += dt; }

  draw(target = this.target) {
    const { w, h } = this.cell;
    const frame = this.frame;
    for (const layer of Object.values(this.layers)) {
      const a = layer.meta.anims[this.state.name];
      const row = (a.row0 + this.state.dir) * h;
      const u = layer.mesh.material.uniforms;
      u.colorOrigin.value.set(frame * w, row);
      u.depthOrigin.value.set((layer.cols + frame) * w, row);
    }
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const prevClear = r.getClearAlpha();
    r.setRenderTarget(target);
    r.setClearAlpha(0);
    r.clear(true, true, false);
    r.render(this.scene, this.camera);
    r.setRenderTarget(prev);
    r.setClearAlpha(prevClear);
  }
}
