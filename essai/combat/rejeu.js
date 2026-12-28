// Pour les tests : joue des combats entiers sans rendu, et en garde la trace.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { heroStats } from '../regles/regles.js';
import { strikesFrom } from './styles.js';
import { profileFor } from '../regles/equipement.js';
import { makeRng } from '../regles/util.js';

const sheet = path => JSON.parse(readFileSync(new URL(`../../assets/${path}corps.json`, import.meta.url), 'utf8'));
const clipsOf = path => new Set(Object.keys(sheet(path).anims));
const FOE_CLIPS = Object.fromEntries(['ghoul', 'skeleton', 'jailer', 'king'].map(id => [id, clipsOf(`monstres/${id}/`)]));

/** Table des coups livrée avec les planches de combat du dossier `folder`. */
export const strikesOf = folder => strikesFrom(sheet(folder));

/** Scène sans rendu : `note(méthode, arguments)` reçoit chaque appel ; `has` répond d'après les planches livrées. */
export function blindScene(foes, heroFolder, note = () => {}) {
  const hero = clipsOf(heroFolder);
  const scene = { has: (actor, clip) => (actor === 'hero' ? hero : FOE_CLIPS[foes[actor].id]).has(clip) };
  for (const m of ['play', 'moveTo', 'hop', 'shot', 'slow', 'shake', 'flash', 'fx', 'ui', 'sfx']) scene[m] = (...args) => note(m, args);
  return scene;
}

/** Combat au bouclier tiré de `seed` : adversaires, étage, cycle, arme, compétences et justesse des gestes. */
function shieldFight(seed) {
  const r = makeRng(seed * 7919), foes = r.pick([['ghoul'], ['skeleton'], ['ghoul', 'skeleton'], ['ghoul', 'skeleton', 'ghoul'], ['jailer'], ['king']]);
  const skills = Object.fromEntries(['poison', 'double', 'riposte', 'vampire', 'fureur', 'bourreau', 'fantome', 'tourbillon', 'sang', 'bouclier'].filter(() => r.chance(0.3)).map(k => [k, r.int(1, 2)]));
  return {
    foes: foes.map(id => ({ id })), skills, floorIndex: r.int(0, 2), cycle: r.int(0, 1),
    worn: [r.pick(['epee_1', 'hache_bucheron']), 'bouclier_1', ...(r.chance(0.5) ? ['plastron_1'] : [])],
    auto: { offset: r.pick([0, 0.05, 0.1, 0.14]), wrong: r.chance(0.1), pick: acts => r.pick(acts.filter(a => !a.cost)).id },
  };
}

/**
 * Empreinte de tout ce que `Combat` demande à la scène, image par image, dans les combats au bouclier des graines `seeds`.
 * `rules` : seulement ce qui se joue (gestes attendus et jugés, dégâts, vie, rythme, sons, effets), sans les poses, les
 * déplacements ni le texte des boutons.
 */
export function shieldTrace(Combat, seeds, { rules = false } = {}) {
  const hash = createHash('sha256');
  for (const seed of seeds) {
    const { foes, skills, worn, ...rest } = shieldFight(seed), stats = heroStats(profileFor(worn), skills);
    let clock = 1000, over = null;
    let frame = 0;
    const keep = (k, v) => (typeof v === 'function' ? 'f' : rules && k === 'sub' ? undefined : v);
    const note = (m, args) => {
      if (!rules) hash.update(JSON.stringify([m, args], keep));
      else if (m !== 'play' && m !== 'moveTo') hash.update(JSON.stringify([frame, m, args], keep));
    };
    const c = new Combat({
      ...rest, foes, scene: blindScene(foes, 'hero-combat/', note), coups: strikesOf('hero-combat/'),
      hero: { stats, hp: stats.maxHp, skills, worn }, rng: makeRng(seed), now: () => clock, onEnd: r => { over = r; },
    });
    // Un essai de toutes les actions payantes que le souffle permet, un tour sur trois.
    const free = c.auto.pick;
    c.auto = { ...c.auto, pick: (acts, s) => (s.turn % 3 === 0 ? acts.filter(a => a.cost && a.cost <= s.breath).at(-1)?.id : null) ?? free(acts) };
    c.start();
    for (let i = 0; i < 60 * 60 * 20 && !over; i++) { frame = i; clock += 1 / 60; c.update(1 / 60); }
    hash.update(JSON.stringify(over));
  }
  return hash.digest('hex');
}
