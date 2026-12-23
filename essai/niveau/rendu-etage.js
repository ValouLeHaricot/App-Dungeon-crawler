// Rendu d'un étage généré (etage.js) avec les pièces de décor : sols, murs du fond hauts, murs bas en
// ruine devant, arches aux entrées de couloir, torches, accessoires, coffres, escalier. À chaque image,
// `update` ne laisse visibles que les sprites à l'écran et déjà vus (brouillard), allume les torches
// les plus proches et rend translucide ce qui passe devant un acteur.
//
// Repère : une case (gx, gy) a son mur du fond « nord » sur l'arête gy − ½ (pièce telle quelle) et son
// mur « ouest » sur l'arête gx − ½ (pièce en miroir) ; murs bas sur les arêtes sud (gy + ½) et est (gx + ½,
// miroir). Chaque pièce debout a une emprise au sol `box` { x0, x1, y0, y1 } (cases), qui donne l'ordre
// du peintre : A est derrière B si A finit avant que B commence, en x ou en y.
import * as THREE from 'three';
import { gridToScreen } from '../iso.js';
import { placeDecor, lightFlames, torchFlicker } from '../rendu.js';
import { isBlocked } from './etage.js';
import { visibility, exitCells, Fog, DIM } from './brouillard.js';

export const MAX_TORCHES = 4;             // torches allumées en même temps
// Opacité d'un décor devant un acteur (R35 ; rulings N13, N16) : plus il est haut, plus il s'efface.
export const SEE_THROUGH = 0.45;          // murs bas, tonneaux, coffres
export const WALL_SEE_THROUGH = 0.2;      // murs du fond et arches
export const PILLAR_SEE_THROUGH = 0.3;
const STAIRS_LIGHT = MAX_TORCHES + 1;     // lumière de l'escalier ouvert (MAX_TORCHES : celle du héros, main.js)
const STAIRS_COLOR = { r: 1.0, g: 0.78, b: 0.46 };
const FOG_TIME = 0.35;                    // s : une case passe du noir à l'éclairé
const TORCH_TIME = 0.4;                   // s : une torche s'allume ou s'éteint
const FADE_TIME = 0.15;                   // s : un mur devient translucide
const DIM_TORCH_PENALTY = 3;              // cases : une torche en vue passe avant une torche hors de vue
const TORCH_STICKINESS = 0.75;            // cases : avantage d'une torche déjà allumée (pas d'aller-retour)
const FACE = 81;                          // px : longueur de la face d'un mur (au-delà, son chant)
const WALL_DEPTH = 0.35, LOW_DEPTH = 0.12;   // cases : épaisseur des murs
const HALL_RUINS = 35;                    // % des arêtes avant d'un couloir qui gardent un mur bas (salle : toutes,
                                          // une arête avant nue y est donc toujours une sortie)

const BARE = 'mur_arriere_nu', BANNER = 'mur_arriere_droit_c';
const TORCH_WALLS = ['mur_arriere_droit', 'mur_arriere_droit_b'];
export const FLOOR_DECOR_NAMES = [
  'sol_dalles_a', 'sol_dalles_b', 'escalier', 'escalier_ferme', BARE, BANNER, ...TORCH_WALLS, 'arche_ouverte',
  'mur_arriere_coin', 'mur_bout', 'mur_avant_ruine', 'pilier', 'tonneau', 'coffre', 'coffre_ouvert', 'squelette_sol',
];

const key = (gx, gy) => `${gx},${gy}`;
const isFloor = (f, gx, gy) => gx >= 0 && gy >= 0 && gx < f.w && gy < f.h && f.floor[gy * f.w + gx] === 1;
const hash = (gx, gy, k) => (Math.imul(gx * 73 + gy * 179 + k * 31 + 7, 0x9e3779b1) >>> 0) % 100;

// --- plan des pièces (pur) --------------------------------------------------------------------------

/**
 * Pièces d'un étage : { group: 'floor' | 'back' | 'inside' | 'front', kind, name, gx, gy, flip, cut?, box? }.
 * `cut` : le mur continue sur la case suivante, son chant n'est pas dessiné. Sans `box` : à plat au sol.
 */
export function floorPieces(floor) {
  const rooms = new Set(floor.rooms.flatMap(r => Array.from({ length: r.w * r.h }, (_, i) => key(r.x + i % r.w, r.y + Math.floor(i / r.w)))));
  const sided = list => new Map(list.map((m, i) => [`${key(m.gx, m.gy)},${m.side}`, i]));
  const torches = sided(floor.torches), banners = sided(floor.props.filter(p => p.name === 'banniere_rouge'));
  const north = (x, y) => isFloor(floor, x, y) && !isFloor(floor, x, y - 1);
  const west = (x, y) => isFloor(floor, x, y) && !isFloor(floor, x - 1, y);
  const archNorth = (x, y) => rooms.has(key(x, y)) && isFloor(floor, x, y - 1) && !rooms.has(key(x, y - 1));
  const archWest = (x, y) => rooms.has(key(x, y)) && isFloor(floor, x - 1, y) && !rooms.has(key(x - 1, y));
  // Un mur qui commence juste après une ouverture (ni mur ni arche avant lui, pas d'angle) : son bout nu est
  // coupé net, un pilier le ferme.
  const northStarts = (x, y) => north(x, y) && !west(x, y) && !north(x - 1, y) && !archNorth(x - 1, y);
  const westStarts = (x, y) => west(x, y) && !north(x, y) && !west(x, y - 1) && !archWest(x, y - 1);
  // Le chant d'un mur ne se voit qu'au bout de sa rangée (murs et arches).
  const northGoesOn = (x, y) => north(x + 1, y) || archNorth(x + 1, y), westGoesOn = (x, y) => west(x, y + 1) || archWest(x, y + 1);
  const out = [];

  for (let gy = 0; gy < floor.h; gy++) {
    for (let gx = 0; gx < floor.w; gx++) {
      if (!isFloor(floor, gx, gy)) continue;
      const cell = { gx, gy }, inRoom = rooms.has(key(gx, gy));
      const backWall = flip => {
        const at = `${key(gx, gy)},${flip ? 'left' : 'right'}`;
        const name = torches.has(at) ? TORCH_WALLS[torches.get(at) % 2] : banners.has(at) ? BANNER : BARE;
        const [side, arch, goesOn] = flip ? [west, archWest, westGoesOn] : [north, archNorth, northGoesOn];
        const piece = { group: 'back', ...cell, flip, cut: goesOn(gx, gy), box: backBox(cell, flip) };
        if (side(gx, gy)) out.push({ ...piece, kind: 'wall', name });
        else if (arch(gx, gy)) out.push({ ...piece, kind: 'arch', name: 'arche_ouverte' });
      };
      if (gx === floor.stairs.gx && gy === floor.stairs.gy) {
        for (const name of ['escalier_ferme', 'escalier']) out.push({ group: 'floor', kind: 'stairs', name, ...cell, flip: !north(gx, gy) });
      } else {
        out.push({ group: 'floor', kind: 'ground', name: (gx * 7 + gy * 13) % 3 === 0 ? 'sol_dalles_b' : 'sol_dalles_a', ...cell, flip: false });
      }
      backWall(false);
      backWall(true);
      const bare = northStarts(gx, gy) || westStarts(gx, gy);
      if (bare || (north(gx, gy) && west(gx, gy))) {
        out.push({ group: 'back', kind: 'corner', name: bare ? 'mur_bout' : 'mur_arriere_coin', ...cell, flip: northStarts(gx, gy),
          box: { x0: gx - 0.5, x1: gx - 0.45, y0: gy - 0.5, y1: gy - 0.45 } });
      }
      const ruins = inRoom ? 100 : HALL_RUINS;
      if (!isFloor(floor, gx, gy + 1) && hash(gx, gy, 1) < ruins) {
        out.push({ group: 'front', kind: 'low', name: 'mur_avant_ruine', ...cell, flip: false,
          box: { x0: gx - 0.5, x1: gx + 0.5, y0: gy + 0.5 - LOW_DEPTH, y1: gy + 0.5 } });
      }
      if (!isFloor(floor, gx + 1, gy) && hash(gx, gy, 2) < ruins) {
        out.push({ group: 'front', kind: 'low', name: 'mur_avant_ruine', ...cell, flip: true,
          box: { x0: gx + 0.5 - LOW_DEPTH, x1: gx + 0.5, y0: gy - 0.5, y1: gy + 0.5 - LOW_DEPTH } });
      }
    }
  }
  const standing = (kind, name, { gx, gy }, half = 0.25) => out.push({ group: 'inside', kind, name, gx, gy, flip: false,
    box: { x0: gx - half, x1: gx + half, y0: gy - half, y1: gy + half } });
  for (const p of floor.props) {
    if (p.name === 'squelette_sol') out.push({ group: 'floor', kind: 'flat', name: p.name, gx: p.gx, gy: p.gy, flip: false });
    else if (p.name !== 'banniere_rouge') standing('prop', p.name, p);     // bannière : dessinée dans son mur
  }
  for (const c of floor.chests) {
    standing('chest', 'coffre', c);
    standing('chest', 'coffre_ouvert', c);
  }
  return out;
}

const backBox = ({ gx, gy }, flip) => (flip
  ? { x0: gx - 0.5 - WALL_DEPTH, x1: gx - 0.5, y0: gy - 0.5, y1: gy + 0.5 }
  : { x0: gx - 0.5, x1: gx + 0.5, y0: gy - 0.5 - WALL_DEPTH, y1: gy - 0.5 });

/**
 * Case infranchissable pour moveWithCollision : `true` (case entière : hors sol, escalier fermé), l'empreinte
 * au sol d'un accessoire ou d'un coffre, même ouvert (R36), ou `false`.
 */
export function collision(floor, decor) {
  const blocked = isBlocked(floor), sizes = new Map();
  for (const p of floor.props) if (decor[p.name]?.meta.footprint) sizes.set(key(p.gx, p.gy), decor[p.name].meta.footprint);
  for (const c of floor.chests) sizes.set(key(c.gx, c.gy), decor.coffre.meta.footprint);
  return (gx, gy) => {
    if (gx === floor.stairs.gx && gy === floor.stairs.gy) return !floor.stairs.open;
    return isFloor(floor, gx, gy) ? sizes.get(key(gx, gy)) ?? blocked(gx, gy) : true;
  };
}

// --- ordre du peintre -------------------------------------------------------------------------------

/** Emprise `a` derrière l'emprise `b` : elle finit avant que `b` commence, en x ou en y. */
export const isBehind = (a, b) => a.x1 <= b.x0 + 1e-6 || a.y1 <= b.y0 + 1e-6;
const depth = b => b.x0 + b.x1 + b.y0 + b.y1;
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Vrai si `a` se dessine avant `b` ; si le sol ne tranche pas, le plus loin d'abord. */
function drawnBefore(a, b) {
  const ab = isBehind(a, b), ba = isBehind(b, a);
  return ab === ba ? depth(a) < depth(b) : ab;
}

/** Pièces debout rangées de l'arrière vers l'avant, pour toutes celles qui se recouvrent à l'écran. */
function paintOrder(pieces) {
  const list = [...pieces].sort((a, b) => depth(a.box) - depth(b.box));
  const after = list.map(() => []), waiting = list.map(() => 0);
  list.forEach((a, i) => {
    for (let j = i + 1; j < list.length; j++) {
      if (!overlaps(a.sprite, list[j].sprite)) continue;
      const [first, last] = drawnBefore(list[j].box, a.box) ? [j, i] : [i, j];
      after[first].push(last);
      waiting[last]++;
    }
  });
  const out = [], left = new Set(list.keys());
  while (left.size) {
    // La plus lointaine que rien ne doit précéder (à défaut, impossible ici : la plus lointaine).
    let next = left.values().next().value;
    for (const i of left) if (waiting[i] === 0) { next = i; break; }
    left.delete(next);
    for (const j of after[next]) waiting[j]--;
    out.push(list[next]);
  }
  return out;
}

/**
 * Insère un acteur dans `list` (pièces et acteurs déjà rangés) : passent après lui ce qui est devant
 * lui, et ce qui doit rester devant ces pièces-là. Renvoie { list, front } (`front` : décor devant lui).
 */
function insertActor(list, actor) {
  const before = [], later = [], front = [];
  for (const it of list) {
    const covers = overlaps(it.sprite, actor.sprite) && drawnBefore(actor.box, it.box);
    if (covers) front.push(it);
    (covers || later.some(l => overlaps(l.sprite, it.sprite)) ? later : before).push(it);
  }
  return { list: [...before, actor, ...later], front };
}

const isBackWall = p => p.kind === 'wall' || p.kind === 'arch';

/** La pièce recouvre-t-elle la silhouette `s` ? Un mur est un parallélogramme : base en pente 1 pour 2. */
function hides(piece, s) {
  const { x, y, w, h } = piece.sprite;
  if (!overlaps(piece.sprite, s)) return false;
  if (!isBackWall(piece)) return true;
  // Colonnes du mur sous la silhouette, comptées depuis son bout le plus haut.
  const from = piece.flip ? x + w - (s.x + s.w) : s.x - x, to = piece.flip ? x + w - s.x : s.x + s.w - x;
  const drop = col => (FACE - Math.min(FACE, Math.max(0, col))) / 2;
  return s.y < y + h - drop(to) && s.y + s.h > y + FACE / 2 - drop(from);
}

// --- torches ----------------------------------------------------------------------------------------

/** Au plus MAX_TORCHES torches allumées : les plus proches ; une remplacée s'éteint avant que l'autre s'allume. */
class Torches {
  constructor(flames) {
    this.flames = flames;
    this.slots = Array.from({ length: MAX_TORCHES }, () => ({ flame: null, level: 0 }));
  }

  get active() { return this.slots.filter(s => s.flame); }

  update(hero, shade, dt) {
    const lit = new Set(this.active.map(s => s.flame));
    const cost = f => Math.hypot(f.gx - hero.gx, f.gy - hero.gy)
      + (shade(f.gx, f.gy) < 1 ? DIM_TORCH_PENALTY : 0) - (lit.has(f) ? TORCH_STICKINESS : 0);
    const wanted = this.flames.filter(f => shade(f.gx, f.gy) > 0).map(f => ({ f, c: cost(f) }))
      .sort((a, b) => a.c - b.c).slice(0, MAX_TORCHES).map(o => o.f);
    const step = dt / TORCH_TIME;
    for (const s of this.slots) {
      if (!s.flame || wanted.includes(s.flame)) continue;
      s.level = Math.max(0, s.level - step);
      if (s.level === 0) s.flame = null;
    }
    const waiting = wanted.filter(f => !this.slots.some(s => s.flame === f));
    for (const s of this.slots) {
      if (!s.flame) s.flame = waiting.shift() ?? null;
      if (wanted.includes(s.flame)) s.level = Math.min(1, s.level + step);
    }
  }
}

// --- étage ------------------------------------------------------------------------------------------

const approach = (from, to, step) => (from < to ? Math.min(to, from + step) : Math.max(to, from - step));

/**
 * Construit l'étage dans `scene`. `decor` : { nom: { meta, texture } } (textures partagées, jamais
 * libérées ici). Renvoie { group, pieces, flames, torches, fog, levelAt, update, dispose }.
 */
export function buildFloor(decor, scene, lightUniforms, floor) {
  const group = new THREE.Group();
  const flames = [];
  const chests = new Map(floor.chests.map(c => [key(c.gx, c.gy), c]));
  const placed = floorPieces(floor).map(p => {
    const { sprite, flames: lit } = placeDecor(decor[p.name], p.name, gridToScreen(p.gx, p.gy), lightUniforms, p.flip);
    if (p.cut) sprite.cut = FACE;
    sprite.mesh.matrixAutoUpdate = false;
    sprite.mesh.updateMatrix();
    group.add(sprite.mesh);
    const piece = { ...p, sprite, fade: 1 };
    flames.push(...lit.map(f => ({ ...f, gx: p.gx, gy: p.gy, piece })));
    return piece;
  });
  scene.add(group);

  // Sol d'abord (dalles, puis ce qui est posé à plat), puis les pièces debout, de l'arrière vers l'avant.
  const flat = placed.filter(p => !p.box).sort((a, b) => (a.kind === 'flat') - (b.kind === 'flat') || (a.gx + a.gy) - (b.gx + b.gy));
  const standing = paintOrder(placed.filter(p => p.box));
  const pieces = [...flat, ...standing];

  // Escalier et coffres : ni le mur haut d'un couloir voisin ni un mur bas ne les cache quand ils sont en vue.
  const goals = [floor.stairs, ...floor.chests].map(({ gx, gy }) => {
    const c = gridToScreen(gx, gy), shape = { x: c.x - 50, y: c.y - 30, w: 100, h: 60 }, box = { x0: gx, x1: gx, y0: gy, y1: gy };
    return { gx, gy, walls: standing.filter(p => p.group !== 'inside' && drawnBefore(box, p.box) && hides(p, shape)) };
  });

  const fog = new Fog(), torches = new Torches(flames);
  const levels = new Float64Array(floor.w * floor.h);     // éclat affiché de chaque case, en fondu
  const levelAt = (gx, gy) => (isFloor(floor, gx, gy) ? levels[gy * floor.w + gx] : 0);
  const noGlow = lightUniforms.lights.value.map(() => new THREE.Vector4());
  let here = null, time = 0;

  /** Brouillard : cases vues depuis `hero`, éclat des cases rapproché de sa valeur. */
  function updateFog(hero, dt) {
    const cell = key(Math.floor(hero.gx + 0.5), Math.floor(hero.gy + 0.5));
    if (cell !== here) { here = cell; fog.update(visibility(floor, hero), exitCells(floor, hero)); }
    for (let i = 0; i < levels.length; i++) {
      if (!floor.floor[i]) continue;
      const target = fog.shade(i % floor.w, Math.floor(i / floor.w));
      if (levels[i] !== target) levels[i] = Math.abs(levels[i] - target) < 1e-3 ? target : approach(levels[i], target, dt / FOG_TIME);
    }
  }

  const shown = p => (p.kind === 'chest' ? !!chests.get(key(p.gx, p.gy)).open === (p.name === 'coffre_ouvert')
    : p.kind === 'stairs' ? !!floor.stairs.open === (p.name === 'escalier') : true);

  /**
   * Une image. `dt` : secondes écoulées (par défaut infini : tout de suite dans l'état final) ; `screen` :
   * fenêtre de jeu { x, y, w, h } en pixels du monde (absente : tout est à l'écran) ; `actors` : { gx, gy,
   * sprite, half, h } (silhouette autour des pieds, px) dont `update` fixe l'ordre de dessin ; `glows`,
   * `flicker` et `toScreen` : voir lightFlames.
   */
  function update(hero, { dt = Infinity, screen = null, actors = [], glows = noGlow, flicker = null, toScreen = (x, y) => ({ x, y }) } = {}) {
    if (dt !== Infinity) time += dt;
    updateFog(hero, dt);
    torches.update(hero, (gx, gy) => fog.shade(gx, gy), dt);

    let order = 0, list = [];
    const alive = [];
    for (const p of pieces) {
      const level = levelAt(p.gx, p.gy), { sprite } = p;
      const visible = sprite.mesh.visible = level > 0 && (!screen || overlaps(sprite, screen)) && shown(p);
      if (!visible) { p.fade = 1; continue; }
      sprite.shade = Math.max(DIM, level);
      p.veil = Math.min(1, level / DIM);          // jamais vue → vue : elle apparaît
      alive.push(p);
      if (p.box) list.push(p); else sprite.mesh.renderOrder = order++;
    }
    const covering = new Map();              // pièce → opacité voulue
    const seeThrough = over => {
      // Murs l'un derrière l'autre : chacun plus transparent, pour que l'ensemble laisse voir autant qu'un seul.
      const planes = new Set(over.filter(isBackWall).map(p => (p.flip ? `x${p.gx}` : `y${p.gy}`))).size;
      for (const p of over) {
        const opacity = isBackWall(p) || p.kind === 'corner' ? 1 - (1 - WALL_SEE_THROUGH) ** (1 / Math.max(1, planes))
          : p.name === 'pilier' ? PILLAR_SEE_THROUGH : SEE_THROUGH;
        covering.set(p, Math.min(opacity, covering.get(p) ?? 1));
      }
    };
    for (const a of [...actors].sort((p, q) => (p.gx + p.gy) - (q.gx + q.gy))) {
      const body = gridToScreen(a.gx, a.gy);
      const actor = { sprite: a.sprite, box: { x0: a.gx, x1: a.gx, y0: a.gy, y1: a.gy } };
      const placedActor = insertActor(list, actor);
      list = placedActor.list;
      if (!a.sprite.mesh.visible) continue;
      const shape = { x: body.x - a.half, y: body.y - a.h, w: 2 * a.half, h: a.h };
      seeThrough(placedActor.front.filter(p => p.kind && hides(p, shape)));
    }
    for (const { gx, gy, walls } of goals) if (fog.shade(gx, gy) === 1) seeThrough(walls.filter(p => p.sprite.mesh.visible));
    for (const it of list) it.sprite.mesh.renderOrder = order++;
    for (const p of alive) {
      p.fade = approach(p.fade, covering.get(p) ?? 1, dt / FADE_TIME);
      p.sprite.opacity = p.fade * p.veil;
    }

    // Une torche n'éclaire qu'une fois sa case vue ; son halo s'assombrit avec elle, et s'efface avec son mur.
    const lights = lightUniforms.lights.value;
    const burning = torches.active.map(({ flame, level }) => {
      const seen = levelAt(flame.gx, flame.gy);
      return { ...flame, level: level * Math.min(1, seen / DIM), haze: level * seen * (flame.piece?.fade ?? 1) };
    });
    lightFlames(burning, flicker ?? torchFlicker(Math.floor(time * 12), MAX_TORCHES), lightUniforms, glows, toScreen);
    for (let i = burning.length; i < lights.length; i++) { lights[i].set(0, 0, 0, 0); glows[i].set(0, 0, 0, 0); }

    // Escalier ouvert : une lueur monte de la trémie, qui respire lentement.
    if (floor.stairs.open) {
      const c = gridToScreen(floor.stairs.gx, floor.stairs.gy), seen = levelAt(floor.stairs.gx, floor.stairs.gy);
      const breath = seen * (0.85 + 0.15 * Math.sin(time * 2.4)), at = toScreen(c.x, c.y);
      lights[STAIRS_LIGHT].set(c.x, c.y, 130, 1.6 * breath);
      lightUniforms.lightColors.value[STAIRS_LIGHT].copy(STAIRS_COLOR);
      glows[STAIRS_LIGHT].set(at.x, at.y - 6, 70, 0.75 * breath);
    }
  }

  function dispose() {
    scene.remove(group);
    for (const p of pieces) p.sprite.mesh.material.dispose();
  }

  return { group, pieces, flames, torches, fog, levelAt, update, dispose };
}
