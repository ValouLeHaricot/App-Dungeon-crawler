// Une partie (spec niveau, section 6) : 3 étages, leurs monstres, le gardien, l'escalier, la mort, la fin.
// Fonctions pures, sans rendu ; `game` est modifié en place.
//
//   game { seed, floorIndex, floor, monsters: [{ id, ai, encounter, alive }], guard: { id, ai, encounter },
//          guardAlive, run: { level, xp, hp, skills }, entry (copie de `run` à l'arrivée sur l'étage),
//          ended (mort, ou roi tombé), waiting (au camp, partie pas commencée), gold, owned: Set<pièce>, levels: { pièce: 1 à 5 }, worn: [pièce], oneHanded, lastFound, cycle }
//   Un combat se désigne par l'index du monstre dans `monsters`, ou GUARD.
import { generateFloor } from './etage.js';
import { newMonster, spawnFarFrom, sees } from '../monstre.js';
import { GPU_BUDGET } from '../memoire.js';
import { newDescent } from '../regles/niveaux.js';
import { winBattle } from '../combat/descente.js';
import { statsFor } from '../combat/styles.js';
import { newSave, repair, MAX_CYCLE } from './sauvegarde.js';

export const GUARD = -1;
export const LAST_FLOOR = 2;
export const FLOOR_COUNT = LAST_FLOOR + 1;
export const SPAWN_CALM = 2.5;    // s : à l'arrivée sur un étage et après un combat, aucun monstre n'engage

/** Statistiques du chevalier : tenue, niveaux des pièces, compétences. */
export const statsOf = game => statsFor(game.worn, game.levels, game.run.skills);
export const maxHpOf = game => statsOf(game).maxHp;

/** Première partie d'une sauvegarde neuve. */
export const newGame = seed => startRun(newSave(), seed);

/** Au lancement, au camp : partie en cours de `save`, ou la suivante, `seed`, qui attend (`beginRun`). */
export const openGame = (save, seed) => resumeRun(save) ?? Object.assign(startRun(save, seed), { waiting: true });

/** Retour au camp, partie finie : la suivante est prête et attend. */
export const toCamp = game => Object.assign(nextRun(game), { waiting: true });

/** Départ du camp : la partie qui attendait commence, vie pleine de la tenue et des niveaux choisis au camp. */
export function beginRun(game) {
  if (!game.waiting) return;
  game.waiting = false;
  restHero(game);
  game.entry = { ...game.run };
}

/** Or, pièces, niveaux, tenue et cycle de `save`, sans lien avec elle ; partie `seed` avant son premier étage. */
function gameFrom(save, seed, run) {
  const { gold, owned, levels, worn, oneHanded, lastFound, cycle } = repair(save);
  return { gold, owned: new Set(owned), levels, worn, oneHanded, lastFound, cycle, seed: seed >>> 0, ended: false, run };
}

/** Nouvelle partie : étage 0, niveau 1, vie pleine. `seed` : entier 32 bits ; les étages et la partie suivante en découlent. */
export function startRun(save, seed) {
  const game = gameFrom(save, seed, { level: 1, xp: 0, hp: 0, skills: {} });
  restHero(game);
  return enterFloor(game, 0);
}

/**
 * Partie en cours de `save`, au début de son étage ; null s'il n'y en a pas. L'étage est refait, monstres compris ; les
 * coffres vidés le restent, et l'escalier est ouvert si le gardien était vaincu.
 */
export function resumeRun(save) {
  const { run } = repair(save);
  if (!run) return null;
  const { level, xp, hp, skills, taken } = run;
  const game = enterFloor(gameFrom(save, run.seed, { level, xp, hp, skills }), run.floorIndex);
  game.floor.chests.forEach((chest, i) => { if (taken.includes(i)) chest.open = true; });
  game.guardAlive = !taken.includes('guard');
  game.floor.stairs.open = stairsOpen(game);
  return game;
}

/**
 * Sauvegarde de `game` à cet instant : le profil tel qu'il est, la partie telle qu'à l'arrivée sur l'étage, moins ce qui
 * y a été pris (aucune, tant qu'elle attend au camp). Roi vaincu : la victoire compte aussitôt, même avant `onKingFallen`.
 */
export function snapshot(game) {
  const { gold, owned, levels, worn, oneHanded, lastFound, cycle, ended, waiting, seed, floorIndex, floor, entry } = game, fallen = isOver(game);
  const taken = floor.chests.flatMap((chest, i) => (chest.open ? [i] : []));
  if (!game.guardAlive) taken.push('guard');
  return repair({
    gold, owned: [...owned], levels, worn, oneHanded, lastFound, cycle: fallen && !ended ? cycleAfter(cycle) : cycle,
    run: ended || fallen || waiting ? null : { seed, floorIndex, ...entry, taken },
  });
}

/** Arrivée sur l'étage `floorIndex` : ses monstres au bout de leur ronde le plus loin de l'entrée, calmes. */
export function enterFloor(game, floorIndex, seed = game.seed) {
  const floor = generateFloor(seed, floorIndex), { guard } = floor;
  Object.assign(game, {
    floorIndex, floor, guardAlive: true, entry: { ...game.run },
    monsters: floor.monsters.map(({ patrol, encounter }) => (
      { id: encounter.foes[0].id, ai: spawnFarFrom(patrol, floor.start, SPAWN_CALM), encounter, alive: true })),
    // Le gardien : une « ronde » d'un seul point.
    guard: { id: guard.encounter.foes[0].id, ai: { ...newMonster([{ gx: guard.gx, gy: guard.gy }]), calm: SPAWN_CALM }, encounter: guard.encounter },
  });
  return game;
}

export const foeAt = (game, index) => (index === GUARD ? game.guard : game.monsters[index]);

/** Monstres vivants de l'étage, gardien compris : { index, id, ai, encounter }. */
export function living(game) {
  const all = game.monsters.flatMap((m, index) => (m.alive ? [{ index, id: m.id, ai: m.ai, encounter: m.encounter }] : []));
  if (game.guardAlive) all.push({ index: GUARD, ...game.guard });
  return all;
}

/** Espèces que peut opposer une rencontre avec un monstre de l'espèce `id`. */
export const opponentsOf = (game, id) => [...new Set(living(game).filter(f => f.id === id).flatMap(f => f.encounter.foes.map(o => o.id)))];

/** Gardien vaincu : l'escalier est ouvert. */
export const stairsOpen = game => !game.guardAlive;
/** Roi vaincu : la partie est finie. */
export const isOver = game => game.floorIndex === LAST_FLOOR && !game.guardAlive;

/**
 * Victoire contre le monstre `index` (résultat de `openBattle`) : il disparaît, les autres gardent leur
 * place et restent calmes un moment ; vie, expérience et or (combat/descente.js). Renvoie { levelsGained,
 * regen }. Son butin : takeLoot (butin.js), ensuite.
 */
export function onVictory(game, index, result) {
  if (index === GUARD) game.guardAlive = false;
  else game.monsters[index].alive = false;
  game.floor.stairs.open = stairsOpen(game);
  calmDown(game);
  const { run, levelsGained, regen } = winBattle(game.run, result, maxHpOf(game));
  game.run = run;
  game.gold += result.gold;
  return { levelsGained, regen };
}

/** Aucun monstre n'engage avant SPAWN_CALM secondes. */
export function calmDown(game) {
  for (const { index, ai } of living(game)) {
    foeAt(game, index).ai = { ...ai, contact: false, calm: Math.max(ai.calm, SPAWN_CALM) };
  }
}

const cycleAfter = cycle => Math.min(MAX_CYCLE, cycle + 1);

/** Mort : la partie en cours est effacée, le profil gardé. Renvoie la sauvegarde. À appeler avant l'écran de mort. */
export function onDefeat(game) {
  game.ended = true;
  return snapshot(game);
}

/** Le roi est tombé : partie finie, cycle suivant, plus dur. Renvoie la sauvegarde. À appeler avant l'écran de fin. */
export function onKingFallen(game) {
  if (!game.ended) game.cycle = cycleAfter(game.cycle);
  game.ended = true;
  return snapshot(game);
}

/** Partie suivante, dans un autre donjon : `game` devient cette partie, avec son profil. */
export const nextRun = game => Object.assign(game, startRun(snapshot(game), nextSeed(game.seed)));

const nextSeed = seed => (Math.imul(seed ^ 0x5bd1e995, 0x9e3779b1) + 1) >>> 0;

/** Vie pleine. */
export function restHero(game) {
  game.run.hp = newDescent(maxHpOf(game)).hp;
}

/** Ajoute des pièces au sac, au niveau 1 si elles sont nouvelles. */
export function grant(game, pieces) {
  for (const p of pieces) {
    game.owned.add(p);
    game.levels[p] ??= 1;
  }
}

/**
 * Après un combat, le chevalier en `hero` : vrai si un monstre le verrait, il repart alors de l'entrée ;
 * un poursuivant qui la verrait est ramené à sa ronde. `blocked` : cases infranchissables des monstres.
 */
export function settle(game, hero, blocked) {
  if (!living(game).some(f => sees(f.ai, hero, blocked))) return false;
  const { start } = game.floor;
  for (const { index, ai } of living(game)) {
    if (sees(ai, start, blocked)) foeAt(game, index).ai = spawnFarFrom(ai.patrol, start, SPAWN_CALM);
  }
  return true;
}

// --- planches d'exploration en mémoire --------------------------------------------------------------

const LOAD_RANGE = 10;            // cases : la planche d'un monstre est chargée à cette distance au plus (≈ 7 s de marche)…
const KEEP_RANGE = 13;            // … et gardée jusqu'à celle-ci (pas d'aller-retour sur la limite)

const tile = v => Math.floor(v + 0.5);
const maps = new WeakMap();       // étage → plan des lieux

/** Lieux d'un étage : numéro de salle, ou de couloir (après les salles), de chaque case ; lieux qui se touchent. */
function placesOf(floor) {
  if (maps.has(floor)) return maps.get(floor);
  const at = new Map(), touching = [...floor.rooms, ...floor.corridors].map(() => new Set());
  floor.rooms.forEach((r, i) => {
    for (let gy = r.y; gy < r.y + r.h; gy++) for (let gx = r.x; gx < r.x + r.w; gx++) at.set(`${gx},${gy}`, i);
  });
  floor.corridors.forEach((cells, c) => {
    const id = floor.rooms.length + c;
    for (const [gx, gy] of [cells[0], cells.at(-1)]) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const room = at.get(`${gx + dx},${gy + dy}`);
        if (room < floor.rooms.length) { touching[id].add(room); touching[room].add(id); }
      }
    }
    for (const [gx, gy] of cells) at.set(`${gx},${gy}`, id);
  });
  const map = { of: p => at.get(`${tile(p.gx)},${tile(p.gy)}`), touching };
  maps.set(floor, map);
  return map;
}

/**
 * Espèces dont la planche doit être en place quand le chevalier est en `hero`, la plus proche d'abord :
 * monstres à 10 cases au plus, ou dans le même lieu (salle, couloir) ou un lieu qui le touche ; le gardien
 * (gros), dès que le chevalier est dans sa salle, une salle voisine ou un couloir qui y mène, ou s'il est sorti
 * et tout près. `loaded` : espèces déjà chargées, gardées un peu plus loin.
 */
export function nearbyTypes(game, hero, loaded = []) {
  const places = placesOf(game.floor), here = places.of(hero);
  const beside = place => place === here || !!places.touching[here]?.has(place);
  const best = new Map();
  for (const { index, id, ai } of living(game)) {
    const d = Math.hypot(ai.gx - hero.gx, ai.gy - hero.gy), place = places.of(ai), chasing = ai.mode === 'chase';
    let wanted = chasing || beside(place) || (loaded.includes(id) && d <= KEEP_RANGE);
    if (index !== GUARD) wanted ||= d <= LOAD_RANGE;
    else if (place === game.floor.guard.room) wanted ||= [...(places.touching[place] ?? [])].some(beside);
    else wanted ||= d <= LOAD_RANGE;
    if (wanted) best.set(id, Math.min(best.get(id) ?? Infinity, chasing ? 0 : d));
  }
  return [...best].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

/** Planches d'exploration permises en même temps. `sizes` : { espèce: octets GPU }. */
export class AtlasBudget {
  constructor(sizes, limit = GPU_BUDGET) {
    this.sizes = sizes;
    this.limit = limit;
  }

  /**
   * Espèces à avoir en place parmi `types` (les plus pressées d'abord) sans dépasser la limite avec
   * `heroBytes`, tout le reste de ce qui est sur le GPU ; une espèce refusée laisse sa chance aux suivantes.
   */
  want(types, heroBytes) {
    let bytes = heroBytes;
    return types.filter(id => {
      if (bytes + this.sizes[id] >= this.limit) return false;
      bytes += this.sizes[id];
      return true;
    });
  }
}
