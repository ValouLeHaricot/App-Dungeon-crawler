// Niveaux de la descente (façon Archero) : on monte vite, et tout repart à zéro à chaque descente.

const XP_BASE = { ghoul: 10, skeleton: 12, jailer: 14, king: 20 };

/** Expérience donnée par un ennemi vaincu. */
export function xpFor(enemyId, { elite = false, boss = false } = {}) {
  return XP_BASE[enemyId] * (boss ? 4 : elite ? 2 : 1);
}

/** Expérience à gagner pour passer du niveau `level` au suivant. */
export function xpToNext(level) {
  return Math.round(10 * 1.2 ** (level - 1));
}

/** Ajoute l'expérience ; `state.xp` est ce qui reste vers le niveau suivant. */
export function gainXp(state, amount) {
  let { level, hp } = state;
  let xp = state.xp + amount;
  while (xp >= xpToNext(level)) {
    xp -= xpToNext(level);
    level++;
    // Chaque niveau gagné rend 30 % de la vie maximale.
    hp = Math.min(state.maxHp, hp + Math.round(0.3 * state.maxHp));
  }
  return { state: { ...state, level, xp, hp }, levelsGained: level - state.level };
}

export function newDescent(maxHp) {
  return { level: 1, xp: 0, hp: maxHp, maxHp, skills: {} };
}
