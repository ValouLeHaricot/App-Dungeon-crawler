import { test } from 'node:test';
import assert from 'node:assert/strict';

// hero.js importe three (carte d'import du navigateur) : on teste checkLayers sans charger Three.js.
const src = (await import('node:fs')).readFileSync(new URL('./hero.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('export function checkLayers'), src.indexOf('export class HeroLayers'));
const checkLayers = new Function(`${body.replace('export ', '')}; return checkLayers;`)();

const meta = (over = {}) => ({
  cell: [98, 75], anchor: [49, 69], directions: 8,
  anims: { idle: { fps: 12, frames: 6, loop: true, rects: [] } }, ...over,
});

test('calques compatibles : aucune erreur', () => {
  checkLayers({ corps: { meta: meta() }, casque_1: { meta: meta() } });
});

test('calque incompatible : erreur qui nomme le calque et la différence', () => {
  assert.throws(() => checkLayers({ corps: { meta: meta() }, casque_1: { meta: meta({ anchor: [50, 69] }) } }),
    /calque « casque_1 ».*ancre 50,69 au lieu de 49,69/);
  assert.throws(() => checkLayers({ corps: { meta: meta() }, epee_1: { meta: meta({ cell: [90, 75] }) } }),
    /calque « epee_1 ».*cellule/);
  assert.throws(() => checkLayers({
    corps: { meta: meta() },
    epee_1: { meta: meta({ anims: { idle: { fps: 12, frames: 5, loop: true, rects: [] } } }) },
  }), /calque « epee_1 ».*animations/);
});
