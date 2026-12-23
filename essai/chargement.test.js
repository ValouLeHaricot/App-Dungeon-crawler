import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBlob, loadJSON, prefetch, unreadable, again, calm, launchProgress } from './chargement.js';

console.warn = () => {};         // « nouvel essai » : attendu ici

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

test('coupure du réseau : message en français, avant comme pendant le transfert', async () => {
  await assert.rejects(loadBlob('x.png', { fetch: () => Promise.reject(new TypeError('Failed to fetch')) }), { message: 'x.png : connexion coupée' });
  const body = new ReadableStream({ pull(c) { c.error(new TypeError('network error')); } });
  await assert.rejects(loadBlob('x.png', { fetch: async () => new Response(body) }), { message: 'x.png : connexion coupée' });
});

test('page cachée plus longtemps que le délai : le transfert attend, puis reprend', async () => {
  globalThis.document = { hidden: true, addEventListener() {}, removeEventListener() {} };
  try {
    const late = { fetch: async () => { await wait(200); document.hidden = false; await wait(20); return new Response('ok'); } };
    assert.equal(await (await loadBlob('x.png', { stallMs: 60, ...late })).text(), 'ok');
    await assert.rejects(loadBlob('y.png', { stallMs: 40, ...network({ noAnswer: true }) }), /pas de réponse/);
  } finally {
    delete globalThis.document;
  }
});

test('again : deux nouveaux essais, puis la dernière erreur', async () => {
  let n = 0;
  assert.equal(await again(async () => { if (++n < 3) throw new Error(`échec ${n}`); return 'ok'; }, { pause: 1 }), 'ok');
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(again(async () => { throw new Error(`échec ${++n}`); }, { pause: 1 }), /échec 3/);
});

test('again : page cachée, le nouvel essai attend son retour', async () => {
  let shown;
  globalThis.document = { hidden: true, addEventListener: (type, fn) => { shown = fn; }, removeEventListener() {} };
  try {
    let n = 0;
    const done = again(async () => { if (++n < 2) throw new Error('coupée'); return 'ok'; }, { pause: 1 });
    await wait(30);
    assert.equal(n, 1);
    document.hidden = false;
    shown();
    assert.equal(await done, 'ok');
  } finally {
    delete globalThis.document;
  }
});

test('prefetch pour un seul usage : le contenu n’est pas gardé après', async () => {
  const net = network({ chunks: ['ok'] });
  prefetch('une-fois.png', { ...net, once: true });
  await loadBlob('une-fois.png', net);
  await loadBlob('une-fois.png', net);
  assert.equal(net.calls.length, 2);
});

test('calm : attend la fin des transferts en cours, jamais plus que son délai', async () => {
  const t = performance.now();
  await calm(1000);
  assert.ok(performance.now() - t < 20, 'rien en cours : tout de suite');
  const slow = loadBlob('x.png', network({ chunks: ['a', 'b'], every: 40 }));
  await calm(30);
  assert.ok(performance.now() - t < 90, 'délai');
  await calm(5000);
  assert.ok(performance.now() - t >= 80 && performance.now() - t < 1000, 'fin du transfert');
  await slow;
});

test('avancement : part des octets reçus, ne recule jamais, 1 quand tout est là', async () => {
  const seen = [];
  const stop = launchProgress(p => seen.push(p));
  const sized = (chunks, every) => { const net = network({ chunks, every }); return { fetch: async (...a) => { const r = await net.fetch(...a); return new Response(r.body, { headers: { 'content-length': chunks.join('').length } }); } }; };
  await Promise.all([loadBlob('a.png', sized([...'abcdefgh'], 5)), loadBlob('b.png', sized([...'abcdefgh'], 9))]);
  stop();
  const n = seen.length;
  assert.ok(n > 8 && seen.every((p, i) => p >= (seen[i - 1] ?? 0) && p <= 1), String(seen));
  assert.equal(seen.at(-1), 1);
  await loadBlob('c.png', network({}));
  assert.equal(seen.length, n, 'après le lancement, plus de suivi');
});
