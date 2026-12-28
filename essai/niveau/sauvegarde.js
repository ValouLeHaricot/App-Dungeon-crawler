// Sauvegarde : or, pièces, niveaux, tenue et cycle survivent à la mort et à la fermeture de la page ; la partie en
// cours reprend au début de son étage. Fonctions pures, sauf `load`, `store` et `openSlot`, qui se passent de stockage.
//
//   save { v, gold, owned: [pièce], levels: { pièce: 1 à 5 }, worn: [pièce], oneHanded, lastFound, cycle, run | null }
//        `oneHanded` : dernière arme à une main portée, celle que le bouclier fait reprendre. `lastFound` : dernière pièce trouvée
//        (null : aucune), qui ne sort pas deux fois de suite.
//   run  { seed, floorIndex, hp, level, xp, skills, taken } : l'état à l'arrivée sur l'étage ; `taken` : ce qui y a
//        déjà été pris, numéro d'un coffre ou 'guard' (gardien vaincu, escalier ouvert).
import { BASE_HP, FLOORS, MAX_ITEM_LEVEL, SKILLS } from '../regles/data.js';
import { xpToNext } from '../regles/niveaux.js';
import { slotOf } from '../memoire.js';
import { handsFree, oneHandedIn } from '../combat/styles.js';
import { PIECES, STARTING_PIECE } from './butin.js';

const KEY = 'donjon.sauvegarde';
const VERSION = 1;
const TRIAL = 'donjon.essai', TRIAL_SIZE = 2000;       // plus long qu'une sauvegarde
const MAX = { gold: 999999, hp: 999 };      // au-delà : valeur abîmée, ramenée là
export const MAX_CYCLE = 99;                // au-delà, comme pour le niveau : valeur abîmée, ramenée au départ (jouable)
const MAX_LEVEL = 99;

export const newSave = () => (
  { v: VERSION, gold: 0, owned: [STARTING_PIECE], levels: { [STARTING_PIECE]: 1 }, worn: [STARTING_PIECE], oneHanded: STARTING_PIECE, lastFound: null, cycle: 0, run: null });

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
    lastFound: owned.find(p => p === data?.lastFound) ?? null,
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
function read(storage) {
  try {
    return (storage ?? globalThis.localStorage).getItem(KEY);
  } catch {
    return null;
  }
}

function write(key, text, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

function parse(text) {
  try {
    return repair(JSON.parse(text));
  } catch {
    return newSave();
  }
}

export const load = storage => parse(read(storage));

/** Écrit `save` ; faux si le stockage est absent, interdit ou plein : le jeu continue sans. */
export const store = (save, storage) => write(KEY, JSON.stringify(save), storage);

/**
 * La sauvegarde vue d'un onglet, quand un autre peut l'avoir changée depuis : `load()` la lit ; `store(save)` ne l'écrit
 * que si personne d'autre ne l'a fait depuis la dernière lecture ou écriture d'ici → 'ok', 'stale' (à relire d'abord) ou
 * 'failed' ; `stale()` : elle a changé ailleurs. `works()` : le stockage accepte d'écrire.
 */
export function openSlot(storage) {
  let seen = null;                          // son texte, tel que cet onglet l'a lu ou écrit
  const stale = () => {
    const text = read(storage);
    return text !== null && text !== seen;       // effacée : la plus récente est ici
  };
  return {
    stale,
    load() {
      seen = read(storage);
      return parse(seen);
    },
    store(save) {
      if (stale()) return 'stale';
      const text = JSON.stringify(save);
      if (!write(KEY, text, storage)) return 'failed';
      seen = text;
      return 'ok';
    },
    works() {
      if (!write(TRIAL, '0'.repeat(TRIAL_SIZE), storage)) return false;
      try { (storage ?? globalThis.localStorage).removeItem(TRIAL); } catch { /* il restera là */ }
      return true;
    },
  };
}
