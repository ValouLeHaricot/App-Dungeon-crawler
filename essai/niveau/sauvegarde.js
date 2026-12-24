// Sauvegarde : or, pièces, niveaux, tenue et cycle survivent à la mort et à la fermeture de la page ; la partie en
// cours reprend au début de son étage. Fonctions pures, sauf `load` et `store`, qui se passent de stockage.
//
//   save { v, gold, owned: [pièce], levels: { pièce: 1 à 5 }, worn: [pièce], oneHanded, cycle, run | null }
//        `oneHanded` : dernière arme à une main portée, celle que le bouclier fait reprendre.
//   run  { seed, floorIndex, hp, level, xp, skills, taken } : l'état à l'arrivée sur l'étage ; `taken` : ce qui y a
//        déjà été pris, numéro d'un coffre ou 'guard' (gardien vaincu, escalier ouvert).
import { BASE_HP, FLOORS, MAX_ITEM_LEVEL, SKILLS } from '../regles/data.js';
import { xpToNext } from '../regles/niveaux.js';
import { slotOf } from '../memoire.js';
import { handsFree, oneHandedIn } from '../combat/styles.js';
import { PIECES } from './butin.js';

const KEY = 'donjon.sauvegarde';
const VERSION = 1;
const STARTING_PIECE = 'epee_1';
const MAX = { gold: 999999, hp: 999 };      // au-delà : valeur abîmée, ramenée là
export const MAX_CYCLE = 99;                // au-delà, comme pour le niveau : valeur abîmée, ramenée au départ (jouable)
const MAX_LEVEL = 99;

export const newSave = () => (
  { v: VERSION, gold: 0, owned: [STARTING_PIECE], levels: { [STARTING_PIECE]: 1 }, worn: [STARTING_PIECE], oneHanded: STARTING_PIECE, cycle: 0, run: null });

const whole = (v, min, max, otherwise = min) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : otherwise);
const valid = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : min);
const list = v => (Array.isArray(v) ? v : []);

/** Sauvegarde valable tirée de `data`, quoi que ce soit : ce qui se lit est gardé, le reste remplacé. Toujours une copie. */
export function repair(data) {
  const found = new Set([...list(data?.owned), ...PIECES.filter(p => Number.isFinite(data?.levels?.[p])), STARTING_PIECE]);
  const owned = [...found].filter(p => PIECES.includes(p));
  const worn = list(data?.worn).filter(p => owned.includes(p)).filter((p, i, all) => all.findIndex(q => slotOf(q) === slotOf(p)) === i);
  if (!worn.some(p => slotOf(p) === slotOf(STARTING_PIECE))) worn.push(STARTING_PIECE);
  return {
    v: VERSION,
    gold: whole(data?.gold, 0, MAX.gold),
    owned,
    levels: Object.fromEntries(owned.map(p => [p, whole(data?.levels?.[p], 1, MAX_ITEM_LEVEL)])),
    worn: handsFree(worn),
    oneHanded: oneHandedIn(worn) ?? oneHandedIn(owned.filter(p => p === data?.oneHanded)) ?? STARTING_PIECE,
    cycle: valid(data?.cycle, 0, MAX_CYCLE),
    run: repairRun(data?.run),
  };
}

/** Partie en cours, ou null si son étage ne peut pas être refait à l'identique, ou si elle est finie (roi vaincu). */
function repairRun(run) {
  const seed = run?.seed, floorIndex = run?.floorIndex;
  if (!Number.isInteger(seed) || seed !== seed >>> 0 || !Number.isInteger(floorIndex) || !FLOORS[floorIndex]) return null;
  const taken = [...new Set(list(run.taken))].filter(t => t === 'guard' || (Number.isInteger(t) && t >= 0));
  if (floorIndex === FLOORS.length - 1 && taken.includes('guard')) return null;
  const level = valid(run.level, 1, MAX_LEVEL);
  return {
    seed, floorIndex,
    hp: whole(run.hp, 1, MAX.hp, BASE_HP),
    level,
    xp: level === run.level ? whole(run.xp, 0, xpToNext(level) - 1) : 0,
    skills: Object.fromEntries(Object.keys(SKILLS).map(id => [id, whole(run.skills?.[id], 0, SKILLS[id].max)]).filter(([, rank]) => rank)),
    taken,
  };
}

// `localStorage` se lit dans le `try` : cookies bloqués, le lire lève déjà une erreur.
export function load(storage) {
  try {
    return repair(JSON.parse((storage ?? globalThis.localStorage).getItem(KEY)));
  } catch {
    return newSave();
  }
}

/** Écrit `save` ; faux si le stockage est absent, interdit ou plein : le jeu continue sans. */
export function store(save, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}
