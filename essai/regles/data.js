// Repris de La Crypte (ValouLeHaricot/app-test-Iphone), src/game/data.js
// Données du jeu : équipement, ennemis, compétences, étages.
// Ce fichier ne dépend pas de three.js : il est testé directement.

export const GESTURES = ['tap', 'left', 'right', 'up', 'down'];

export const RARITY = {
  commun: { name: 'Commun', mul: 1, color: '#b9b2a8' },
  rare: { name: 'Rare', mul: 1.6, color: '#d6c08a' },
  epique: { name: 'Épique', mul: 2.4, color: '#e5261c' },
};

export const MAX_ITEM_LEVEL = 5;

/**
 * Équipement permanent. `stats` donne la valeur au niveau 1, `perLevel` ce qui
 * s'ajoute à chaque niveau. `look` sert au rendu 3D (world/gear.js).
 */
export const ITEMS = {
  // Armes
  epee_rouillee: { slot: 'weapon', name: 'Épée rouillée', rarity: 'commun', stats: { atk: 1 }, perLevel: { atk: 0.08 }, look: 'sword' },
  hache_bourreau: { slot: 'weapon', name: 'Hache de bourreau', rarity: 'rare', stats: { atk: 1.2 }, perLevel: { atk: 0.09 }, look: 'axe', desc: 'Coups lourds plus forts' , heavyBonus: 0.25 },
  masse_cloutee: { slot: 'weapon', name: 'Masse cloutée', rarity: 'rare', stats: { atk: 1.12 }, perLevel: { atk: 0.08 }, look: 'mace', desc: 'Un coup parfait peut étourdir', stun: 0.18 },
  epee_runique: { slot: 'weapon', name: 'Épée runique', rarity: 'epique', stats: { atk: 1.35 }, perLevel: { atk: 0.1 }, look: 'runeSword', desc: 'Les coups finaux brûlent', burn: 6 },
  // Boucliers
  bouclier_rond: { slot: 'shield', name: 'Bouclier rond', rarity: 'commun', stats: { block: 0.3 }, perLevel: { block: 0.04 }, look: 'round' },
  ecu_croise: { slot: 'shield', name: 'Écu croisé', rarity: 'rare', stats: { block: 0.42 }, perLevel: { block: 0.04 }, look: 'heater' },
  pavois_noir: { slot: 'shield', name: 'Pavois noir', rarity: 'epique', stats: { block: 0.55 }, perLevel: { block: 0.04 }, look: 'tower', desc: 'Une parade parfaite renvoie des dégâts', riposte: 8 },
  // Casques (ornements posés sur le heaume du héros)
  heaume_simple: { slot: 'helmet', name: 'Heaume simple', rarity: 'commun', stats: { focus: 0 }, perLevel: { focus: 0.02 }, look: 'plain' },
  heaume_cornu: { slot: 'helmet', name: 'Heaume cornu', rarity: 'rare', stats: { focus: 0.08 }, perLevel: { focus: 0.02 }, look: 'horns', desc: 'Fenêtre de timing élargie' },
  heaume_crete: { slot: 'helmet', name: 'Heaume à crête rouge', rarity: 'rare', stats: { focus: 0.04, hp: 10 }, perLevel: { focus: 0.015, hp: 4 }, look: 'crest' },
  couronne_brisee: { slot: 'helmet', name: 'Couronne brisée', rarity: 'epique', stats: { focus: 0.1, atk: 0.1 }, perLevel: { focus: 0.02, atk: 0.03 }, look: 'crown', desc: 'Butin du Roi sans tombe', bossOnly: true },
  // Armures (teinte et runes sur le modèle du héros)
  haillons: { slot: 'armor', name: 'Haillons de pèlerin', rarity: 'commun', stats: { hp: 0, breath: 1 }, perLevel: { hp: 6 }, look: 'rags', desc: 'Commence chaque combat avec +1 souffle' },
  cotte_mailles: { slot: 'armor', name: 'Cotte de mailles', rarity: 'commun', stats: { hp: 20 }, perLevel: { hp: 8 }, look: 'mail' },
  plaques_runiques: { slot: 'armor', name: 'Plaques runiques', rarity: 'epique', stats: { hp: 45, armor: 0.1 }, perLevel: { hp: 10, armor: 0.02 }, look: 'runic', desc: 'Réduit les dégâts subis' },
};

export const STARTING_GEAR = {
  weapon: 'epee_rouillee',
  shield: 'bouclier_rond',
  helmet: 'heaume_simple',
  armor: 'cotte_mailles',
};

export const BASE_HP = 100;

/** Prix en or pour passer un objet du niveau `lvl` au suivant. */
export function upgradeCost(itemId, lvl) {
  const it = ITEMS[itemId];
  if (!it || lvl >= MAX_ITEM_LEVEL) return null;
  return Math.round((30 * Math.pow(lvl, 1.55) * RARITY[it.rarity].mul) / 5) * 5;
}

/**
 * Ennemis. `clips` relie les rôles aux animations du modèle. Les attaques
 * listent les gestes demandés au joueur pour parer ou esquiver.
 */
export const ENEMIES = {
  ghoul: {
    name: 'Goule',
    model: 'ghoul',
    hp: 110,
    dmg: 1,
    gold: [8, 14],
    scale: 1,
    lean: 0.62,
    cry: 'La goule t’a vu',
    attacks: ['griffes', 'bond', 'fauche'],
  },
  skeleton: {
    name: 'Squelette en armure',
    model: 'skeleton',
    hp: 135,
    dmg: 1.15,
    gold: [10, 16],
    scale: 1,
    lean: 0.15,
    cry: 'Les os se redressent',
    attacks: ['taille', 'estoc', 'moulinet'],
  },
  jailer: {
    name: 'Geôlier',
    model: 'jailer',
    hp: 240,
    dmg: 1.45,
    gold: [26, 38],
    scale: 1,
    lean: 0.2,
    elite: true,
    cry: 'Le geôlier fait tourner son fléau',
    attacks: ['fleau', 'charge', 'ecrasement'],
  },
  king: {
    name: 'Roi sans tombe',
    model: 'king',
    hp: 520,
    dmg: 1.6,
    gold: [140, 160],
    scale: 1.12,
    lean: 0.1,
    boss: true,
    cry: 'Le Roi sans tombe se lève',
    attacks: ['jugement', 'balayage', 'colere', 'decret'],
  },
};

/**
 * Attaques ennemies. `hits` : gestes attendus et délai depuis le coup précédent
 * (en secondes). `dmg` par coup reçu. `clip` est le rôle d’animation utilisé.
 */
export const ENEMY_ATTACKS = {
  // `s0`/`r0` : pose de départ et fin d’armé (secondes dans l’animation),
  // `h` : instant de l’impact dans l’animation, `gap` : délai réel entre deux coups.
  // Goule (timings du prototype validé)
  griffes: { clip: 'attack', run: true, dmg: 12, s0: 0.1, r0: 0.5, tail: 0.25, hits: [{ h: 0.8, g: 'tap' }, { h: 1.4, g: 'right', gap: 0.66 }] },
  bond: { clip: 'leap', run: false, dmg: 20, s0: 0.9, r0: 1.58, tail: 0.72, hits: [{ h: 2.4, g: 'left' }], hint: 'Elle se ramasse pour bondir' },
  fauche: { clip: 'reap', run: true, dmg: 8, s0: 2, r0: 2.32, tail: 0.28, hits: [{ h: 2.6, g: 'tap' }, { h: 3.35, g: 'down', gap: 0.74 }, { h: 4.3, g: 'tap', gap: 0.9 }], hint: 'Elle tourne : recule au 2e coup' },
  // Squelette
  taille: { clip: 'attack', run: true, dmg: 13, s0: 0.1, r0: 0.4, tail: 0.25, hits: [{ h: 0.67, g: 'tap' }, { h: 1.23, g: 'tap', gap: 0.56 }], hint: 'Deux coups secs' },
  estoc: { clip: 'thrust', run: true, dmg: 18, s0: 0.1, r0: 0.48, tail: 0.25, hits: [{ h: 0.75, g: 'right' }], hint: 'Il vise le cœur' },
  moulinet: { clip: 'spin', run: true, dmg: 10, s0: 0.15, r0: 0.52, tail: 0.25, hits: [{ h: 0.8, g: 'down' }, { h: 1.55, g: 'tap', gap: 0.7 }, { h: 2.27, g: 'left', gap: 0.68 }], hint: 'Moulinet d’os' },
  // Geôlier
  fleau: { clip: 'attack', run: true, dmg: 16, s0: 0.5, r0: 0.88, tail: 0.27, hits: [{ h: 1.15, g: 'tap' }, { h: 2.02, g: 'tap', gap: 0.82 }, { h: 3.05, g: 'right', gap: 0.9 }], hint: 'Le fléau tourne' },
  charge: { clip: 'charge', run: false, dmg: 26, s0: 0.9, r0: 1.58, tail: 0.72, hits: [{ h: 2.4, g: 'up' }], hint: 'Il baisse la tête et charge' },
  ecrasement: { clip: 'slam', run: true, dmg: 22, s0: 0.1, r0: 0.4, tail: 0.25, hits: [{ h: 0.65, g: 'down' }, { h: 1.55, g: 'tap', gap: 0.9 }], hint: 'Il lève son fléau très haut' },
  // Roi
  jugement: { clip: 'attack', run: true, dmg: 30, s0: 0.2, r0: 0.7, tail: 0.3, hits: [{ h: 1.03, g: 'right' }], hint: 'Jugement' },
  balayage: { clip: 'sweep', run: true, dmg: 16, s0: 2, r0: 2.32, tail: 0.28, hits: [{ h: 2.6, g: 'up' }, { h: 3.35, g: 'down', gap: 0.74 }, { h: 4.3, g: 'tap', gap: 0.9 }], hint: 'Un balayage au ras du sol' },
  colere: { clip: 'combo', run: true, dmg: 13, s0: 0.05, r0: 0.3, tail: 0.27, hits: [{ h: 0.57, g: 'tap' }, { h: 1.3, g: 'tap', gap: 0.62 }, { h: 2.27, g: 'right', gap: 0.78 }, { h: 2.9, g: 'tap', gap: 0.55 }], hint: 'Colère du roi' },
  decret: { clip: 'cast', run: false, dmg: 26, s0: 0.5, r0: 1.25, tail: 0.4, hits: [{ h: 1.65, g: 'left' }, { h: 2.7, g: 'right', gap: 0.95 }], hint: 'Le décret frappe deux fois', phase2: true },
};

/** Attaques du héros : un geste = un mouvement d’épée. */
export const HERO_MOVES = {
  light: { name: 'Frapper', gestures: 2, breath: +1, dmg: 9, gap: 0.74 },
  heavy: { name: 'Coup lourd', gestures: 3, breath: -2, dmg: 12, gap: 0.6 },
};

/**
 * Compétences trouvées dans le donjon (perdues à la mort).
 * `max` : niveau maximal en la reprenant plusieurs fois.
 * `active` : ajoute un bouton en combat.
 */
export const SKILLS = {
  poison: { name: 'Lame empoisonnée', icon: '☠', max: 3, desc: (l) => `Chaque coup réussi empoisonne : ${2 * l} dégâts par tour, cumulable.` },
  double: { name: 'Double frappe', icon: '⚔', max: 2, desc: (l) => `Frapper demande ${2 + l} gestes. Les effets de coup s’appliquent à chacun.` },
  riposte: { name: 'Riposte', icon: '⛨', max: 3, desc: (l) => `Une parade parfaite inflige ${6 * l} dégâts.` },
  vampire: { name: 'Soif de sang', icon: '❦', max: 3, desc: (l) => `Chaque coup parfait te soigne de ${2 * l} PV.` },
  fer: { name: 'Peau de fer', icon: '◈', max: 3, desc: (l) => `Dégâts subis réduits de ${10 * l} %.` },
  souffle: { name: 'Souffle profond', icon: '◇', max: 2, desc: (l) => `Commence chaque combat avec ${l} souffle${l > 1 ? 's' : ''} en plus.` },
  fureur: { name: 'Fureur', icon: '✦', max: 3, desc: (l) => `Sous 35 % de vie, tes dégâts augmentent de ${25 * l} %.` },
  bourreau: { name: 'Bourreau', icon: '✚', max: 3, desc: (l) => `Coups finaux : +${40 * l} % de dégâts.` },
  fantome: { name: 'Pas fantôme', icon: '☽', max: 2, desc: (l) => `Une esquive parfaite rend ${l} souffle et renforce ton prochain coup de 30 %.` },
  regen: { name: 'Prière des morts', icon: '✝', max: 3, desc: (l) => `Après chaque combat, tu récupères ${8 * l} PV.` },
  tourbillon: { name: 'Tourbillon', icon: '❂', max: 2, active: true, cost: 3, desc: (l) => `Nouvelle attaque : 4 gestes rapides, ${l === 1 ? '+40' : '+80'} % de dégâts. Coûte 3 souffles.` },
  sang: { name: 'Lame de sang', icon: '♥', max: 2, active: true, cost: 2, desc: (l) => `Nouvelle attaque : 3 gestes, te soigne de ${25 * l} % des dégâts infligés. Coûte 2 souffles.` },
  bouclier: { name: 'Coup de bouclier', icon: '⬣', max: 2, active: true, cost: 1, desc: (l) => `Nouvelle attaque : 1 geste. Si parfait, l’ennemi est étourdi${l > 1 ? ' et perd 15 PV' : ''}. Coûte 1 souffle.` },
};

/** Structure des étages. */
export const FLOORS = [
  { name: 'Les Cryptes', theme: 'crypt', layers: 5, enemies: [['ghoul', 3], ['skeleton', 1]], elite: null },
  { name: 'Les Prisons', theme: 'prison', layers: 6, enemies: [['skeleton', 2], ['ghoul', 1]], elite: 'jailer', pack: 3 },
  { name: 'La Salle du Trône', theme: 'throne', layers: 4, enemies: [['skeleton', 1], ['ghoul', 1]], elite: 'jailer', boss: 'king' },
];

export const ROOM_TYPES = {
  start: { name: 'Entrée', icon: '' },
  combat: { name: 'Combat', icon: '⚔' },
  elite: { name: 'Élite', icon: '☠' },
  chest: { name: 'Coffre', icon: '▣' },
  shrine: { name: 'Autel', icon: '✝' },
  stairs: { name: 'Escalier', icon: '▼' },
  boss: { name: 'Le Roi', icon: '♛' },
};
