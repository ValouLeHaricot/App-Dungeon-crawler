// Haut d'écran de l'exploration : vie, niveau et expérience, or, étage.
import { maxHpOf, FLOOR_COUNT } from './partie.js';
import { xpToNext } from '../regles/niveaux.js';
import { icon } from '../icones.js';

const LOW = 0.25;                 // vie basse, comme en combat

/** Ce que le haut d'écran affiche de `game`. La vie est celle qu'aurait le chevalier au prochain combat. */
export function hudView(game) {
  const { run, gold, floorIndex } = game, max = maxHpOf(game), hp = Math.min(run.hp, max);
  return { hp, max, low: hp <= max * LOW, level: run.level, xp: run.xp / xpToNext(run.level), gold, floor: floorIndex + 1 };
}

export class Hud {
  constructor(root) {
    this.root = root;
    root.innerHTML = `
      <div><div class="h-vie" role="img"><i></i><span></span></div>
        <div class="h-niveau"><span></span><div class="h-xp"><i></i></div></div></div>
      <div class="h-droite"><div class="h-or"><span></span>${icon('or')}</div><div class="h-etage"></div></div>`;
    this.last = '';
  }

  update(game) {
    const v = hudView(game), key = JSON.stringify(v);
    if (key === this.last) return;
    this.last = key;
    const $ = sel => this.root.querySelector(sel);
    this.root.classList.toggle('bas-vie', v.low);
    $('.h-vie').setAttribute('aria-label', `Vie : ${v.hp} sur ${v.max}`);
    $('.h-vie > i').style.width = `${(100 * v.hp) / v.max}%`;
    $('.h-vie > span').textContent = `${v.hp} / ${v.max}`;
    $('.h-niveau > span').textContent = `Niveau ${v.level}`;
    $('.h-xp > i').style.width = `${100 * v.xp}%`;
    $('.h-or > span').textContent = v.gold;
    $('.h-etage').textContent = `Étage ${v.floor} / ${FLOOR_COUNT}`;
  }
}
