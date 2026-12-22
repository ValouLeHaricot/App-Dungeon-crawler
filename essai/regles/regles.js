// Repris de La Crypte (ValouLeHaricot/app-test-Iphone), src/game/rules.js
// Règles du jeu, sans rendu : statistiques, dégâts, butin, compétences.

import { ITEMS, SKILLS, ENEMIES, BASE_HP, MAX_ITEM_LEVEL, FLOORS } from './data.js';

/** Fenêtres de timing en secondes : [parfait, bien]. */
export const WINDOWS = { light: [0.075, 0.17], heavy: [0.065, 0.145], skill: [0.07, 0.155], foe: [0.085, 0.185] };

export function itemStat(itemId, lvl, key) {
  const it = ITEMS[itemId];
  if (!it) return 0;
  return (it.stats[key] ?? 0) + (it.perLevel[key] ?? 0) * (lvl - 1);
}

/** Statistiques du héros à partir de l’équipement et des compétences du run. */
export function heroStats(profile, skills = {}) {
  const s = { maxHp: BASE_HP, atk: 1, block: 0, focus: 0, armor: 0, breath: 2, heavyBonus: 0, stun: 0, burn: 0, riposte: 0 };
  for (const slot of ['weapon', 'shield', 'helmet', 'armor']) {
    const id = profile.equipped[slot];
    const lvl = profile.items[id]?.lvl ?? 1;
    const it = ITEMS[id];
    if (!it) continue;
    s.maxHp += itemStat(id, lvl, 'hp');
    s.focus += itemStat(id, lvl, 'focus');
    s.armor += itemStat(id, lvl, 'armor');
    s.breath += itemStat(id, lvl, 'breath');
    if (slot === 'weapon') s.atk = itemStat(id, lvl, 'atk');
    else s.atk += itemStat(id, lvl, 'atk');
    if (slot === 'shield') s.block = itemStat(id, lvl, 'block');
    if (it.heavyBonus) s.heavyBonus = it.heavyBonus;
    if (it.stun) s.stun = it.stun + 0.02 * (lvl - 1);
    if (it.burn) s.burn = it.burn + 2 * (lvl - 1);
    if (it.riposte) s.riposte = it.riposte + 2 * (lvl - 1);
  }
  s.armor += 0.1 * (skills.fer ?? 0);
  s.breath += skills.souffle ?? 0;
  s.armor = Math.min(0.6, s.armor);
  s.maxHp = Math.round(s.maxHp);
  return s;
}

export function windowFor(kind, focus = 0) {
  const w = WINDOWS[kind] ?? WINDOWS.light;
  return [w[0] * (1 + focus), w[1] * (1 + focus)];
}

/** Juge un geste : `dt` = écart (s) entre le geste et l’instant idéal. */
export function judge(gestureOk, dt, kind, focus = 0) {
  if (!gestureOk) return 'miss';
  const [p, g] = windowFor(kind, focus);
  const a = Math.abs(dt);
  return a <= p ? 'perfect' : a <= g ? 'good' : 'miss';
}

export const RESULT_MUL = { perfect: 1.65, good: 1.2, miss: 0.55 };

/** Dégâts d’un geste d’attaque du héros. */
export function heroHitDamage({ base, result, stats, skills = {}, hp, maxHp, finisher = false, heavy = false, empowered = false, rand = 0.5 }) {
  let d = base * RESULT_MUL[result] * stats.atk;
  if (heavy) d *= 1 + stats.heavyBonus;
  if (finisher) d *= 1 + 0.4 * (skills.bourreau ?? 0);
  if ((skills.fureur ?? 0) && hp / maxHp < 0.35) d *= 1 + 0.25 * skills.fureur;
  if (empowered) d *= 1.3;
  return Math.max(1, Math.round(d + rand * 2));
}

/** Dégâts subis par le héros pour un coup ennemi. */
export function damageTaken({ dmg, result, stats, guard = false }) {
  let d = result === 'perfect' ? 0 : result === 'good' ? dmg * (0.55 - stats.block * 0.6) : dmg;
  d = Math.max(0, d);
  if (guard) d /= 2;
  d *= 1 - stats.armor;
  return result === 'perfect' ? 0 : Math.max(result === 'good' ? 0 : 1, Math.round(d));
}

/** Multiplicateurs d’un ennemi selon l’étage et le cycle (nouvelle partie +). */
export function enemyScaled(enemyId, floorIndex, cycle = 0, packSize = 1) {
  const e = ENEMIES[enemyId];
  const f = 1 + 0.22 * floorIndex + 0.35 * cycle;
  const fd = 1 + 0.15 * floorIndex + 0.25 * cycle;
  // En groupe, chaque créature est plus fragile et frappe moins fort.
  const ph = packSize > 1 ? 0.62 + 0.13 * (3 - packSize) : 1;
  const pd = packSize > 1 ? 0.68 + 0.1 * (3 - packSize) : 1;
  return { ...e, id: enemyId, maxHp: Math.round(e.hp * (e.boss ? 1 + 0.35 * cycle : f) * ph), dmgMul: e.dmg * (e.boss ? 1 + 0.25 * cycle : fd) * pd };
}

export function goldFor(enemyId, floorIndex, rng) {
  const [a, b] = ENEMIES[enemyId].gold;
  return Math.round((a + rng.next() * (b - a)) * (1 + 0.3 * floorIndex));
}

/** Trois compétences au choix (sans celles déjà au maximum). */
export function offerSkills(skills, rng, n = 3) {
  const pool = Object.keys(SKILLS).filter((k) => (skills[k] ?? 0) < SKILLS[k].max);
  return rng.shuffle(pool).slice(0, n);
}

export function addSkill(skills, id) {
  const cur = skills[id] ?? 0;
  if (cur >= SKILLS[id].max) return skills;
  return { ...skills, [id]: cur + 1 };
}

/**
 * Contenu d’un coffre : de l’or, et souvent un objet. Un objet déjà possédé
 * gagne un niveau (gratuit) au lieu d’être en double.
 */
export function rollChest(profile, floorIndex, rng, { elite = false, boss = false } = {}) {
  const gold = Math.round((18 + rng.next() * 16) * (1 + 0.45 * floorIndex) * (elite ? 1.5 : 1));
  const itemChance = boss ? 1 : elite ? 0.85 : 0.6;
  let item = null;
  if (rng.chance(itemChance)) {
    const pool = Object.entries(ITEMS).filter(([, it]) => (boss ? it.bossOnly : !it.bossOnly));
    const weights = pool.map(([id, it]) => {
      let w = it.rarity === 'commun' ? 5 : it.rarity === 'rare' ? 3 + floorIndex : 0.6 + floorIndex * 1.2;
      const owned = profile.items[id];
      if (owned && owned.lvl >= MAX_ITEM_LEVEL) w = 0;
      return [id, w];
    }).filter(([, w]) => w > 0);
    if (weights.length) item = rng.weighted(weights);
  }
  return { gold, item };
}

/** Applique un objet trouvé au profil. Retourne {profile, kind:'new'|'level'|'max'}. */
export function grantItem(profile, itemId) {
  const items = { ...profile.items };
  const cur = items[itemId];
  let kind = 'new';
  if (!cur) items[itemId] = { lvl: 1 };
  else if (cur.lvl < MAX_ITEM_LEVEL) items[itemId] = { lvl: cur.lvl + 1 }, (kind = 'level');
  else kind = 'max';
  return { profile: { ...profile, items }, kind };
}

export function floorCount() {
  return FLOORS.length;
}
