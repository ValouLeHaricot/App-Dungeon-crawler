// Budget mémoire GPU de la page (ruling R32) — fonctions pures, sans Three.js (testées par node:test).
//
// Une planche du héros en grille de cellules faisait 8888 × 6112 px RGBA, soit ≈ 207 Mo de GPU par
// calque : Safari iOS tuait la page au changement d'équipement (le calque nouvellement porté n'était
// envoyé au GPU qu'à son premier affichage), et 8888 dépasse la taille de texture garantie (4096
// retenu). Les planches sont maintenant des atlas serrés (fabrique, pack.py) ; la page ne charge que
// les calques portés.

export const MAX_TEXTURE_SIDE = 4096;
export const GPU_BUDGET = 120 * 2 ** 20;        // tenue complète portée (corps + 4 pièces), octets

// Texture RGBA 8 bits, sans mipmaps (filtrage au plus proche).
export const textureBytes = (w, h) => w * h * 4;

// Emplacement d'une pièce selon le début de son nom (casque_2 → casque) : une seule pièce portée par
// emplacement ; une hache occupe celui de l'arme.
export const SLOT_OF = { casque: 'casque', plastron: 'plastron', epee: 'epee', hache: 'epee', bouclier: 'bouclier' };
export function slotOf(name) {
  const prefix = name.split('_')[0];
  if (!Object.hasOwn(SLOT_OF, prefix)) {
    throw new Error(`pièce « ${name} » : emplacement inconnu (préfixes connus : ${Object.keys(SLOT_OF).join(', ')})`);
  }
  return SLOT_OF[prefix];
}

// Tenue la plus lourde possible : le corps plus, par emplacement, la pièce la plus lourde.
// `sizes` : { calque: octets }.
export function heaviestOutfit(sizes) {
  const best = new Map();
  for (const [name, bytes] of Object.entries(sizes)) {
    if (name === 'corps') continue;
    const slot = slotOf(name);
    if (!best.has(slot) || bytes > sizes[best.get(slot)]) best.set(slot, name);
  }
  const names = ['corps', ...best.values()].filter(n => n in sizes);
  return { names, bytes: names.reduce((s, n) => s + sizes[n], 0) };
}

// Mo affichés (1 Mo = 2^20 octets), une décimale.
export const megabytes = bytes => (bytes / 2 ** 20).toFixed(1);

// Groupes de 1 à 3 monstres (espèces `ids`, répétitions permises) qu'un combat peut opposer au
// chevalier : le roi avec au plus une autre créature (ruling C9 ; planche de combat du roi 3486 × 3832 px
// = 51,0 Mo, le geôlier 28,0 Mo : roi + geôlier + tenue la plus lourde est le pire cas, sous 120 Mo).
export function allowedGroups(ids) {
  const out = [];
  const rec = (start, group) => {
    if (group.length) out.push(group);
    if (group.length === 3) return;
    for (let i = start; i < ids.length; i++) rec(i, [...group, ids[i]]);
  };
  rec(0, []);
  return out.filter(g => !(g.includes('king') && g.length > 2));
}

// Mémoire GPU d'un combat (octets) : tenue la plus lourde (`hero` : { calque: octets }), un atlas par
// espèce du groupe (partagé entre créatures de même espèce), le décor de l'arène, et les cibles de
// composition (une cellule par acteur) plus l'image de jeu.
export function battleBytes({ hero, heroCell, monsters, group, decor, game }) {
  const outfit = heaviestOutfit(hero);
  const species = [...new Set(group)];
  const atlases = species.reduce((s, id) => s + monsters[id].bytes, 0);
  const targets = textureBytes(...heroCell) + group.reduce((s, id) => s + textureBytes(...monsters[id].cell), 0)
    + textureBytes(game.w, game.h);
  return { bytes: outfit.bytes + atlases + decor + targets, outfit: outfit.names };
}
