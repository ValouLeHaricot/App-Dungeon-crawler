import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const at = file => new URL(file, import.meta.url);
const html = readFileSync(at('./index.html'), 'utf8');

test('la page demande d’avance exactement les modules du jeu', () => {
  const seen = new Set();
  const visit = url => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    for (const [, path] of readFileSync(url, 'utf8').matchAll(/^(?:import|export)[^;]*? from '(\.[^']+)'/gm)) visit(new URL(path, url));
  };
  visit(at('./main.js'));
  const listed = [...html.matchAll(/<link rel="modulepreload" href="(\.[^"]+)">/g)].map(m => at(m[1]).href);
  assert.deepEqual(listed.sort(), [...seen].sort());
  const cdn = /"three": "([^"]+)"/.exec(html)[1];
  assert.ok(html.includes(`<link rel="modulepreload" href="${cdn}" crossorigin>`), 'même adresse de Three.js que la carte d’import');
});

test('avant la première image : écran de lancement dans la page, commandes cachées, aucun mot d’essai', () => {
  assert.match(html, /<div id="lancement">/);
  assert.match(html, /<div id="ui" hidden>/);
  assert.match(html, /<title>Donjon<\/title>/);
});
