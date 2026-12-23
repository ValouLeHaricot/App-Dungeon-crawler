// Transferts de la page (planches, JSON, décor) : tous passent par `loadBlob`. Un transfert qui ne reçoit
// plus rien pendant STALL_MS échoue ; une connexion lente mais vivante va au bout, quel que soit le temps. Une
// requête encore sans réponse attend peut-être son tour (le navigateur en limite le nombre) : elle n'échoue pas tant
// que d'autres transferts reçoivent.

export const ASSETS = new URL('../assets/', import.meta.url);   // chemins relatifs : la page reste publiable telle quelle
const STALL_MS = 30000;
const BLIND = 10;                 // délai total, en STALL_MS, quand la réponse ne se lit pas par morceaux
let lastByte = -Infinity;         // heure du dernier morceau reçu, tous transferts confondus
const ahead = new Map();          // chemin → promesse : fichiers demandés d'avance, gardés compressés

/** Contenu de `path` (relatif à assets/). Rejette « introuvable » (code HTTP) ou « pas de réponse ». */
export function loadBlob(path, opts) {
  return ahead.get(path) ?? transfer(path, opts);
}

export async function loadJSON(path, opts) {
  const text = await (await loadBlob(path, opts)).text();
  try {
    return JSON.parse(text);
  } catch {
    throw unreadable(path);
  }
}

/** Contenu reçu mais illisible (décodage, JSON) : oublié s'il venait d'avance ; renvoie l'erreur à lever. */
export function unreadable(path) {
  ahead.delete(path);
  return new Error(`${path} illisible`);
}

/** Demande `path` d'avance : le prochain `loadBlob` le reprend. Un échec est oublié (il sera redemandé). */
export function prefetch(path, opts) {
  if (!ahead.has(path)) ahead.set(path, transfer(path, opts));
  return ahead.get(path).then(() => {}, () => { ahead.delete(path); });
}

async function transfer(path, { stallMs = STALL_MS, fetch = globalThis.fetch } = {}) {
  const abort = new AbortController();
  let timer, answered = false;
  const alive = (ms = stallMs) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const left = lastByte + stallMs - performance.now();
      if (!answered && left > 0) alive(left);
      else abort.abort();
    }, ms);
  };
  alive();
  try {
    const res = await fetch(new URL(path, ASSETS), { signal: abort.signal });
    answered = true;
    if (!res.ok) throw new Error(`${path} introuvable (${res.status})`);
    if (!res.body) {                      // navigateur sans lecture au fil de l'eau : progrès inconnu, délai large
      alive(BLIND * stallMs);
      return await res.blob();
    }
    const reader = res.body.getReader(), parts = [];
    for (;;) {                            // morceaux gardés tels quels : le Blob est leur seule copie
      alive();
      const { done, value } = await reader.read();
      lastByte = performance.now();
      if (done) return new Blob(parts, { type: res.headers.get('content-type') ?? '' });
      parts.push(value);
    }
  } catch (err) {
    throw abort.signal.aborted ? new Error(`${path} : pas de réponse`) : err;
  } finally {
    clearTimeout(timer);
  }
}
