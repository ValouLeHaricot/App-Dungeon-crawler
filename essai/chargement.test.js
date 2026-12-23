import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBlob, loadJSON, prefetch, unreadable } from './chargement.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/** `fetch` de test : envoie `chunks` un par un, toutes les `every` ms ; `silent` : puis plus rien, jamais. */
function network({ chunks = ['a'], every = 0, silent = false, status = 200, noAnswer = false }) {
  const calls = [];
  const fetch = async (url, { signal }) => {
    calls.push(String(url));
    const aborted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    aborted.catch(() => {});
    if (noAnswer) return aborted;
    const left = [...chunks];
    const body = new ReadableStream({
      start(c) { aborted.catch(e => c.error(e)); },
      async pull(c) {
        await wait(every);
        if (signal.aborted) return;
        if (left.length) c.enqueue(new TextEncoder().encode(left.shift()));
        else if (!silent) c.close();
        else await aborted.catch(() => {});
      },
    });
    return new Response(body, { status });
  };
  return { fetch, calls };
}

test('serveur muet : échec après le délai, avec un message clair', async () => {
  await assert.rejects(loadBlob('x.png', { stallMs: 40, ...network({ noAnswer: true }) }), /x\.png : pas de réponse/);
});

test('transfert arrêté en route : échec après le délai sans rien recevoir', async () => {
  await assert.rejects(loadBlob('x.png', { stallMs: 40, ...network({ chunks: ['a', 'b'], silent: true }) }), /x\.png : pas de réponse/);
});

test('connexion lente mais vivante : le transfert va au bout, bien plus long que le délai', async () => {
  const t = performance.now();
  const blob = await loadBlob('x.png', { stallMs: 80, ...network({ chunks: [...'abcdefgh'], every: 30 }) });
  assert.equal(await blob.text(), 'abcdefgh');
  assert.ok(performance.now() - t > 200);
});

test('fichier absent : « introuvable » et le code', async () => {
  await assert.rejects(loadBlob('x.png', network({ status: 404 })), /x\.png introuvable \(404\)/);
});

test('requête en file d’attente : n’échoue pas tant qu’un autre transfert reçoit, puis finit par échouer', async () => {
  const other = loadBlob('gros.png', { stallMs: 60, ...network({ chunks: [...'abcdefgh'], every: 25 }) });
  const queued = { fetch: async () => { await wait(150); return new Response('ok'); } };
  assert.equal(await (await loadBlob('x.png', { stallMs: 60, ...queued })).text(), 'ok');
  await other;
  await assert.rejects(loadBlob('y.png', { stallMs: 40, ...network({ noAnswer: true }) }), /pas de réponse/);
});

test('contenu illisible : oublié, le chargement suivant le redemande', async () => {
  const portal = network({ chunks: ['<html>'] });
  await prefetch('p.json', portal);
  await assert.rejects(loadJSON('p.json'), /p\.json illisible/);
  assert.deepEqual(await loadJSON('p.json', network({ chunks: ['[1]'] })), [1]);
  await prefetch('i.png', portal);
  assert.match(unreadable('i.png').message, /i\.png illisible/);
  assert.equal(await (await loadBlob('i.png', network({ chunks: ['ok'] }))).text(), 'ok');
});

test('réponse sans corps lisible par morceaux : lue d’un bloc, délai large mais fini', async () => {
  const bodyless = blob => ({ fetch: async (url, { signal }) => ({ ok: true, status: 200, body: null, blob: () => blob(signal) }) });
  const slow = bodyless(async () => { await wait(100); return new Blob(['ok']); });
  assert.equal(await (await loadBlob('x.png', { stallMs: 30, ...slow })).text(), 'ok');
  const dead = bodyless(signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  await assert.rejects(loadBlob('x.png', { stallMs: 5, ...dead }), /x\.png : pas de réponse/);
});

test('prefetch : le chargement suivant reprend le même transfert ; un échec est oublié', async () => {
  const net = network({ chunks: ['ok'] });
  prefetch('p.png', net);
  prefetch('p.png', net);
  assert.equal(await (await loadBlob('p.png', net)).text(), 'ok');
  assert.equal(await (await loadBlob('p.png', net)).text(), 'ok');
  assert.equal(net.calls.length, 1);
  await prefetch('q.png', network({ status: 503 }));
  assert.equal(await (await loadBlob('q.png', network({ chunks: ['q'] }))).text(), 'q');
});
