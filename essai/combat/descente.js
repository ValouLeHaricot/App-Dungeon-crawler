// Vie, expérience et compétences d'une partie, d'un combat à l'autre (spec combat 6.6) : vie gardée,
// « Prière des morts » après chaque victoire (La Crypte, run.js winCombat), 30 % de la vie maximale par
// niveau gagné (niveaux.js). Fonctions pures, sans rendu. Le fil de la partie est dans niveau/partie.js.
import { offerSkills, addSkill } from '../regles/regles.js';
import { gainXp } from '../regles/niveaux.js';
import { SKILLS } from '../regles/data.js';
import { canUse } from './styles.js';

/**
 * Victoire (résultat de `openBattle`) : vie de fin de combat, puis « Prière des morts » (+8 PV par
 * rang), puis l'expérience (chaque niveau gagné rend 30 % de `maxHp`, la vie maximale de la tenue du
 * combat). `run` : { level, xp, hp, skills }. Renvoie { run, levelsGained, regen }.
 */
export function winBattle(run, { hp, xp }, maxHp) {
  const regen = 8 * (run.skills.regen ?? 0);
  const { state, levelsGained } = gainXp({ ...run, maxHp, hp: Math.min(maxHp, hp + regen) }, xp);
  return { run: { level: state.level, xp: state.xp, hp: state.hp, skills: state.skills }, levelsGained, regen };
}

/** Trois compétences au choix pour un niveau gagné : ni celles déjà au maximum, ni celles que la tenue `worn` ne permet pas. */
export function offerFor(run, rng, worn) {
  const barred = Object.keys(SKILLS).filter(id => !canUse(id, worn));
  return offerSkills({ ...run.skills, ...Object.fromEntries(barred.map(id => [id, SKILLS[id].max])) }, rng);
}

export function chooseSkill(run, id) {
  return { ...run, skills: addSkill(run.skills, id) };
}
