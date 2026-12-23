// Héros en calques : chaque pièce (corps, casque, épée…) est un atlas couleur + profondeur produit
// par la fabrique (pack.py, ruling R32). Les calques portés sont composés par test de profondeur dans
// une cible de rendu de la taille d'une cellule, puis cette cible est posée dans la scène comme un
// seul sprite (HeroLayers.texture).
//
// Atlas : par animation, direction et image, un rectangle [x, y, w, h, ox, oy] : couleur en (x, y),
// profondeur en (x + w, y) (R = profondeur 1..255, plus grand = plus proche), le rectangle posé en
// (ox, oy) dans la cellule ; w = 0 : image vide. `depth: false` dans le JSON : planche seule (monstre
// d'exploration), sans profondeur à droite des couleurs.
//
// Mémoire (R32) : seuls le corps et les pièces portées sont chargés ; une pièce retirée est libérée
// (texture et matériau) ; une pièce choisie est chargée et envoyée au GPU (renderer.initTexture) avant
// d'être affichée — l'ancienne tenue reste à l'écran pendant ce temps, l'animation continue.
import * as THREE from 'three';

const VERTEX = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Lecture texel à texel (aucun filtrage) ; profondeur de la planche → gl_FragDepth. À égalité, le
// calque dessiné en dernier l'emporte (LessEqual) : l'équipement, dessiné après le corps.
const FRAGMENT = /* glsl */`
uniform sampler2D sheet;
uniform ivec2 cell;
uniform ivec4 rect;      // x, y, w, h du rectangle couleur dans l'atlas (profondeur en x + w)
uniform ivec2 offset;    // place du rectangle dans la cellule
uniform bool flatSheet;  // planche sans profondeur
out vec4 fragColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 t = ivec2(p.x, cell.y - 1 - p.y) - offset;
  if (t.x < 0 || t.y < 0 || t.x >= rect.z || t.y >= rect.w) discard;
  vec4 c = texelFetch(sheet, rect.xy + t, 0);
  if (c.a < 0.5) discard;
  float d = flatSheet ? 0.5 : texelFetch(sheet, rect.xy + ivec2(rect.z, 0) + t, 0).r;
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
  const animsOf = m => JSON.stringify(Object.entries(m.anims).map(([n, a]) => [n, a.frames, a.loop, a.fps]));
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
   * @param {{meta: object, texture: THREE.Texture}} corps  planche du corps (toujours chargée)
   * @param {{names: string[], load: (name: string) => Promise<{meta: object, texture: THREE.Texture}>}} source
   *   tous les calques disponibles (corps d'abord ; l'ordre est l'ordre de dessin) et leur chargement.
   */
  constructor(renderer, corps, { names, load }) {
    if (!corps) throw new Error('planche « corps » manquante');
    this.renderer = renderer;
    this.names = ['corps', ...names.filter(n => n !== 'corps')];
    this.load = load;
    this.meta = corps.meta;
    const [w, h] = this.meta.cell;
    this.cell = { w, h };
    this.anchor = { x: this.meta.anchor[0], y: this.meta.anchor[1] };
    this.target = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthBuffer: true, generateMipmaps: false,
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.PlaneGeometry(2, 2);
    this.layers = {};
    this.loading = new Map();
    this.wanted = [];
    this.request = 0;
    this.addLayer('corps', corps);
    this.worn = [];
    this.state = { name: null, mode: 'still', dir: 0, t: 0 };
    this.play('idle', 0);
  }

  /** Noms des pièces d'équipement disponibles (hors corps), dans l'ordre de dessin. */
  get items() { return this.names.filter(n => n !== 'corps'); }

  /** Texture du héros composé, à poser dans la scène (ancre = this.anchor). */
  get texture() { return this.target.texture; }

  /** Mémoire GPU des calques chargés et de la cible de composition (octets, RGBA 8 bits). */
  get textureSizes() {
    const sizes = Object.entries(this.layers).map(([name, l]) => {
      const img = l.texture.image;
      return { name, w: img.width, h: img.height };
    });
    return [...sizes, { name: 'composition', w: this.cell.w, h: this.cell.h }];
  }

  addLayer(name, { meta, texture }) {
    if (name !== 'corps') checkLayers({ corps: { meta: this.meta }, [name]: { meta } });
    texture.magFilter = texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      depthTest: true, depthWrite: true, depthFunc: THREE.LessEqualDepth,
      uniforms: {
        sheet: { value: texture },
        cell: { value: new THREE.Vector2(this.cell.w, this.cell.h) },
        rect: { value: new THREE.Vector4() },
        offset: { value: new THREE.Vector2() },
        flatSheet: { value: meta.depth === false },
      },
    });
    // Envoi au GPU maintenant, pas au premier affichage (à-coup de plusieurs centaines de ms sinon).
    this.renderer.initTexture(texture);
    const mesh = new THREE.Mesh(this.quad, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = this.names.indexOf(name);
    mesh.visible = name === 'corps';
    this.layers[name] = { mesh, meta, texture };
    this.scene.add(mesh);
  }

  removeLayer(name) {
    const layer = this.layers[name];
    if (!layer || name === 'corps') return;
    this.scene.remove(layer.mesh);
    layer.mesh.material.dispose();
    layer.texture.dispose();
    delete this.layers[name];
  }

  /**
   * Libère tout ce que ce héros a mis sur le GPU : calques (matériaux et planches), cible de composition,
   * rectangle de dessin. Une pièce encore en chargement est libérée à son arrivée (ensure) ; un
   * setWorn en cours résout à faux. Une planche partagée (créatures d'une même espèce en combat) peut
   * être libérée plusieurs fois sans dommage.
   */
  dispose() {
    this.wanted = [];
    this.request++;
    for (const layer of Object.values(this.layers)) {
      this.scene.remove(layer.mesh);
      layer.mesh.material.dispose();
      layer.texture.dispose();
    }
    this.layers = {};
    this.target.dispose();
    this.quad.dispose();
  }

  /** Charge un calque s'il ne l'est pas (un seul chargement à la fois par calque). */
  ensure(name) {
    if (this.layers[name]) return Promise.resolve();
    if (!this.loading.has(name)) {
      this.loading.set(name, this.load(name).then(sheet => {
        this.loading.delete(name);
        if (this.wanted.includes(name)) this.addLayer(name, sheet);
        else sheet.texture.dispose();        // plus demandé entre-temps
      }).catch(err => { this.loading.delete(name); throw Object.assign(err, { piece: name }); }));
    }
    return this.loading.get(name);
  }

  /**
   * Porte les pièces `names` (les autres sont libérées). Résout à vrai une fois la tenue affichée, à
   * faux si une demande plus récente l'a remplacée ; d'ici là, la tenue précédente reste affichée. Une pièce
   * pas chargée : rejette (`err.piece`), et la tenue précédente reste.
   */
  async setWorn(names) {
    const wanted = names.filter(n => this.items.includes(n));
    const request = ++this.request;
    this.wanted = wanted;
    await Promise.all(wanted.map(n => this.ensure(n)));
    if (request !== this.request) return false;
    for (const name of Object.keys(this.layers)) if (name !== 'corps' && !wanted.includes(name)) this.removeLayer(name);
    this.worn = wanted;
    this.show(wanted);
    return true;
  }

  /** Affiche le corps et les calques chargés de `names` (sans rien charger ni libérer). */
  show(names) {
    for (const [name, layer] of Object.entries(this.layers)) {
      layer.mesh.visible = name === 'corps' || names.includes(name);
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
    const frame = this.frame;
    for (const layer of Object.values(this.layers)) {
      const [x, y, w, h, ox, oy] = layer.meta.anims[this.state.name].rects[this.state.dir][frame];
      const u = layer.mesh.material.uniforms;
      u.rect.value.set(x, y, w, h);
      u.offset.value.set(ox, oy);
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
