import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateFloor, isBlocked, reachable } from './etage.js';
import { SIGHT, lineOfSight, newMonster, stepMonster } from '../monstre.js';
import { allowedGroups } from '../memoire.js';

const DECOR = JSON.parse(readFileSync(new URL('../../assets/decor/index.json', import.meta.url)));
const FLOORS = [];
for (let seed = 1; seed <= 50; seed++) {
  for (const floorIndex of [0, 1, 2]) FLOORS.push({ seed, floorIndex, f: generateFloor(seed, floorIndex) });
}
/** Même vérification sur les 50 graines × 3 étages ; l'échec nomme la graine et l'étage. */
const onAll = (name, check) => test(name, () => {
  for (const { seed, floorIndex, f } of FLOORS) {
    try { check(f, floorIndex); } catch (e) {
      e.message = `graine ${seed}, étage ${floorIndex} : ${e.message}`;
      throw e;
    }
  }
});

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const key = (gx, gy) => `${gx},${gy}`;
const isFloor = (f, gx, gy) => gx >= 0 && gy >= 0 && gx < f.w && gy < f.h && f.floor[gy * f.w + gx] === 1;
const walls = f => (gx, gy) => !isFloor(f, gx, gy);
const inRoom = (r, gx, gy) => gx >= r.x && gy >= r.y && gx < r.x + r.w && gy < r.y + r.h;
const roomOf = (f, c) => f.rooms.findIndex(r => inRoom(r, c.gx, c.gy));
const touches = (cells, { gx, gy }) => SIDES.some(([dx, dy]) => cells.has(key(gx + dx, gy + dy)));
/** Salles reliées par un couloir : celles que touchent ses deux bouts. */
const endsOf = (f, corridor) => [corridor[0], corridor.at(-1)].map(([gx, gy]) =>
  SIDES.map(([dx, dy]) => roomOf(f, { gx: gx + dx, gy: gy + dy })).find(i => i >= 0));
function hops(f, from) {
  const dist = f.rooms.map(() => Infinity);
  dist[from] = 0;
  for (const _ of f.rooms) {
    for (const c of f.corridors) {
      const [a, b] = endsOf(f, c);
      dist[a] = Math.min(dist[a], dist[b] + 1);
      dist[b] = Math.min(dist[b], dist[a] + 1);
    }
  }
  return dist;
}
const along = ([a, b], step = 0.1) => {
  const n = Math.ceil(Math.hypot(b.gx - a.gx, b.gy - a.gy) / step);
  return Array.from({ length: n + 1 }, (_, i) => ({ gx: a.gx + (b.gx - a.gx) * i / n, gy: a.gy + (b.gy - a.gy) * i / n }));
};

test('même graine, même étage ; une autre graine ou un autre étage diffère', () => {
  assert.deepEqual(generateFloor(7, 1), generateFloor(7, 1));
  assert.notDeepEqual(generateFloor(7, 1).floor, generateFloor(8, 1).floor);
  assert.notDeepEqual(generateFloor(7, 1).floor, generateFloor(7, 2).floor);
});

onAll('6 à 8 salles de 4 à 7 cases, à 4 cases vides au moins les unes des autres', f => {
  assert.ok(f.rooms.length >= 6 && f.rooms.length <= 8, `${f.rooms.length} salles`);
  f.rooms.forEach((r, i) => {
    assert.ok(Math.min(r.w, r.h) >= 4 && Math.max(r.w, r.h) <= 7);
    for (const s of f.rooms.slice(i + 1)) {
      const gap = Math.max(r.x - s.x - s.w, s.x - r.x - r.w, r.y - s.y - s.h, s.y - r.y - r.h);
      assert.ok(gap >= 4, `écart ${gap}`);
    }
  });
});

onAll('le sol (ligne par ligne, gy*w+gx) est exactement les salles et les couloirs, bordé de vide', f => {
  assert.equal(f.floor.length, f.w * f.h);
  const corridor = new Set(f.corridors.flat().map(([gx, gy]) => key(gx, gy)));
  for (let gy = 0; gy < f.h; gy++) {
    for (let gx = 0; gx < f.w; gx++) {
      const expected = corridor.has(key(gx, gy)) || roomOf(f, { gx, gy }) >= 0;
      assert.equal(isFloor(f, gx, gy), expected, key(gx, gy));
      if (expected) assert.ok(gx > 0 && gy > 0 && gx < f.w - 1 && gy < f.h - 1);
    }
  }
});

onAll('couloirs d’une case de large, sans croisement, chacun entre deux salles', f => {
  for (const c of f.corridors) {
    const [a, b] = endsOf(f, c);
    assert.ok(a >= 0 && b >= 0 && a !== b);
    c.forEach(([gx, gy], i) => {
      assert.equal(SIDES.filter(([dx, dy]) => isFloor(f, gx + dx, gy + dy)).length, 2, key(gx, gy));
      if (i) assert.equal(Math.abs(gx - c[i - 1][0]) + Math.abs(gy - c[i - 1][1]), 1);
    });
  }
});

onAll('aucun couloir de plus de 12 cases (≈ 10 s de marche)', f => {
  for (const c of f.corridors) assert.ok(c.length <= 12, `${c.length} cases`);
});

test('couloirs courts : la moitié ne dépasse pas 8 cases', () => {
  const lengths = FLOORS.flatMap(({ f }) => f.corridors.map(c => c.length)).sort((a, b) => a - b);
  const median = lengths[lengths.length >> 1];
  assert.ok(median <= 8, `médiane ${median}`);
});

test('graine non entière ou hors 32 bits, étage autre que 0, 1, 2 : refusés en clair', () => {
  for (const seed of [0.5, NaN, Infinity, '1', undefined, 2 ** 32, -(2 ** 31) - 1]) {
    assert.throws(() => generateFloor(seed, 0), /graine invalide.*entier 32 bits/, `${seed}`);
  }
  for (const seed of [0, -1, -(2 ** 31), 2 ** 32 - 1]) assert.ok(generateFloor(seed, 0));
  for (const floorIndex of [-1, 3, 0.5, NaN, '1', undefined]) {
    assert.throws(() => generateFloor(1, floorIndex), /étage invalide.*0, 1 ou 2/, `${floorIndex}`);
  }
});

onAll('graphe des salles connexe, avec une boucle d’au moins 4 salles', f => {
  assert.ok(hops(f, 0).every(Number.isFinite));
  assert.ok(f.corridors.length >= f.rooms.length);
  // Un couloir de boucle : sans lui ses deux salles restent reliées, par un détour d'au moins 3 couloirs.
  const detours = f.corridors.map(c => {
    const [a, b] = endsOf(f, c);
    return hops({ ...f, corridors: f.corridors.filter(o => o !== c) }, a)[b];
  });
  assert.ok(detours.some(d => d >= 3 && Number.isFinite(d)), `détours ${detours}`);
});

onAll('entrée, escalier le plus loin, salle gardée voisine de l’escalier', f => {
  const at = kind => f.rooms.findIndex(r => r.kind === kind);
  for (const kind of ['start', 'stairs', 'guard']) assert.equal(f.rooms.filter(r => r.kind === kind).length, 1);
  assert.equal(roomOf(f, f.start), at('start'));
  assert.equal(roomOf(f, f.stairs), at('stairs'));
  assert.equal(f.guard.room, at('guard'));
  assert.equal(roomOf(f, f.guard), f.guard.room);
  const dist = hops(f, at('start'));
  assert.equal(dist[at('stairs')], Math.max(...dist));
  assert.equal(hops(f, at('stairs'))[at('guard')], 1);
});

onAll('la boucle sert : de l’entrée à l’escalier, un couloir du plus court chemin peut être évité', f => {
  const start = f.rooms.findIndex(r => r.kind === 'start'), stairs = f.rooms.findIndex(r => r.kind === 'stairs');
  const dist = hops(f, start), back = hops(f, stairs);
  assert.ok(f.corridors.some(c => {
    const [a, b] = endsOf(f, c);
    const onPath = Math.min(dist[a] + back[b], dist[b] + back[a]) + 1 === dist[stairs];
    return onPath && Number.isFinite(hops({ ...f, corridors: f.corridors.filter(o => o !== c) }, start)[stairs]);
  }));
});

onAll('tout est atteignable depuis l’entrée, accessoires debout et coffres fermés bloquants', f => {
  const blocked = isBlocked(f);
  const cells = reachable(f, f.start);
  assert.ok(cells.has(key(f.start.gx, f.start.gy)));
  assert.ok(cells.has(key(f.stairs.gx, f.stairs.gy)), 'escalier');
  assert.ok(cells.has(key(f.guard.gx, f.guard.gy)), 'gardien');
  for (const c of f.chests) assert.ok(touches(cells, c), 'coffre');
  for (const m of f.monsters) for (const p of m.patrol) assert.ok(cells.has(key(p.gx, p.gy)), 'patrouille');
  // Aucune case libre n'est murée (donc toutes les salles sont atteintes).
  for (let gy = 0; gy < f.h; gy++) {
    for (let gx = 0; gx < f.w; gx++) assert.equal(cells.has(key(gx, gy)), !blocked(gx, gy), key(gx, gy));
  }
});

onAll('l’escalier fermé et le gardien ne coupent le chemin de rien d’autre', f => {
  const solid = { ...f, props: [...f.props, { name: 'x', ...f.stairs }, { name: 'x', gx: f.guard.gx, gy: f.guard.gy }] };
  const cells = reachable(solid, f.start);
  for (const c of [...f.chests, f.stairs, f.guard]) assert.ok(touches(cells, c));
  for (const m of f.monsters) for (const p of m.patrol) assert.ok(cells.has(key(p.gx, p.gy)));
});

onAll('aucun monstre ne peut voir l’entrée, où qu’il soit sur sa patrouille', f => {
  for (const patrol of [...f.monsters.map(m => m.patrol), [f.guard, { gx: f.guard.gx + 1e-6, gy: f.guard.gy }]]) {
    for (const p of along(patrol)) {
      assert.ok(Math.hypot(p.gx - f.start.gx, p.gy - f.start.gy) >= SIGHT + 2);
      assert.ok(!lineOfSight(p, f.start, walls(f)), `vu depuis ${p.gx},${p.gy}`);
    }
  }
});

onAll('chaque patrouille se parcourt aller et retour sans se coincer', f => {
  const blocked = isBlocked(f), far = { gx: -100, gy: -100 };
  for (const { patrol } of f.monsters) {
    const length = Math.hypot(patrol[1].gx - patrol[0].gx, patrol[1].gy - patrol[0].gy);
    assert.ok(length >= 2);
    let m = newMonster(patrol);
    const visited = [false, false];
    for (let t = 0; t < 2 * length / 0.5 + 1; t += 0.05) {
      m = stepMonster(m, far, 0.05, blocked);
      if (Math.hypot(m.gx - patrol[1].gx, m.gy - patrol[1].gy) < 0.1) visited[0] = true;
      if (visited[0] && Math.hypot(m.gx - patrol[0].gx, m.gy - patrol[0].gy) < 0.1) visited[1] = true;
    }
    assert.deepEqual(visited, [true, true], JSON.stringify(patrol));
  }
});

onAll('nombre de patrouilles et groupes selon l’étage ; un seul gros monstre, seul', (f, floorIndex) => {
  assert.ok(f.monsters.length === 3 + floorIndex || f.monsters.length === 4 + floorIndex);
  const groups = new Set(allowedGroups(['ghoul', 'skeleton']).map(g => [...g].sort().join()));
  for (const { encounter } of f.monsters) {
    assert.equal(encounter.floorIndex, floorIndex);
    assert.ok(groups.has(encounter.foes.map(e => e.id).sort().join()));
    for (const foe of encounter.foes) assert.deepEqual(Object.keys(foe), ['id']);
  }
  const boss = floorIndex === 2 ? { id: 'king', boss: true } : { id: 'jailer', elite: true };
  assert.deepEqual(f.guard.encounter, { foes: [boss], floorIndex });
});

test('les groupes grossissent avec l’étage, de 1 à 3', () => {
  const sizes = [0, 1, 2].map(i => FLOORS.filter(x => x.floorIndex === i).flatMap(x => x.f.monsters.map(m => m.encounter.foes.length)));
  const mean = sizes.map(s => s.reduce((a, b) => a + b, 0) / s.length);
  assert.ok(mean[0] < mean[1] && mean[1] < mean[2], `${mean}`);
  assert.deepEqual([...new Set(sizes.flat())].sort(), [1, 2, 3]);
});

onAll('1 à 3 coffres ; rien sur un passage étroit, une entrée de salle ou une case déjà prise', f => {
  assert.ok(f.chests.length >= 1 && f.chests.length <= 3);
  const corridor = new Set(f.corridors.flat().map(([gx, gy]) => key(gx, gy)));
  const banners = f.props.filter(p => p.name === 'banniere_rouge');
  const standing = [...f.props.filter(p => p.name !== 'banniere_rouge'), ...f.chests, f.stairs, f.guard, f.start];
  assert.equal(new Set(standing.map(p => key(p.gx, p.gy))).size, standing.length);
  for (const p of [...f.props, ...f.chests, f.stairs]) {
    assert.ok(roomOf(f, p) >= 0);
    assert.ok(!touches(corridor, p), `${p.name ?? 'coffre'} devant un couloir`);
  }
  for (const p of f.props) assert.ok(p.name in DECOR, p.name);
  // Une bannière pend au-dessus d'un tonneau : elle ne bloque jamais une case qui paraît vide.
  for (const b of banners) assert.ok(f.props.some(p => p.name === 'tonneau' && p.gx === b.gx && p.gy === b.gy));
});

onAll('torches et bannières sur un mur du fond, une seule chose par mur, chaque salle éclairée', f => {
  const hung = [...f.torches, ...f.props.filter(p => p.name === 'banniere_rouge')];
  for (const { gx, gy, side } of hung) {
    assert.ok(isFloor(f, gx, gy));
    assert.ok(side === 'right' ? !isFloor(f, gx, gy - 1) : side === 'left' && !isFloor(f, gx - 1, gy));
  }
  assert.equal(new Set(hung.map(t => `${t.gx},${t.gy},${t.side}`)).size, hung.length);
  for (const r of f.rooms) assert.ok(f.torches.some(t => inRoom(r, t.gx, t.gy)));
});

test('isBlocked : hors sol, accessoire debout, coffre fermé ; squelette au sol et coffre ouvert laissent passer', () => {
  const f = { ...generateFloor(1, 0), props: [], chests: [] };
  f.chests.push({ gx: f.start.gx + 1, gy: f.start.gy });
  f.props.push({ name: 'tonneau', gx: f.start.gx, gy: f.start.gy + 1 });
  f.props.push({ name: 'pilier', gx: f.start.gx - 1, gy: f.start.gy });
  f.props.push({ name: 'squelette_sol', gx: f.start.gx, gy: f.start.gy - 1 });
  const blocked = isBlocked(f);
  assert.equal(blocked(f.start.gx - 1, f.start.gy), true);
  assert.equal(blocked(f.start.gx, f.start.gy - 1), false);
  assert.equal(blocked(f.start.gx, f.start.gy), false);
  assert.equal(blocked(f.start.gx, f.start.gy + 1), true);
  assert.equal(blocked(f.start.gx + 1, f.start.gy), true);
  f.chests[0].open = true;
  assert.equal(blocked(f.start.gx + 1, f.start.gy), false);
  for (const [x, y] of [[0, 0], [-1, 5], [f.w, 5], [5, f.h]]) assert.equal(blocked(x, y), true);
});
