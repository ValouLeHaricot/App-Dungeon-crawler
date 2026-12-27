// Styles d'armes : ce que la tenue change au combat (gestes, dégâts, défense) et aux planches. Fonctions et nombres
// purs. Les règles communes restent celles de La Crypte (regles/), que ce fichier ne modifie pas.
import { HERO_MOVES, SKILLS } from '../regles/data.js';
import { heroStats } from '../regles/regles.js';
import { profileFor } from '../regles/equipement.js';
import { slotOf } from '../memoire.js';

/**
 * `hands` : mains prises par l'arme (2 : pas de bouclier) ; `combat`, `exploration` : dossiers des planches.
 * `says` : le style en quelques mots, pour le sac.
 * `light`, `heavy` (Frapper, Coup lourd) : `gestures`, `dmg` de chaque geste, `gap` (s) d'un geste au suivant, `final` :
 *   dégâts du coup final, toujours sur une seule créature ; `heavy.all` : chaque geste touche tous les
 *   monstres vivants, ceux qui ne sont pas visés pour la part `side`.
 * `guard` : part des dégâts de La Crypte qui passe : `soft` quand le geste est « Bien », `stance` après « Garde »
 *   (qui les divise déjà par 2) ; `clip` : pose tenue face à un monstre qui attaque.
 * `mastery` : part de dégâts en plus par niveau de l'arme, au-delà de ce qu'elle gagne déjà. Un bouclier bloque plus à
 *   chaque niveau ; une arme à deux mains, qui s'en passe, frappe plus fort.
 * `riposte` : dégâts de base rendus par une parade parfaite (0 : aucune riposte).
 */
export const STYLES = {
  bouclier: {
    hands: 1, combat: 'hero-combat/', exploration: 'hero/',
    says: 'À une main',
    light: { gestures: HERO_MOVES.light.gestures, dmg: HERO_MOVES.light.dmg, gap: HERO_MOVES.light.gap, final: 16 },
    heavy: { gestures: HERO_MOVES.heavy.gestures, dmg: HERO_MOVES.heavy.dmg, gap: HERO_MOVES.heavy.gap, final: 26, all: false },
    // Vu en mouvement, `block` cache le bouclier ou le lève par la tranche : `idle`, bouclier au côté, se lit mieux (C17).
    guard: { soft: 1, stance: 1, clip: 'idle' },
    mastery: 0, riposte: 0,
  },
  epee2: {
    hands: 2, combat: 'hero-combat-epee2/', exploration: 'hero-epee2/',
    says: '3 coups rapides, parade parfaite : riposte',
    light: { gestures: 3, dmg: 7, gap: 0.58, final: 28 },
    heavy: { gestures: 3, dmg: 14.5, gap: 0.6, final: 43, all: false },
    guard: { soft: 0.97, stance: 1, clip: 'block' },
    mastery: 0.048, riposte: 5,
  },
  hache2: {
    hands: 2, combat: 'hero-combat-hache2/', exploration: 'hero-hache2/',
    says: '2 coups puissants, le lourd sur tous, garde faible',
    light: { gestures: 2, dmg: 32, gap: 1, final: 60 },
    heavy: { gestures: 2, dmg: 26, gap: 1.05, final: 42, all: true, side: 0.5 },
    guard: { soft: 1.25, stance: 1.6, clip: 'block' },
    mastery: 0.07, riposte: 0,
  },
};

/** Coups livrés avec les planches du style (corps.json), chacun avec `end`, la durée (s) de son clip : à deux mains, il revient à la garde. */
export const strikesFrom = ({ coups, anims }) =>
  Object.fromEntries(Object.entries(coups).map(([g, m]) => [g, { ...m, end: (anims[m.clip].frames - 1) / anims[m.clip].fps }]));

const STYLE_OF = { epee_longue: 'epee2', hache_double: 'hache2' };
const twoHanded = piece => piece in STYLE_OF;

/** Style de la tenue `worn`. */
export const styleOf = worn => STYLE_OF[worn.find(twoHanded)] ?? 'bouclier';

/** La tenue `worn` a-t-elle un bouclier au bras ? */
export const hasShield = worn => worn.some(p => slotOf(p) === 'bouclier');

/** L'arme à une main de `worn`, s'il y en a une. */
export const oneHandedIn = worn => worn.find(p => slotOf(p) === 'epee' && !twoHanded(p));

/** `worn`, sans bouclier si son arme se tient à deux mains. */
export const handsFree = worn => (STYLES[styleOf(worn)].hands === 2 ? worn.filter(p => slotOf(p) !== 'bouclier') : worn);

/** Facteur de dégâts que la maîtrise ajoute à l'arme `piece` au niveau `level`. */
export const masteryOf = (piece, level = 1) => 1 + STYLES[styleOf([piece])].mastery * (level - 1);

/** Statistiques du chevalier : règles de La Crypte, et maîtrise de l'arme. `levels` : { pièce: niveau }, 1 par défaut. */
export function statsFor(worn, levels = {}, skills = {}) {
  const stats = heroStats(profileFor(worn, levels), skills), weapon = worn.find(p => slotOf(p) === 'epee');
  return weapon ? { ...stats, atk: stats.atk * masteryOf(weapon, levels[weapon]) } : stats;
}

/** Compétence `id` utilisable avec la tenue `worn` : pas de coup de bouclier sans bouclier. */
export const canUse = (id, worn) => id !== 'bouclier' || hasShield(worn);

/** Description d'une compétence au rang `rank`, aux nombres du style de `worn`. */
export function skillText(id, rank, worn) {
  if (id !== 'double') return SKILLS[id].desc(rank);
  return `Frapper demande ${STYLES[styleOf(worn)].light.gestures + rank} gestes. Les effets de coup s’appliquent à chacun.`;
}
