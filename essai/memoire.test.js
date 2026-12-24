import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './niveau/faux-three.js';
import { GPU_BUDGET, MAX_TEXTURE_SIDE, textureBytes, heaviestOutfit, slotOf, SLOT_OF } from './memoire.js';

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

test('emplacements : une hache occupe celui de l\'arme, le capuchon celui du casque', () => {
  assert.equal(slotOf('hache_double'), 'epee');
  assert.equal(slotOf('hache_bucheron'), 'epee');
  assert.equal(slotOf('epee_longue'), 'epee');
  assert.equal(slotOf('casque_capuche'), 'casque');
  assert.equal(slotOf('plastron_templier'), 'plastron');
  assert.equal(slotOf('bouclier_1'), 'bouclier');
  const sizes = { corps: 100, epee_1: 3, hache_double: 9, epee_longue: 4 };
  assert.deepEqual(heaviestOutfit(sizes), { names: ['corps', 'hache_double'], bytes: 109 });
});

test('emplacements : un préfixe inconnu est refusé, chaque pièce livrée a le sien', () => {
  assert.throws(() => slotOf('cape_1'), /cape_1.*emplacement inconnu/);
  assert.throws(() => slotOf('toString_1'), /emplacement inconnu/);
  const seen = new Set();
  for (const dir of ['hero', 'hero-epee2', 'hero-hache2', 'hero-combat', 'hero-combat-epee2', 'hero-combat-hache2']) {
    const { calques } = JSON.parse(readFileSync(new URL(`../assets/${dir}/index.json`, import.meta.url), 'utf8'));
    const pieces = calques.filter(n => n !== 'corps');
    assert.equal(pieces.length, dir.includes('2') ? 7 : 9, dir);      // une arme à deux mains n'est que dans son propre jeu
    for (const name of pieces) seen.add(name);
    for (const name of pieces) assert.ok(Object.values(SLOT_OF).includes(slotOf(name)), `${dir}/${name}`);
  }
  assert.equal(seen.size, 11);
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

// Combat (Review Focus 5) : tenue de combat la plus lourde (assets/hero-combat) + tous les groupes de
// 1 à 3 monstres permis (ruling C9 : le roi avec au plus un autre), atlas partagés entre monstres de
// même espèce, décor de l'étage (il reste sur le GPU), image peinte et cibles de composition (une par acteur, plus l'image de jeu).
test('combat : tenue complète + 3 monstres < 120 Mo de GPU, côtés ≤ 4096', async () => {
  const { battleBytes, allowedGroups } = await import('./memoire.js');
  const root = new URL('../assets/', import.meta.url);
  const size = path => {
    const b = readFileSync(new URL(path, root));
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    assert.ok(Math.max(w, h) <= MAX_TEXTURE_SIDE, `${path} : ${w} × ${h}`);
    return { w, h };
  };
  const cellOf = path => JSON.parse(readFileSync(new URL(path, root), 'utf8')).cell;
  const { calques } = JSON.parse(readFileSync(new URL('hero-combat/index.json', root), 'utf8'));
  const hero = {};
  for (const n of calques) { const { w, h } = size(`hero-combat/${n}.png`); hero[n] = textureBytes(w, h); }
  const ids = Object.keys(JSON.parse(readFileSync(new URL('monstres/index.json', root), 'utf8')));
  const monsters = Object.fromEntries(ids.map(id => {
    const { w, h } = size(`monstres/${id}/corps.png`);
    return [id, { bytes: textureBytes(w, h), cell: cellOf(`monstres/${id}/corps.json`) }];
  }));
  const { FLOOR_DECOR_NAMES } = await import('./niveau/rendu-etage.js');
  const bytesOf = path => { const { w, h } = size(path); return textureBytes(w, h); };
  const painted = Object.values(JSON.parse(readFileSync(new URL('fonds/index.json', root), 'utf8'))).map(b => bytesOf(`fonds/${b.file}`));
  const decor = FLOOR_DECOR_NAMES.reduce((s, n) => s + bytesOf(`decor/${n}.png`), 0) + Math.max(...painted);
  const groups = allowedGroups(ids);
  assert.ok(groups.some(g => g.length === 3) && groups.some(g => g.includes('king')));
  assert.ok(!groups.some(g => g.includes('king') && g.length === 3), 'C9 : jamais le roi et deux autres');
  let worst = { bytes: 0 };
  for (const g of groups) {
    const r = battleBytes({ hero, heroCell: cellOf('hero-combat/corps.json'), monsters, group: g, decor, game: { w: 393, h: 852 } });
    if (r.bytes > worst.bytes) worst = { ...r, group: g };
  }
  assert.ok(worst.bytes < GPU_BUDGET, `${worst.group} : ${(worst.bytes / 2 ** 20).toFixed(1)} Mo`);
  // C9 avec les vraies planches : roi 4038 × 2939 px (45,3 Mo), geôlier 2366 × 2735 (24,7 Mo) ; le pire
  // combat est le roi et le geôlier face à la tenue la plus lourde.
  assert.deepEqual(size('monstres/king/corps.png'), { w: 4038, h: 2939 });
  assert.equal((monsters.king.bytes / 2 ** 20).toFixed(1), '45.3');
  assert.deepEqual([...worst.group].sort(), ['jailer', 'king']);
  // Tenue de combat la plus lourde (nouvelles pièces comprises) + goule, squelette et geôlier, et
  // avec le roi seul.
  const outfit = heaviestOutfit(hero);
  assert.equal(outfit.names.length, 5);
  const trio = outfit.bytes + monsters.ghoul.bytes + monsters.skeleton.bytes + monsters.jailer.bytes;
  assert.ok(trio < GPU_BUDGET, `tenue + goule + squelette + geôlier : ${(trio / 2 ** 20).toFixed(1)} Mo`);
  assert.ok(outfit.bytes + monsters.king.bytes < GPU_BUDGET);
  const kingJailer = battleBytes({ hero, heroCell: cellOf('hero-combat/corps.json'), monsters, group: ['king', 'jailer'], decor, game: { w: 393, h: 852 } });
  assert.ok(kingJailer.bytes < GPU_BUDGET, `roi + geôlier : ${(kingJailer.bytes / 2 ** 20).toFixed(1)} Mo`);
});

test('styles à deux mains : quatre calques portés, côtés ≤ 4096, plus légers que la tenue au bouclier', () => {
  const root = new URL('../assets/', import.meta.url);
  const outfit = dir => {
    const { calques } = JSON.parse(readFileSync(new URL(`${dir}/index.json`, root), 'utf8'));
    return heaviestOutfit(Object.fromEntries(calques.map(n => {
      const b = readFileSync(new URL(`${dir}/${n}.png`, root));
      const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
      assert.ok(Math.max(w, h) <= MAX_TEXTURE_SIDE, `${dir}/${n} : ${w} × ${h}`);
      return [n, textureBytes(w, h)];
    })));
  };
  for (const base of ['hero-combat', 'hero']) {
    const shield = outfit(base);
    for (const style of ['epee2', 'hache2']) {
      const two = outfit(`${base}-${style}`);
      assert.equal(two.names.length, 4);              // corps, casque, plastron, arme : jamais de bouclier
      assert.ok(!two.names.some(n => n.startsWith('bouclier')) && two.bytes < shield.bytes);
    }
  }
});
