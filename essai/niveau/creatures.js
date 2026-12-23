// Monstres de l'étage à l'écran : une planche d'exploration par espèce (AtlasPool, monstre.js), un sprite
// par monstre. Un monstre dont la planche n'est pas en place dort : ni dessiné, ni animé, ni dangereux.
import { HeroLayers } from '../hero.js';
import { gridToScreen, topLeftFor } from '../iso.js';
import { AtlasPool } from '../monstre.js';
import { textureBytes } from '../memoire.js';
import { loadJSON, loadTexture, Sprite } from '../rendu.js';

const FADE = 0.25;                // s : un monstre sort du brouillard ou y rentre
const GLOW_RADIUS = 2.5;          // yeux de la goule : pixels émissifs autour de chaque point (comme en combat)
const SAME_KIND = 6;              // monstres d'une espèce sur un étage, au plus (une cible de composition chacun)
const NO_GLOW = [];

const folder = id => `monstres/${id}/exploration/`;

/** JSON des planches d'exploration de toutes les espèces : { id: meta }. */
export async function loadCreatureSheets() {
  const ids = Object.keys(await loadJSON('monstres/index.json'));
  return Object.fromEntries(await Promise.all(ids.map(async id => [id, await loadJSON(`${folder(id)}corps.json`)])));
}

/** Octets GPU qu'une espèce occupe au plus en exploration : { id: octets }. */
export const creatureSizes = sheets => Object.fromEntries(Object.entries(sheets).map(([id, m]) => (
  [id, textureBytes(...m.atlas) + SAME_KIND * textureBytes(...m.cell)])));

export class Creatures {
  /** `onFail(id, erreur)` : planche pas chargée ; `onArrive(id)` : planche en place. */
  constructor({ renderer, scene, lightUniforms, sheets, onFail, onArrive }) {
    Object.assign(this, { renderer, scene, lightUniforms, sheets });
    this.pool = new AtlasPool({
      load: async id => {
        const texture = await loadTexture(`${folder(id)}corps.png`, false);
        await texture.image.decode?.();                    // décodée hors du fil de la page, avant l'envoi au GPU
        return texture;
      },
      turn: () => new Promise(resolve => requestAnimationFrame(resolve)),
      attach: (id, texture) => {
        renderer.initTexture(texture);
        onArrive(id);
        return { texture, views: new Map() };
      },
      dispose: atlas => {
        for (const { layers, sprite } of atlas.views.values()) {
          scene.remove(sprite.mesh);
          sprite.mesh.material.dispose();
          layers.dispose();
        }
        atlas.texture.dispose();
      },
      onFail,
    });
  }

  awake(id) { return this.pool.get(id) !== null; }

  /** Textures sur le GPU, pour la ligne de débogage : [{ w, h }]. */
  get textureSizes() {
    return [...this.pool.atlases.values()].flatMap(({ texture, views }) => (
      [{ w: texture.image.width, h: texture.image.height }, ...[...views.values()].map(v => v.layers.cell)]));
  }

  /** Vue du monstre `foe` ({ index, id, ai }), ou null si sa planche n'est pas en place. */
  viewOf(foe) {
    const atlas = this.pool.get(foe.id);
    if (!atlas) return null;
    if (!atlas.views.has(foe.index)) {
      const layers = new HeroLayers(this.renderer, { meta: this.sheets[foe.id], texture: atlas.texture },
        { names: ['corps'], load: () => Promise.reject(new Error('une seule planche')) });
      const sprite = new Sprite(layers.texture, layers.cell.w, layers.cell.h, this.lightUniforms);
      sprite.mesh.visible = false;
      this.scene.add(sprite.mesh);
      atlas.views.set(foe.index, { layers, sprite, shown: 0, glow: NO_GLOW });
    }
    return atlas.views.get(foe.index);
  }

  /**
   * Anime et pose `foe` ; `visible` : il est en vue (sinon il s'efface). Renvoie son sprite, ou null s'il n'a
   * rien à dessiner.
   */
  draw(foe, visible, dt) {
    const view = this.viewOf(foe);
    if (!view) return null;
    const { layers, sprite } = view, { ai } = foe;
    layers.play(ai.anim, ai.dir);
    if (dt !== Infinity) layers.update(dt);
    const step = dt / FADE;
    view.shown = Math.max(0, Math.min(1, view.shown + (visible ? step : -step)));
    sprite.opacity = view.shown;
    sprite.mesh.visible = view.shown > 0;
    view.glow = NO_GLOW;
    if (!view.shown) return null;
    layers.draw();
    const glow = layers.meta.anims[layers.state.name].glow?.[layers.state.dir]?.[layers.frame] ?? NO_GLOW;
    sprite.mesh.material.uniforms.spots.value.forEach((v, i) => (glow[i] ? v.set(glow[i][0] + 0.5, glow[i][1] + 0.5, GLOW_RADIUS) : v.set(0, 0, 0)));
    const at = topLeftFor(gridToScreen(ai.gx, ai.gy), layers.anchor, layers.cell.w);
    sprite.moveTo(at.x, at.y);
    view.glow = glow.map(([x, y]) => ({ x: sprite.x + x, y: sprite.y + y }));
    return sprite;
  }
}
