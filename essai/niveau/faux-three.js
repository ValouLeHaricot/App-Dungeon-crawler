// Tests seulement : à importer d'abord ; les modules qui importent 'three', ensuite, par `await import`.
import { registerHooks } from 'node:module';

// Three.js vient de la carte d'import du navigateur : ici, une scène factice, sans GPU, avec le peu que
// le rendu en utilise.
const FAKE_THREE = `
class Vec { constructor(...v) { this.set(...v); } set(x = 0, y = 0, z = 0, w = 0) { Object.assign(this, { x, y, z, w }); return this; } }
export class Vector2 extends Vec {} export class Vector3 extends Vec {} export class Vector4 extends Vec {}
export class Color { constructor(r, g, b) { Object.assign(this, { r, g, b }); } copy(c) { return Object.assign(this, c); } }
export class Group { constructor() { this.children = []; } add(o) { this.children.push(o); } remove(o) { this.children = this.children.filter(c => c !== o); } }
export class Scene extends Group {}
export class Mesh { constructor(geometry, material) { Object.assign(this, { geometry, material, visible: true, renderOrder: 0, position: new Vec(), scale: new Vec() }); } updateMatrix() {} }
export class ShaderMaterial { constructor(o) { Object.assign(this, o); this.disposed = false; } dispose() { this.disposed = true; } }
export class PlaneGeometry { dispose() {} } export class OrthographicCamera {} export class WebGLRenderTarget { constructor() { this.texture = {}; } setSize() {} dispose() {} } export class TextureLoader {}
export const GLSL3 = '300 es', NearestFilter = 0;`;
registerHooks({
  resolve: (name, context, next) => (name === 'three'
    ? { url: `data:text/javascript,${encodeURIComponent(FAKE_THREE)}`, shortCircuit: true } : next(name, context)),
});
