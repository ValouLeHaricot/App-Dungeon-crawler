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

// casque_2 → casque : une seule pièce portée par emplacement.
export const slotOf = name => name.split('_')[0];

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
