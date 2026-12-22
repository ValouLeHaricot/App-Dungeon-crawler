// Repris de La Crypte (ValouLeHaricot/app-test-Iphone), src/core/util.js
// Petits outils mathématiques et aléatoires partagés par tout le jeu.

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => {
  t = clamp(t);
  return t * t * (3 - 2 * t);
};
export const easeOut = (t, p = 2) => 1 - Math.pow(1 - clamp(t), p);

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
export function makeRng(seed = 1) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => a + Math.floor(next() * (b - a + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    shuffle(arr) {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
    weighted(entries) {
      const total = entries.reduce((n, [, w]) => n + w, 0);
      let r = next() * total;
      for (const [v, w] of entries) if ((r -= w) <= 0) return v;
      return entries.at(-1)[0];
    },
  };
}

/** Attente dans un générateur de séquence : `yield* wait(0.5)`. */
export function* wait(t) {
  while (t > 0) t -= yield;
}

export const angleDelta = (from, to) => {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
