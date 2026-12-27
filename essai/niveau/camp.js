// Le camp, entre deux parties : l'image peinte (tools/pixel/fond_camp.py), le chevalier de face dans sa tenue près du feu
// qui vacille, « Descendre » ou « Reprendre », et la forge. Les règles sont dans partie.js et forge.js ; main.js choisit
// quand l'écran se montre, et ce que fait un départ.
import * as THREE from 'three';
import { gameViewport, topLeftFor } from '../iso.js';
import { DK, QUAD, TORCH, Sprite, loadTexture, makeLightUniforms, makePost, shadowTexture, torchFlicker } from '../rendu.js';
import { loadJSON, again } from '../chargement.js';
import { icon } from '../icones.js';
import { rarityColor } from './butin.js';
import { forgeRows, forgeUpgrade } from './forge.js';
import { maxHpOf } from './partie.js';

// --- prise de vue (pixels de l'image) -------------------------------------------------------------------
const PICTURE = { w: 512, h: 768 };
/** Pieds du chevalier : sur les dalles éclairées, entre le feu et la porte. */
export const HERO_FEET = { x: 216, y: 376 };
const VIEW = { w: 340, h: 500 };          // plus petite fenêtre de jeu
const LEFT = 42;                          // colonnes de gauche cachées, au plus : au-delà, le foyer serait coupé
const FILL = '#0d080a';                   // sans l'image (perdue) : sa couleur unie, partout
const SHADOW = { rx: 30, ry: 9 };
// Lumière du feu sur l'image (elle porte déjà la sienne : il ne fait qu'y ajouter ce qui vacille) et sur le chevalier.
const FIRELIGHT = { up: -8, r: 175, k: 0.34 }, TORCHLIGHT = { up: -30, r: 90, k: 0.22 };
const HERO_AMBIENT = new THREE.Color(0.8, 0.66, 0.57), HERO_FIRE = { up: -30, r: 270, k: 1.3 };
const HALO = { fire: { r: 13 * DK, k: 0.42 }, torch: { r: 10 * DK, k: 0.3 } };
const SPARKS = 7;                         // braises par seconde

/**
 * Fenêtre de jeu du camp sur un écran de `physW` × `physH` pixels physiques : le facteur entier du combat, ou un de plus
 * quand l'image ne couvrirait pas la largeur (petits téléphones).
 */
export function campViewport(physW, physH) {
  const wide = Math.ceil(physW / PICTURE.w);
  return gameViewport(physW, physH, physH / wide >= VIEW.h ? { ...VIEW, w: Math.min(VIEW.w, physW / wide) } : VIEW);
}

/** Coin haut-gauche de la fenêtre dans l'image : le chevalier au milieu si le foyer n'est pas coupé. */
export const campCorner = view => (view.w > PICTURE.w ? { x: Math.floor((PICTURE.w - view.w) / 2), y: 0 }
  : { x: Math.min(LEFT, PICTURE.w - view.w, Math.max(0, HERO_FEET.x - Math.floor(view.w / 2))), y: 0 });

// --- textes -------------------------------------------------------------------------------------------------

/** Ce que le camp affiche de `game` : bouton principal, précision dessous, cycle (dès le deuxième). */
export function campView(game) {
  const { waiting, run, floorIndex, cycle } = game, max = maxHpOf(game);
  return {
    go: waiting ? 'Descendre' : `Reprendre l’étage ${floorIndex + 1}`,
    detail: waiting ? 'Nouvelle partie' : `Niveau ${run.level} · ${Math.min(run.hp, max)} / ${max} PV`,
    cycle: cycle ? `Cycle ${cycle + 1}` : '',
  };
}

/** Lignes de la forge, pièces portées d'abord : { …forgeRows, worn, gain (ce qui change au niveau suivant), button, price, can }. */
export function forgeView(profile) {
  const rows = forgeRows(profile).map(r => {
    const same = r.now.split(', ');
    return {
      ...r, worn: profile.worn.includes(r.piece),
      gain: r.next ? r.next.split(', ').filter(part => !same.includes(part)).join(', ') : '',
      button: r.cost === null ? 'Niveau max' : r.missing ? `Il manque ${r.missing} or` : 'Améliorer',
      price: r.cost === null ? '' : `${r.cost} or`, can: r.cost !== null && !r.missing,
    };
  });
  return [...rows.filter(r => r.worn), ...rows.filter(r => !r.worn)];
}

// --- forge ----------------------------------------------------------------------------------------------------

export const FORGE_PAUSE = 600;           // ms après un achat pendant lesquelles la forge n'en fait pas d'autre (double toucher)
const LEVELS = [1, 2, 3, 4, 5];

function forgeRow(r, done) {
  const label = done ? `<b>Niveau ${r.level}</b>` : `<b>${r.button}</b>${r.price && `<small>${r.price}</small>`}`;
  return `<li class="${done ? 'f-fait' : ''}">${icon(r.piece)}<div><span class="f-nom" style="color:${rarityColor(r.piece)}">${r.name}</span>
    <span class="f-niveau"><i role="img" aria-label="Niveau ${r.level} sur 5">${LEVELS.map(n => `<i class="${n <= r.level ? 'on' : ''}"></i>`).join('')}</i>${r.worn ? 'Porté' : ''}</span>
    <span class="f-bonus">${r.now}</span>${r.gain && `<span class="f-gain">→ ${r.gain}</span>`}</div>
    <button type="button" data-forge="${r.piece}" ${r.can && !done ? '' : 'disabled'} aria-label="${r.name} : ${r.button}${r.price && `, ${r.price}`}">${label}</button></li>`;
}

/** La forge (DOM) : liste des pièces possédées dans le bas de l'écran. */
export class Forge {
  /** `panel` : élément de la page ; `game` : la partie ; `changed()` : or et niveaux viennent de changer. */
  constructor({ panel, game, changed, later = (f, ms) => setTimeout(f, ms) }) {
    Object.assign(this, { panel, game, changed, later });
    this.open = false;
    this.bought = { piece: null, at: -Infinity };
    panel.addEventListener('click', e => {
      if (e.target.closest('[data-fermer]')) this.toggle(false);
      const piece = e.target.closest('[data-forge]')?.dataset.forge;
      // L'heure du toucher, pas celle où la page le traite : une image longue ne sépare pas un double toucher.
      if (piece && this.open && e.timeStamp - this.bought.at >= FORGE_PAUSE) this.buy(piece, e.timeStamp);
    });
  }

  buy(piece, at) {
    const { profile, ok } = forgeUpgrade(this.game, piece);
    if (!ok) return;
    Object.assign(this.game, { gold: profile.gold, levels: profile.levels });
    this.bought = { piece, at };
    this.changed();
    this.render();
    this.later(() => {
      if (this.bought.at !== at) return;
      this.bought = { piece: null, at };
      this.render();
    }, FORGE_PAUSE);
  }

  toggle(open) {
    this.open = open;
    this.panel.hidden = !open;
    this.render();
  }

  render() {
    if (!this.open) return;
    const top = this.panel.querySelector('ul')?.scrollTop ?? 0;
    this.panel.innerHTML = `<ul>${forgeView(this.game).map(r => forgeRow(r, r.piece === this.bought.piece)).join('')}</ul>
      <button type="button" class="f-fermer" data-fermer>Fermer la forge</button>`;
    const list = this.panel.querySelector('ul');
    if (list) list.scrollTop = top;
  }
}

// --- écran ----------------------------------------------------------------------------------------------------

export class Camp {
  /**
   * `root` : élément #camp (boutons) ; `hero` : HeroLayers du chevalier ; `view` : fenêtre de jeu, lue à chaque image ;
   * `camera`, `gameTarget`, `present(scène finale)` : ceux de main.js ; `leave()` : « Descendre » ; `openForge()`.
   */
  constructor({ renderer, gameTarget, camera, view, present, hero, root, game, leave, openForge }) {
    Object.assign(this, { renderer, gameTarget, camera, view, present, hero, root, game });
    this.time = 0;
    this.sparks = [];
    this.meta = null;             // description de l'image, une fois arrivée
    this.loading = null;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color().setStyle(FILL, THREE.LinearSRGBColorSpace);
    this.ground = { ...makeLightUniforms(), ambient: { value: new THREE.Color(1, 1, 1) } };
    this.onHero = { ...makeLightUniforms(), ambient: { value: HERO_AMBIENT } };
    this.shadow = new THREE.Mesh(QUAD, new THREE.MeshBasicMaterial({ map: shadowTexture(SHADOW.rx, SHADOW.ry), transparent: true, depthTest: false, depthWrite: false }));
    this.shadow.frustumCulled = false;
    this.shadow.scale.set(2 * SHADOW.rx, 2 * SHADOW.ry, 1);
    this.shadow.position.set(HERO_FEET.x, -HERO_FEET.y, 0);
    this.shadow.renderOrder = 1;
    this.sprite = new Sprite(hero.texture, hero.cell.w, hero.cell.h, this.onHero);
    this.sprite.mesh.renderOrder = 2;
    this.scene.add(this.shadow, this.sprite.mesh);
    this.post = makePost(gameTarget, view, { vignette: 0 });
    root.querySelector('.k-go').addEventListener('click', leave);
    root.querySelector('.k-forge').addEventListener('click', openForge);
  }

  /** Charge l'image, une fois. Perdue, le camp reste sur sa couleur unie : il sert quand même ; redemandée au retour suivant. */
  load() {
    this.loading ??= (async () => {
      const [meta, texture] = await Promise.all([again(() => loadJSON('fonds/camp.json')), again(() => loadTexture('fonds/camp.png'))]);
      this.picture = new Sprite(texture, meta.w, meta.h, this.ground);
      this.picture.moveTo(0, 0);
      this.scene.add(this.picture.mesh);
      this.texture = texture;
      this.meta = meta;
    })().catch(err => { console.warn(`camp : ${err.message}`); this.loading = null; });
    return this.loading;
  }

  /** Textures du camp sur le GPU : [{ w, h }]. */
  get textureSizes() { return [{ w: 2 * SHADOW.rx, h: 2 * SHADOW.ry }, ...(this.meta ? [this.meta] : [])]; }

  /** Textes des boutons, d'après la partie. */
  render() {
    const { go, detail, cycle } = campView(this.game), $ = sel => this.root.querySelector(sel);
    $('.k-go > b').textContent = go;
    $('.k-go > small').textContent = detail;
    $('.k-cycle').textContent = cycle;
  }

  /** L'écran se ferme : l'image et l'ombre quittent le GPU (elles y reviennent seules au prochain affichage). */
  hide() {
    this.root.hidden = true;
    this.texture?.dispose();
    this.shadow.material.map.dispose();
  }

  frame(dt) {
    const { hero, view, renderer, meta } = this, corner = campCorner(view);
    this.time += dt;
    hero.play('idle', 0);
    hero.update(dt);
    hero.draw();
    this.sprite.resize(hero.cell.w, hero.cell.h);
    const at = topLeftFor(HERO_FEET, hero.anchor, hero.cell.w);
    this.sprite.moveTo(at.x, at.y);
    if (meta) this.light(meta, corner);
    this.burn(dt, corner);
    this.post.uniforms.size.value.set(view.w, view.h);
    this.camera.position.set(corner.x, -corner.y, 0);
    renderer.setRenderTarget(this.gameTarget);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    this.present(this.post.scene);
  }

  /** Le feu et les deux torches vacillent, à 12 pas par seconde : sol, chevalier, halo. */
  light({ fire, torches }, corner) {
    const flicker = torchFlicker(Math.floor(this.time * 12), 1 + torches.length);
    [fire, ...torches].forEach((f, i) => {
      const lit = i ? TORCHLIGHT : FIRELIGHT, halo = i ? HALO.torch : HALO.fire;
      // Seulement ce qui dépasse le plus faible éclat : le sol ne s'éclaire que quand la flamme monte.
      this.ground.lights.value[i].set(f.x, f.y - lit.up, lit.r, lit.k * (flicker[i] - 0.82) / 0.18);
      this.ground.lightColors.value[i].copy(TORCH);
      this.post.uniforms.glows.value[i].set(f.x - corner.x, f.y - corner.y, halo.r * (0.9 + 0.1 * flicker[i]), halo.k * flicker[i]);
    });
    this.onHero.lights.value[0].set(fire.x, fire.y - HERO_FIRE.up, HERO_FIRE.r, HERO_FIRE.k * flicker[0]);
    this.onHero.lightColors.value[0].copy(TORCH);
  }

  /** Braises qui montent du foyer. */
  burn(dt, corner) {
    const { sparks, meta } = this;
    if (meta && Math.random() < dt * SPARKS) {
      sparks.push({ x: meta.fire.x + (Math.random() * 5 - 2.5) * DK, y: meta.fire.y - 2 * DK, vx: (Math.random() * 6 - 2) * DK, vy: -(9 + Math.random() * 9) * DK, life: 0.8 + Math.random(), age: 0 });
    }
    for (const p of sparks) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    this.sparks = sparks.filter(p => p.age < p.life);
    this.post.uniforms.sparks.value.forEach((v, i) => {
      const p = this.sparks[i];
      v.set(p ? p.x - corner.x : 0, p ? p.y - corner.y : 0, p ? 1 - p.age / p.life : 0);
    });
  }
}
