// Transferts de la page (planches, JSON, décor) : tous passent par `loadBlob`. Un transfert qui ne reçoit
// plus rien pendant STALL_MS échoue ; une connexion lente mais vivante va au bout, quel que soit le temps. Une
// requête encore sans réponse attend peut-être son tour (le navigateur en limite le nombre) : elle n'échoue pas tant
// que d'autres transferts reçoivent. Le temps passé page cachée ne compte pas : le système y gèle le réseau.

export const ASSETS = new URL('../assets/', import.meta.url);   // chemins relatifs : la page reste publiable telle quelle
const STALL_MS = 30000;
const BLIND = 10;                 // délai total, en STALL_MS, quand la réponse ne se lit pas par morceaux
const RETRIES = 2;                // nouveaux essais d'un fichier nécessaire au lancement…
const RETRY_PAUSE = 700;          // … après cette pause (ms), doublée à chaque fois
const UNKNOWN = 20000;            // octets comptés pour un fichier dont la taille n'est pas encore connue
let received = 0;                 // morceaux reçus, tous transferts confondus
let running = 0;                  // transferts en cours
const calmed = [];                  // attentes de `calm`
const ahead = new Map();          // chemin → { transfert, once } : fichiers demandés d'avance, gardés compressés
let launch = { files: new Map(), top: 0, notify: null };       // suivi du lancement, puis null

const hidden = () => !!globalThis.document?.hidden;

/** Contenu de `path` (relatif à assets/). Rejette « introuvable » (code HTTP), « connexion coupée » ou « pas de réponse ». */
export function loadBlob(path, opts) {
  const early = ahead.get(path);
  if (!early) return transfer(path, opts);
  if (early.once) ahead.delete(path);
  return early.blob;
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

/**
 * Demande `path` d'avance : le prochain `loadBlob` le reprend. Un échec est oublié (il sera redemandé). `once` : gardé
 * jusqu'à ce premier usage seulement ; sinon pour toute la visite. `priority` : celle de `fetch`.
 */
export function prefetch(path, { once = false, ...opts } = {}) {
  if (!ahead.has(path)) ahead.set(path, { blob: transfer(path, opts), once });
  const early = ahead.get(path);
  return early.blob.then(() => {}, () => { if (ahead.get(path) === early) ahead.delete(path); });
}

/** Oublie les fichiers du dossier `folder` demandés d'avance, sauf `keep` : leur contenu gardé est rendu à la mémoire. */
export function forget(folder, keep = []) {
  for (const path of [...ahead.keys()]) if (path.startsWith(folder) && !keep.includes(path.slice(folder.length))) ahead.delete(path);
}

/** Refait `load()` s'il échoue : RETRIES fois au plus, après une pause, jamais page cachée. */
export async function again(load, { pause = RETRY_PAUSE } = {}) {
  for (let left = RETRIES; ; left--, pause *= 2) {
    try {
      return await load();
    } catch (err) {
      if (!left) throw err;
      console.warn(`${err.message} : nouvel essai`);
      await new Promise(resolve => setTimeout(resolve, pause));
      await shown();
    }
  }
}

function shown() {
  if (!hidden()) return Promise.resolve();
  return new Promise(resolve => {
    const on = () => {
      if (hidden()) return;
      document.removeEventListener('visibilitychange', on);
      resolve();
    };
    document.addEventListener('visibilitychange', on);
  });
}

/** Résout quand plus aucun transfert n'est en cours, ou après `ms` : de quoi laisser passer ce qui presse. */
export function calm(ms = 1000) {
  if (!running) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    calmed.push(() => { clearTimeout(timer); resolve(); });
  });
}

/** Suit le lancement : `notify(part)`, de 0 à 1, à chaque morceau reçu. Renvoie la fonction qui arrête le suivi. */
export function launchProgress(notify) {
  launch.notify = notify;
  return () => { launch = null; };
}

function track(path, got, size) {
  if (!launch) return;
  if (got === null) launch.files.delete(path);
  else launch.files.set(path, { got, size: Math.max(got, size) });
  let sum = 0, all = 0;
  for (const f of launch.files.values()) { sum += f.got; all += f.size; }
  launch.top = Math.max(launch.top, all ? sum / all : 0);
  launch.notify?.(launch.top);
}

async function transfer(path, { stallMs = STALL_MS, fetch = globalThis.fetch, priority = 'auto' } = {}) {
  const abort = new AbortController(), tick = Math.min(1000, stallMs / 10);
  let quiet = 0, limit = stallMs, answered = false, seen = received;
  // Le silence se compte en battements, pas à l'heure : au retour d'une page gelée, le délai n'est pas déjà dépassé.
  const guard = setInterval(() => {
    if (hidden()) return;
    if (!answered && received !== seen) { seen = received; quiet = 0; return; }
    quiet += tick;
    if (quiet >= limit) abort.abort();
  }, tick);
  running++;
  track(path, 0, UNKNOWN);
  try {
    const res = await fetch(new URL(path, ASSETS), { signal: abort.signal, priority });
    answered = true;
    quiet = 0;
    if (!res.ok) throw new Error(`${path} introuvable (${res.status})`);
    if (!res.body) {                      // navigateur sans lecture au fil de l'eau : progrès inconnu, délai large
      limit = BLIND * stallMs;
      const blob = await res.blob();
      track(path, blob.size, blob.size);
      return blob;
    }
    const size = Number(res.headers.get('content-length')) || UNKNOWN;
    const reader = res.body.getReader(), parts = [];
    for (let got = 0; ;) {                // morceaux gardés tels quels : le Blob est leur seule copie
      const { done, value } = await reader.read();
      received++;
      quiet = 0;
      if (done) {
        track(path, got, got);
        return new Blob(parts, { type: res.headers.get('content-type') ?? '' });
      }
      parts.push(value);
      track(path, got += value.length, size);
    }
  } catch (err) {
    track(path, null);
    if (abort.signal.aborted) throw new Error(`${path} : pas de réponse`);
    throw err instanceof TypeError ? new Error(`${path} : connexion coupée`, { cause: err }) : err;
  } finally {
    clearInterval(guard);
    if (!--running) for (const done of calmed.splice(0)) done();
  }
}
