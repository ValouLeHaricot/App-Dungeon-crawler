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
// (texture et matériau) ; une pièce choisie s'affiche dès qu'elle est chargée, sans attendre les autres : celle
// qu'elle remplace reste à l'écran jusque-là, puis quitte le GPU juste avant qu'elle y entre (jamais les deux).
//
// Jeux de planches : chaque style d'arme a le sien (corps, casques, plastrons, arme ; combat/styles.js), de cellule et
// d'animations différentes. Changer de style charge tout le jeu voulu hors du GPU ; l'ancien reste à l'écran jusque-là,
// puis tout change d'un coup : jamais deux jeux mêlés, ni sur le chevalier ni sur le GPU.
import * as THREE from 'three';
import { slotOf } from './memoire.js';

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
   * @param {{id?: string, names: string[], load: (name: string) => Promise<{meta: object, texture: THREE.Texture}>}} source
   *   jeu de planches : son nom, tous les calques disponibles (corps d'abord ; l'ordre est l'ordre de dessin) et leur chargement.
   */
  constructor(renderer, corps, source) {
    if (!corps) throw new Error('planche « corps » manquante');
    this.renderer = renderer;
    this.adopt(source, corps.meta);
    this.target = new THREE.WebGLRenderTarget(this.cell.w, this.cell.h, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
      depthBuffer: true, generateMipmaps: false,
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.PlaneGeometry(2, 2);
    this.layers = {};
    this.next = null;             // jeu de planches demandé, en chargement : { source, sheets, ready }
    this.waiting = new Map();     // pièces arrivées, pas encore sur le GPU
    this.parked = false;
    this.wanted = [];
    this.request = 0;
    this.addLayer('corps', corps);
    this.worn = [];
    this.state = { name: null, mode: 'still', dir: 0, t: 0 };
    this.play('idle', 0);
  }

  /** Prend le jeu `source`, dont la planche du corps a pour description `meta`. */
  adopt(source, meta) {
    this.source = source;
    this.names = ['corps', ...source.names.filter(n => n !== 'corps')];
    this.meta = meta;
    this.cell = { w: meta.cell[0], h: meta.cell[1] };
    this.anchor = { x: meta.anchor[0], y: meta.anchor[1] };
    this.loading = new Map();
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
   * rectangle de dessin. Une pièce encore en chargement est libérée à son arrivée (settle) ; un
   * setWorn en cours résout à faux. Une planche partagée (créatures d'une même espèce en combat) peut
   * être libérée plusieurs fois sans dommage.
   */
  dispose() {
    this.wanted = [];
    this.next = null;
    this.request++;
    for (const layer of Object.values(this.layers)) {
      this.scene.remove(layer.mesh);
      layer.mesh.material.dispose();
      layer.texture.dispose();
    }
    this.layers = {};
    this.worn = [];
    this.settle();
    this.target.dispose();
    this.quad.dispose();
  }

  /** Charge un calque s'il ne l'est pas (un seul chargement à la fois par calque) ; il s'affiche en arrivant (settle). */
  ensure(name) {
    if (this.layers[name] || this.waiting.has(name)) return Promise.resolve();
    const { source, loading } = this;
    if (!loading.has(name)) {
      loading.set(name, source.load(name).then(sheet => {
        if (source !== this.source) { sheet.texture.dispose(); return; }        // jeu quitté entre-temps
        try {
          checkLayers({ corps: { meta: this.meta }, [name]: sheet });
        } catch (err) {
          sheet.texture.dispose();
          throw err;
        }
        loading.delete(name);
        this.waiting.set(name, sheet);
        this.settle();
      }).catch(err => { loading.delete(name); throw Object.assign(err, { piece: name }); }));
    }
    return loading.get(name);
  }

  /**
   * Accorde calques et GPU à la tenue voulue : chaque pièce prête est affichée, une pièce en retard laisse à l'écran
   * celle qu'elle remplace, tout le reste est libéré — avant d'envoyer les nouvelles au GPU.
   */
  settle() {
    if (this.parked) return;
    if (this.next?.ready) this.swap();
    for (const [name, { texture }] of this.waiting) {
      if (this.wanted.includes(name)) continue;
      texture.dispose();
      this.waiting.delete(name);
    }
    const ready = this.wanted.filter(n => this.layers[n] || this.waiting.has(n));
    const late = this.wanted.filter(n => !ready.includes(n)).map(slotOf);
    const shown = [...this.worn.filter(n => !this.wanted.includes(n) && late.includes(slotOf(n))), ...ready];
    for (const name of Object.keys(this.layers)) if (!shown.includes(name)) this.removeLayer(name);
    for (const [name, sheet] of this.waiting) this.addLayer(name, sheet);
    this.waiting.clear();
    this.worn = shown;
    this.show(shown);
  }

  /** Retire toutes les planches du GPU (combat) ; une pièce qui arrive d'ici `unpark` attend, hors du GPU. */
  park() {
    this.parked = true;
    for (const { texture } of Object.values(this.layers)) texture.dispose();
  }

  unpark() {
    this.parked = false;
    this.settle();
    for (const { texture } of Object.values(this.layers)) this.renderer.initTexture(texture);
  }

  /**
   * Porte les pièces `names` du jeu `source` ; `worn` : ce qui est à l'écran. Résout à vrai une fois toute la tenue
   * arrivée, à faux si une demande plus récente l'a remplacée. Une pièce pas chargée : rejette (`err.piece`) ; celle
   * d'avant reste. Un autre jeu pas chargé en entier : rejette (`err.set`) ; toute la tenue d'avant reste.
   */
  async setWorn(names, source = this.source) {
    const request = ++this.request;
    if (source.id !== this.source.id) return this.fetchSet(names, source, request);
    this.next = null;
    this.wanted = names.filter(n => this.items.includes(n));
    this.settle();
    await Promise.all(this.wanted.map(n => this.ensure(n)));
    return request === this.request;
  }

  /** Charge en entier la tenue `names` du jeu `source`, puis change de jeu (swap). */
  async fetchSet(names, source, request) {
    if (this.next?.source.id !== source.id) this.next = { source, sheets: new Map() };
    const { next } = this, wanted = ['corps', ...names.filter(n => n !== 'corps' && source.names.includes(n))];
    next.ready = null;
    for (const name of wanted) if (!next.sheets.has(name)) next.sheets.set(name, source.load(name));
    try {
      const ready = Object.fromEntries(await Promise.all(wanted.map(async name => {
        try {
          return [name, await next.sheets.get(name)];
        } catch (err) {
          next.sheets.delete(name);
          throw err;
        }
      })));
      if (request !== this.request) return false;
      checkLayers(ready);
      next.ready = ready;
    } catch (err) {
      if (request !== this.request) return false;
      throw Object.assign(err, { set: true });
    }
    this.settle();
    return true;
  }

  /** Le jeu demandé est là en entier : l'ancien quitte le GPU, le nouveau y entre, d'un seul coup. */
  swap() {
    const { source, ready } = this.next;
    this.next = null;
    for (const [name, layer] of Object.entries(this.layers)) {
      this.scene.remove(layer.mesh);
      layer.mesh.material.dispose();
      layer.texture.dispose();
      delete this.layers[name];
    }
    for (const { texture } of this.waiting.values()) texture.dispose();
    this.waiting.clear();
    this.adopt(source, ready.corps.meta);
    this.target.setSize(this.cell.w, this.cell.h);
    for (const [name, sheet] of Object.entries(ready)) this.addLayer(name, sheet);
    this.wanted = Object.keys(ready).filter(n => n !== 'corps');
    const { wanted, dir, t } = this.state;
    this.state = { wanted, ...resolveAnim(this.meta.anims, wanted), dir, t };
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
