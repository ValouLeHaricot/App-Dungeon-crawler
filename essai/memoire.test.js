import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GPU_BUDGET, MAX_TEXTURE_SIDE, textureBytes, heaviestOutfit, slotOf } from './memoire.js';

// Planches réelles du héros (assets/hero ; HERO_DIR pour en vérifier d'autres). Taille lue dans l'en-tête
// PNG (IHDR), pas dans le JSON : c'est l'image que la page envoie au GPU.
const DIR = new URL(process.env.HERO_DIR ? `file://${process.env.HERO_DIR}/` : '../assets/hero/', import.meta.url);
const pngSize = name => {
  const b = readFileSync(new URL(`${name}.png`, DIR));
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

test('octets GPU d\'une texture RGBA 8 bits sans mipmaps', () => {
  assert.equal(textureBytes(4096, 2048), 4096 * 2048 * 4);
  assert.equal(slotOf('casque_2'), 'casque');
});

test('tenue la plus lourde : un calque par emplacement, le plus lourd, plus le corps', () => {
  const sizes = { corps: 100, casque_1: 5, casque_2: 7, epee_1: 3 };
  assert.deepEqual(heaviestOutfit(sizes), { names: ['corps', 'casque_2', 'epee_1'], bytes: 110 });
});

test('R32 : planches du héros ≤ 4096 px de côté, tenue complète la plus lourde < 120 Mo de GPU', () => {
  const { calques } = JSON.parse(readFileSync(new URL('index.json', DIR), 'utf8'));
  const sizes = {};
  for (const name of calques) {
    const { w, h } = pngSize(name);
    assert.ok(Math.max(w, h) <= MAX_TEXTURE_SIDE, `${name} : ${w} × ${h} dépasse ${MAX_TEXTURE_SIDE}`);
    sizes[name] = textureBytes(w, h);
  }
  const worst = heaviestOutfit(sizes);
  assert.equal(worst.names.length, 5);               // corps + casque, plastron, épée, bouclier
  assert.ok(worst.bytes < GPU_BUDGET, `tenue ${worst.names} : ${(worst.bytes / 2 ** 20).toFixed(1)} Mo`);
});
