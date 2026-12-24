// Pour les tests : joueurs simulés, avec le vrai moteur de combat, pour comparer les styles d'armes.
import { Combat } from './moteur.js';
import { STYLES, styleOf, statsFor } from './styles.js';
import { blindScene, strikesOf } from './rejeu.js';
import { winBattle, offerFor, chooseSkill } from './descente.js';
import { generateFloor } from '../niveau/etage.js';
import { GESTURES } from '../regles/data.js';
import { makeRng, clamp } from '../regles/util.js';

/** Écart type de l'instant du geste (s) et part de gestes faux. Moyen : un coup reçu sur deux est paré ou esquivé parfaitement. */
export const PLAYERS = {
  debutant: { spread: 0.14, wrong: 0.12 },
  moyen: { spread: 0.1, wrong: 0.06 },
  bon: { spread: 0.05, wrong: 0.02 },
};

/** Tenues comparées : même casque, même armure ; au bouclier, la hache de bûcheron, rare comme la double hache. */
const ARMOR = ['casque_2', 'plastron_templier'];
export const OUTFITS = {
  bouclier: ['hache_bucheron', 'bouclier_1', ...ARMOR],
  epee2: ['epee_longue', ...ARMOR],
  hache2: ['hache_double', ...ARMOR],
};

const COUPS = Object.fromEntries(Object.entries(STYLES).map(([id, s]) => [id, strikesOf(s.combat)]));
const DT = 0.05;

/** Joue un combat ; `level` : niveau de toutes les pièces. Renvoie le résultat du moteur, plus sa durée en s et en tours. */
export function fight({ worn, level = 1, foes, floorIndex = 0, cycle = 0, skills = {}, hp = Infinity, player, seed }) {
  const luck = makeRng(seed * 31 + 7), stats = statsFor(worn, Object.fromEntries(worn.map(p => [p, level])), skills);
  const bell = () => Math.sqrt(-2 * Math.log(1 - luck.next())) * Math.cos(2 * Math.PI * luck.next());
  const style = styleOf(worn);
  let clock = 0, over = null, aim = null, cue = null;
  const c = new Combat({
    scene: blindScene(foes, STYLES[style].combat), foes, floorIndex, cycle, coups: COUPS[style], rng: makeRng(seed),
    hero: { stats, hp: Math.min(hp, stats.maxHp), skills, worn }, now: () => clock, onEnd: r => { over = r; },
  });
  c.start();
  let last = '';
  while (!over) {
    clock += DT;
    c.update(DT);
    if (c.mode === 'choose') {
      // Une compétence dès que le souffle le permet, la Lame de sang quand elle soigne, le coup de bouclier jamais deux fois de suite ; à bout, la Garde.
      const { hp: left, max, breath } = c.s, skill = c.acts.filter(a => a.skill && a.cost <= breath && (a.id !== 'sang' || left < max * 0.7) && (a.id !== 'bouclier' || last !== 'bouclier')).sort((a, b) => b.cost - a.cost)[0];
      last = left < max * 0.3 && last !== 'guard' ? 'guard' : skill?.id ?? (breath >= 2 ? 'heavy' : 'light');
      c.act(last);
    }
    if (c.cue !== cue) {
      cue = c.cue;
      aim = cue && { at: cue.T + bell() * player.spread, g: luck.chance(player.wrong) ? luck.pick(GESTURES.filter(g => g !== cue.g)) : cue.g };
    }
    // Le geste tombe entre deux images : son instant exact est donné au moteur.
    if (cue && !cue.res && cue.t >= aim.at) c.gesture(aim.g, clock - clamp((cue.t - aim.at) / c.timeScale, 0, DT));
  }
  return { ...over, time: clock, turns: c.s.turn };
}

/** Une descente entière : chaque monstre des trois étages, dans l'ordre, gardiens compris. Renvoie l'étage de la mort, ou 3. */
export function descend({ worn, level, cycle, player, seed }) {
  const rng = makeRng(seed), levels = Object.fromEntries(worn.map(p => [p, level]));
  const maxHp = skills => statsFor(worn, levels, skills).maxHp;
  let run = { level: 1, xp: 0, hp: maxHp({}), skills: {} };
  for (let floorIndex = 0; floorIndex < 3; floorIndex++) {
    const { monsters, guard } = generateFloor(seed, floorIndex);
    for (const { encounter } of [...monsters, guard]) {
      const r = fight({ worn, level, foes: encounter.foes, floorIndex, cycle, skills: run.skills, hp: run.hp, player, seed: rng.int(1, 1e9) });
      if (!r.won) return floorIndex;
      const won = winBattle(run, r, maxHp(run.skills));
      run = won.run;
      for (let i = 0; i < won.levelsGained; i++) {
        const offer = offerFor(run, rng, worn);
        if (offer.length) run = chooseSkill(run, offer[0]);
      }
    }
  }
  return 3;
}

/** Part (%) des `n` parties gagnées ; `play(graine)` → vrai si gagnée. */
export function winRate(n, play) {
  let won = 0;
  for (let seed = 1; seed <= n; seed++) won += !!play(seed);
  return (100 * won) / n;
}
