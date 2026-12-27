// La tenue de la partie sur le chevalier : chargement, échecs, planches de combat demandées d'avance.
import { NAMES, dress } from './butin.js';
import { STYLES, styleOf } from '../combat/styles.js';
import { prefetch, forget } from '../chargement.js';
import { slotOf } from '../memoire.js';

const RETRY_MS = 4000;            // arme pas chargée : nouvel essai

const armed = worn => worn.some(p => slotOf(p) === 'epee');
const filesOf = worn => ['index.json', ...['corps', ...worn].flatMap(n => [`${n}.json`, `${n}.png`])];

/** Demande d'avance les planches de combat de `worn`, compressées (rien sur le GPU) ; toutes les autres sont oubliées. */
export function prefetchCombat(worn) {
  const { combat } = STYLES[styleOf(worn)], files = filesOf(worn);
  for (const style of Object.values(STYLES)) forget(style.combat, style.combat === combat ? files : []);
  for (const file of files) void prefetch(`${combat}${file}`, { priority: 'low' });
}

/**
 * Renvoie `apply(touchée)` : met `game.worn` sur `hero` (HeroLayers), résout à vrai une fois toute la tenue affichée ;
 * `touchée` : la pièce que le joueur vient de toucher, nommée si la tenue ne vient pas. Une pièce qui ne se charge pas :
 * celle d'avant est gardée, dans la partie aussi. Un autre style d'arme change toutes les planches d'un coup ; s'il en
 * manque une, toute la tenue d'avant est gardée. Sans arme d'avant, on réessaie : il en faut toujours une.
 * `setOf(style)` → jeu de planches ; `fight()` → combat ouvert (la tenue de la partie n'y change pas), ou null ;
 * `ready()` : la page est lancée ; `done()` : tenue affichée ; `hint(texte)` ; `mark()` : une pièce attend au sac.
 */
export function makeDresser({ game, hero, setOf, fight, ready, done, hint, mark, retryMs = RETRY_MS }) {
  let request = 0;
  return async function apply(touched = null) {
    const mine = ++request;
    try {
      const set = await setOf(styleOf(game.worn)).catch(err => { throw Object.assign(err, { set: true }); });
      if (mine !== request || !await hero.setWorn(game.worn, set)) return false;
      done();
      if (ready()) prefetchCombat(game.worn);
      return true;
    } catch (err) {
      console.error(err);
      await fight();
      if (mine !== request || !(err.piece || err.set)) return false;
      const weapon = game.worn.find(p => slotOf(p) === 'epee'), lost = err.set ? touched ?? weapon : err.piece;
      const gone = p => err.set || slotOf(p) === slotOf(lost);
      const before = [...game.worn.filter(p => !gone(p)), ...hero.worn.filter(gone)];
      if (!armed(before)) {
        hint(`${NAMES[lost]} : chargement impossible, nouvel essai…`);
        setTimeout(() => { if (mine === request) void apply(touched); }, retryMs);
        return false;
      }
      dress(game, before);
      hint(`${NAMES[lost]} : chargement impossible, tenue d’avant gardée`);
      mark();                     // elle attend au sac : point sur l'icône s'il est fermé
      return apply();
    }
  };
}
