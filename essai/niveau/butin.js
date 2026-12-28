// Butin de la partie : tirage des pièces, tenue, et ce que le sac en dit (noms, raretés, bonus en français).
// Fonctions pures, sans rendu ; `takeLoot` modifie `game` (partie.js) en place.
import { ITEMS, MAX_ITEM_LEVEL, RARITY } from '../regles/data.js';
import { ITEM_FOR } from '../regles/equipement.js';
import { itemStat } from '../regles/regles.js';
import { slotOf } from '../memoire.js';
import { STYLES, styleOf, hasShield, oneHandedIn, handsFree, masteryOf, statsFor } from '../combat/styles.js';

export const PIECES = ['casque_1', 'casque_2', 'casque_capuche', 'plastron_1', 'plastron_2', 'plastron_templier',
  'epee_1', 'epee_longue', 'hache_bucheron', 'hache_double', 'bouclier_1'];

/** L'arme du départ, toujours au sac. */
export const STARTING_PIECE = 'epee_1';

/** Noms d'après ce qui se voit (rulings N24, N27) ; bonus et rareté sont ceux de l'objet lié. */
export const NAMES = {
  casque_1: 'Heaume à plumet', casque_2: 'Chapel de fer', casque_capuche: 'Capuche',
  plastron_1: 'Plaques runiques', plastron_2: 'Cotte de mailles', plastron_templier: 'Plastron templier',
  epee_1: 'Épée rouillée', epee_longue: 'Épée longue', hache_bucheron: 'Hache de bûcheron', hache_double: 'Double hache',
  bouclier_1: 'Écu croisé',
};

const FOUND = PIECES.filter(p => p !== STARTING_PIECE);       // ce qui se trouve : l'arme du départ ne tombe jamais
// Tant qu'il manque des pièces, chance de tirer parmi celles-là ; sinon, parmi toutes (une nouvelle peut encore sortir).
const NEW_CHANCE = 2 / 3;
// Chance que ce qui est trouvé soit une pièce ; sinon, de l'or dans un coffre, rien sur un monstre.
const PIECE_CHANCE = { chest: 0.5, guard: 1, monster: 0.1 };
// Poids des raretés à l'étage 0, et ce qui s'y ajoute à chaque étage.
const WEIGHTS = { commun: [60, -15], rare: [30, 8], epique: [10, 7] };
const RARITIES = Object.keys(WEIGHTS);
/** Or à la place d'une pièce (coffre sans pièce, pièce déjà au niveau 5). Coffre et gardien : entre un squelette (10–16) et un geôlier (26–38). */
export const LOOT_GOLD = { chest: [20, 30], guard: [20, 30], monster: [5, 10] };

const itemOf = piece => ITEMS[ITEM_FOR[piece]];
export const rarityOf = piece => itemOf(piece).rarity;
// L'épique de La Crypte (#e5261c) est trop sombre pour un petit texte sur fond brun.
export const rarityColor = piece => (rarityOf(piece) === 'epique' ? '#ff6b57' : RARITY[rarityOf(piece)].color);

/**
 * Pièce tirée, possédée ou non, jamais STARTING_PIECE ; null : pas de pièce cette fois. `owned` : pièces du sac, `last` : la dernière
 * trouvée, qui ne sort pas deux fois de suite. Le gardien ne donne que des pièces sous le niveau 5 (`levels`) : `last`
 * quand même s'il ne reste qu'elle, null s'il n'en reste aucune.
 */
export function rollLoot(rng, { source, floorIndex, levels = {}, owned = new Set(), last = null }) {
  if (!rng.chance(PIECE_CHANCE[source])) return null;
  const pool = FOUND.filter(p => source !== 'guard' || (levels[p] ?? 1) < MAX_ITEM_LEVEL);
  if (!pool.length) return null;
  const others = pool.filter(p => p !== last), missing = others.filter(p => !owned.has(p));
  const from = missing.length && rng.chance(NEW_CHANCE) ? missing : others.length ? others : pool;
  const wanted = RARITIES.indexOf(rng.weighted(RARITIES.map(r => [r, WEIGHTS[r][0] + WEIGHTS[r][1] * floorIndex])));
  // Rien de cette rareté : les plus communes d'abord, de proche en proche, puis les plus rares. Une épique ne remplace donc
  // une rare ou une commune que s'il ne reste qu'elles.
  const rarity = [...RARITIES.slice(0, wanted + 1).reverse(), ...RARITIES.slice(wanted + 1)].find(r => from.some(p => rarityOf(p) === r));
  return rng.pick(from.filter(p => rarityOf(p) === rarity));
}

/**
 * Butin de `source` ('chest', 'guard' ou 'monster') : { piece, level, levelUp, worn, gold }, ou null s'il n'y a rien.
 * Pièce nouvelle : au sac au niveau 1, et sur le chevalier si son emplacement est vide. Déjà possédée : un niveau de
 * plus (`levelUp`) ; au niveau 5, de l'or (`piece` null). `worn` : elle est sur le chevalier. La vie ne change pas.
 */
export function takeLoot(game, source, rng) {
  const { owned, levels, floorIndex } = game, piece = rollLoot(rng, { source, floorIndex, levels, owned, last: game.lastFound });
  if (!piece && source === 'monster') return null;
  const levelUp = owned.has(piece), level = levelUp ? (levels[piece] ?? 1) + 1 : 1;
  if (!piece || level > MAX_ITEM_LEVEL) {
    const gold = Math.round(rng.range(...LOOT_GOLD[source]) * (1 + 0.3 * floorIndex));   // même hausse par étage que l'or des monstres
    game.gold += gold;
    return { piece: null, level: 0, levelUp: false, worn: false, gold };
  }
  owned.add(piece);
  levels[piece] = level;
  game.lastFound = piece;
  if (!levelUp && fits(game.worn, piece)) dress(game, equip(game.worn, piece));
  return { piece, level, levelUp, worn: game.worn.includes(piece), gold: 0 };
}

/** Nom d'une pièce trouvée ; son niveau, quand elle vient d'en gagner un. */
export const lootName = ({ piece, level, levelUp }) => NAMES[piece] + (levelUp ? `, niveau ${level}` : '');

/** Emplacement libre pour `piece`, sans rien retirer : un bouclier attend au sac tant que l'arme prend les deux mains. */
const fits = (worn, piece) => !worn.some(n => slotOf(n) === slotOf(piece)) && handsFree([...worn, piece]).includes(piece);

/**
 * Tenue après avoir touché `piece` : elle remplace celle du même emplacement ; déjà portée, elle est retirée (sauf l'arme).
 * Une arme à deux mains retire le bouclier ; le bouclier remet `oneHanded`, la dernière arme à une main portée.
 */
export function equip(worn, piece, oneHanded = 'epee_1') {
  const slot = slotOf(piece);
  if (worn.includes(piece)) return slot === 'epee' ? worn : worn.filter(n => n !== piece);
  const next = [...worn.filter(n => slotOf(n) !== slot), piece];
  if (slot === 'bouclier' && !handsFree(next).includes(piece)) return equip(next.filter(n => slotOf(n) !== 'epee'), oneHanded);
  return handsFree(next);
}

/** Le chevalier porte `worn`, sans bouclier si l'arme est à deux mains ; son arme à une main est retenue (`game.oneHanded`). */
export function dress(game, worn) {
  game.worn = handsFree(worn);
  game.oneHanded = oneHandedIn(game.worn) ?? game.oneHanded;
}

// --- ce que le sac affiche ------------------------------------------------------------------------

const number = v => String(Math.round(v * 100) / 100).replace('.', ',');
const percent = v => `${Math.round(v * 100)}\u00a0%`;      // espace insécable

/** Bonus d'une pièce au niveau `level` : « +30 vie, 5 % d’armure ». */
export function bonusText(piece, level = 1) {
  const { heavyBonus } = itemOf(piece), stat = key => itemStat(ITEM_FOR[piece], level, key);
  const atk = stat('atk') * masteryOf(piece, level), block = stat('block'), hp = stat('hp'), armor = stat('armor'), focus = stat('focus');
  return [
    atk && `Dégâts ×${number(atk)}`,
    block && `Bloque ${percent(block)}`,
    hp && `+${hp} vie`,
    armor && `${percent(armor)} d’armure`,
    focus && `+${percent(focus)} de temps par geste`,
    heavyBonus && `coups lourds +${percent(heavyBonus)}`,
    ...effects(piece),
  ].filter(Boolean).join(', ') || 'Aucun bonus';
}

const effects = piece => [itemOf(piece).stun && 'étourdit parfois', itemOf(piece).burn && 'brûle l’ennemi'].filter(Boolean);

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
 * Ce que porter `piece` changerait à la tenue `worn` (`levels` : niveaux des pièces) : [{ text, better, said }] ; `said` : son bonus le dit déjà (la
 * pièce portée à cet emplacement n'y apporte rien). D'un style d'arme à l'autre, pas d'écart de dégâts : le même chiffre n'y
 * donne pas les mêmes coups.
 */
export function changes(worn, piece, levels = {}, oneHanded) {
  if (worn.includes(piece)) return [];
  const stats = outfit => statsFor(outfit, levels);
  const next = equip(worn, piece, oneHanded), sameStyle = styleOf(next) === styleOf(worn);
  const now = stats(worn), then = stats(next), bare = stats(worn.filter(n => slotOf(n) !== slotOf(piece)));
  return STATS.filter(([key]) => (sameStyle || key !== 'atk') && Math.abs(then[key] - now[key]) > 1e-9)
    .map(([key, text]) => ({ text: text(now[key], then[key]), better: then[key] > now[key], said: !!itemStat(ITEM_FOR[piece], levels[piece] ?? 1, OWN[key] ?? key) && Math.abs(now[key] - bare[key]) < 1e-9 }));
}

/** Ce que toucher `piece` fait à l'autre main, dit d'avance ; '' si rien. */
export function handsNote(worn, piece, oneHanded) {
  if (worn.includes(piece)) return '';
  if (STYLES[styleOf([piece])].hands === 2) return hasShield(worn) ? 'À deux mains : retire le bouclier' : 'À deux mains';
  const back = slotOf(piece) === 'bouclier' && oneHandedIn(equip(worn, piece, oneHanded));
  return back && !worn.includes(back) ? `Reprend ${/^[EÉ]/.test(NAMES[back]) ? 'l’' : 'la '}${NAMES[back]}` : '';
}

/** Ce que la case dit de `piece` : son bonus ; pour une arme d'un autre style que `worn`, ce que fait ce style. */
const cellText = (worn, piece, level) => (slotOf(piece) === 'epee' && styleOf([piece]) !== styleOf(worn)
  ? [STYLES[styleOf([piece])].says, ...effects(piece)].join(', ') : bonusText(piece, level));

const ROWS = [['casque', 'Casque'], ['plastron', 'Plastron'], ['epee', 'Arme'], ['bouclier', 'Bouclier']];

/** Rangées du sac : [{ slot, label, pieces: [{ piece, name, level, rarity, color, bonus, worn, hands, note, changes }] }]. */
export const bagRows = ({ owned, worn, levels, oneHanded }) => ROWS.map(([slot, label]) => ({
  slot, label,
  pieces: PIECES.filter(p => owned.has(p) && slotOf(p) === slot).map(piece => ({
    piece, name: NAMES[piece], level: levels[piece] ?? 1, rarity: rarityOf(piece), color: rarityColor(piece), bonus: cellText(worn, piece, levels[piece]),
    worn: worn.includes(piece), hands: STYLES[styleOf([piece])].hands, note: handsNote(worn, piece, oneHanded), changes: changes(worn, piece, levels, oneHanded).filter(c => !c.said),
  })),
}));
