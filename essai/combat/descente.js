// Descente de la salle d'essai (spec 6.8) : une suite fixe de combats, rejouée depuis le début à chaque
// mort ou une fois le roi vaincu. Niveaux, expérience et compétences de la descente (spec 6.6) : vie
// gardée d'un combat à l'autre, « Prière des morts » après chaque victoire (La Crypte, run.js winCombat),
// 30 % de la vie maximale par niveau gagné (niveaux.js). Fonctions pures, sans rendu.
import { offerSkills, addSkill } from '../regles/regles.js';
import { newDescent, gainXp } from '../regles/niveaux.js';

/** Combats de la descente, dans l'ordre (ruling C9 : jamais le roi avec deux autres). */
export const DESCENTE = [
  ['ghoul'],
  ['skeleton'],
  ['ghoul', 'skeleton'],
  [{ id: 'jailer', elite: true }],
  ['ghoul', 'skeleton', 'ghoul'],
  [{ id: 'king', boss: true }],
];
/** Étage passé aux règles (`enemyScaled`) pour chaque combat. */
export const FLOOR_OF = [0, 0, 1, 1, 1, 2];

/** Nouvelle descente : niveau 1, aucune compétence, vie pleine, premier combat ; l'or est gardé. */
export function newRun(maxHp, gold = 0) {
  return { ...newDescent(maxHp), index: 0, gold };
}

/** Prochain combat : { index, foes: [{ id, elite?, boss? }], floorIndex }, ou null (descente finie). */
export function nextEncounter(state) {
  const fight = DESCENTE[state.index];
  if (!fight) return null;
  return {
    index: state.index,
    foes: fight.map(f => (typeof f === 'string' ? { id: f } : { ...f })),
    floorIndex: FLOOR_OF[state.index],
  };
}

export const isComplete = state => state.index >= DESCENTE.length;

/**
 * Victoire (résultat de `openBattle`) : vie de fin de combat, puis « Prière des morts » (+8 PV par
 * rang), puis l'expérience (chaque niveau gagné rend 30 % de `maxHp`, la vie maximale de la tenue du
 * combat) ; l'or s'ajoute ; combat suivant. Renvoie { state, levelsGained, regen }.
 */
export function winBattle(state, { hp, xp, gold }, maxHp) {
  const regen = 8 * (state.skills.regen ?? 0);
  const healed = { ...state, maxHp, hp: Math.min(maxHp, hp + regen) };
  const r = gainXp(healed, xp);
  return { state: { ...r.state, index: state.index + 1, gold: state.gold + gold }, levelsGained: r.levelsGained, regen };
}

/** Défaite : nouvelle descente (niveau, expérience et compétences à 0, vie pleine). */
export function loseBattle(state, maxHp) {
  return newRun(maxHp, state.gold);
}

/** Trois compétences au choix pour un niveau gagné (sans celles déjà au maximum). */
export const offerFor = (state, rng) => offerSkills(state.skills, rng);

export function chooseSkill(state, id) {
  return { ...state, skills: addSkill(state.skills, id) };
}
