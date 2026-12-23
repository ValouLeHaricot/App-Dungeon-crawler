// Butin de la partie : tirage des pièces, tenue, et ce que le sac en dit (noms, raretés, bonus en français).
// Fonctions pures, sans rendu ; `takeLoot` modifie `game` (partie.js) en place.
import { ITEMS, RARITY } from '../regles/data.js';
import { ITEM_FOR, profileFor } from '../regles/equipement.js';
import { heroStats } from '../regles/regles.js';
import { slotOf } from '../memoire.js';

export const PIECES = ['casque_1', 'casque_2', 'casque_capuche', 'plastron_1', 'plastron_2', 'plastron_templier',
  'epee_1', 'epee_longue', 'hache_bucheron', 'hache_double', 'bouclier_1'];

/** Noms d'après ce qui se voit (rulings N24, N27) ; bonus et rareté sont ceux de l'objet lié. */
export const NAMES = {
  casque_1: 'Heaume à plumet', casque_2: 'Chapel de fer', casque_capuche: 'Capuche',
  plastron_1: 'Plaques runiques', plastron_2: 'Cotte de mailles', plastron_templier: 'Plastron templier',
  epee_1: 'Épée rouillée', epee_longue: 'Épée longue', hache_bucheron: 'Hache de bûcheron', hache_double: 'Double hache',
  bouclier_1: 'Écu croisé',
};

const MONSTER_CHANCE = 0.25;
// Poids des raretés à l'étage 0, et ce qui s'y ajoute à chaque étage.
const WEIGHTS = { commun: [60, -15], rare: [30, 8], epique: [10, 7] };
/** Or à la place d'une pièce quand toutes sont trouvées. Coffre et gardien : entre un squelette (10–16) et un geôlier (26–38). */
export const LOOT_GOLD = { chest: [20, 30], guard: [20, 30], monster: [5, 10] };

const itemOf = piece => ITEMS[ITEM_FOR[piece]];
export const rarityOf = piece => itemOf(piece).rarity;
// L'épique de La Crypte (#e5261c) est trop sombre pour un petit texte sur fond brun.
export const rarityColor = piece => (rarityOf(piece) === 'epique' ? '#ff6b57' : RARITY[rarityOf(piece)].color);

/** Pièce trouvée, jamais une déjà possédée ; null : rien (monstre), ou plus aucune pièce à trouver. */
export function rollLoot(rng, { owned, source, floorIndex }) {
  if (source === 'monster' && !rng.chance(MONSTER_CHANCE)) return null;
  const left = PIECES.filter(p => !owned.has(p));
  const rarities = Object.entries(WEIGHTS).filter(([r]) => left.some(p => rarityOf(p) === r));
  if (!rarities.length) return null;
  const rarity = rng.weighted(rarities.map(([r, [base, more]]) => [r, base + more * floorIndex]));
  return rng.pick(left.filter(p => rarityOf(p) === rarity));
}

/**
 * Butin de `source` ('chest', 'guard' ou 'monster') : { piece, worn, gold }, ou null s'il n'y a rien. Une pièce va
 * au sac, et sur le chevalier (`worn`) si son emplacement est vide ; la vie ne change pas.
 */
export function takeLoot(game, source, rng) {
  const { owned, floorIndex } = game;
  if (PIECES.some(p => !owned.has(p))) {
    const piece = rollLoot(rng, { owned, source, floorIndex });
    if (!piece) return null;
    const worn = !game.worn.some(n => slotOf(n) === slotOf(piece));
    owned.add(piece);
    if (worn) game.worn = equip(game.worn, piece);
    return { piece, worn, gold: 0 };
  }
  if (source === 'monster' && !rng.chance(MONSTER_CHANCE)) return null;
  const gold = Math.round(rng.range(...LOOT_GOLD[source]) * (1 + 0.3 * floorIndex));   // même hausse par étage que l'or des monstres
  game.gold += gold;
  return { piece: null, worn: false, gold };
}

/** Tenue après avoir touché `piece` : elle remplace celle du même emplacement ; déjà portée, elle est retirée (sauf l'arme). */
export function equip(worn, piece) {
  const slot = slotOf(piece);
  if (worn.includes(piece)) return slot === 'epee' ? worn : worn.filter(n => n !== piece);
  return [...worn.filter(n => slotOf(n) !== slot), piece];
}

// --- ce que le sac affiche ------------------------------------------------------------------------

const number = v => String(Math.round(v * 100) / 100).replace('.', ',');
const percent = v => `${Math.round(v * 100)}\u00a0%`;      // espace insécable

/** Bonus d'une pièce : « +30 vie, 5 % d’armure ». */
export function bonusText(piece) {
  const { stats: s, heavyBonus, stun, burn } = itemOf(piece);
  return [
    s.atk && `Dégâts ×${number(s.atk)}`,
    s.block && `Bloque ${percent(s.block)}`,
    s.hp && `+${s.hp} vie`,
    s.armor && `${percent(s.armor)} d’armure`,
    s.focus && `+${percent(s.focus)} de temps par geste`,
    heavyBonus && `coups lourds +${percent(heavyBonus)}`,
    stun && 'étourdit parfois',
    burn && 'brûle l’ennemi',
  ].filter(Boolean).join(', ') || 'Aucun bonus';
}

const signed = (v, text) => `${v > 0 ? '+' : '−'}${text(Math.abs(v))}`;
// Écart de chaque statistique du chevalier : [clé, texte de l'écart (avant, après)]. Les effets des armes (brûlure,
// étourdissement, coups lourds) se lisent dans le bonus de chacune.
const STATS = [
  ['maxHp', (a, b) => signed(b - a, v => `${v} vie`)],
  ['armor', (a, b) => signed(b - a, v => `${percent(v)} armure`)],
  ['atk', (a, b) => signed(b / a - 1, v => `${percent(v)} dégâts`)],
  ['block', (a, b) => signed(b - a, v => `${percent(v)} blocage`)],
  ['focus', (a, b) => signed(b - a, v => `${percent(v)} temps`)],
  ['breath', (a, b) => signed(b - a, v => `${v} souffle`)],
];

const OWN = { maxHp: 'hp' };      // clé de l'objet quand elle diffère de celle du chevalier

/**
 * Ce que porter `piece` changerait à la tenue `worn` : [{ text, better, said }] ; `said` : son bonus le dit déjà (la
 * pièce portée à cet emplacement n'y apporte rien).
 */
export function changes(worn, piece) {
  if (worn.includes(piece)) return [];
  const now = heroStats(profileFor(worn)), then = heroStats(profileFor(equip(worn, piece)));
  const bare = heroStats(profileFor(worn.filter(n => slotOf(n) !== slotOf(piece))));
  return STATS.filter(([key]) => Math.abs(then[key] - now[key]) > 1e-9)
    .map(([key, text]) => ({ text: text(now[key], then[key]), better: then[key] > now[key], said: !!itemOf(piece).stats[OWN[key] ?? key] && Math.abs(now[key] - bare[key]) < 1e-9 }));
}

const ROWS = [['casque', 'Casque'], ['plastron', 'Plastron'], ['epee', 'Arme'], ['bouclier', 'Bouclier']];

/** Rangées du sac : [{ slot, label, pieces: [{ piece, name, rarity, color, bonus, worn, changes }] }]. */
export const bagRows = ({ owned, worn }) => ROWS.map(([slot, label]) => ({
  slot, label,
  pieces: PIECES.filter(p => owned.has(p) && slotOf(p) === slot).map(piece => ({
    piece, name: NAMES[piece], rarity: rarityOf(piece), color: rarityColor(piece), bonus: bonusText(piece),
    worn: worn.includes(piece), changes: changes(worn, piece).filter(c => !c.said),
  })),
}));
