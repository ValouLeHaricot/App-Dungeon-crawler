// Écrans de fin de combat (DOM, dans la zone sûre, au-dessus de la couche de combat) :
// victoire (expérience, or, « Prière des morts »), « Niveau ! » avec 3 compétences au choix (cartes
// empilées dans le bas de l'écran, sous le pouce), mort, partie gagnée. D'après La Crypte
// (src/ui/ui.js : skillPick, death, victory).
import { SKILLS } from '../regles/data.js';
import { xpToNext } from '../regles/niveaux.js';
import { skillText } from './styles.js';
import { lootName, rarityColor } from '../niveau/butin.js';
import { icon } from '../icones.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ARM = 350;            // ms avant qu'un bouton accepte un toucher (doigt encore posé du combat)
const VICTORY_MS = 2200;    // l'écran de victoire se ferme seul (ou au toucher)
const FOUND_MS = 4000;      // … plus tard quand il montre une pièce trouvée

export class LevelScreens {
  /** @param {HTMLElement} root  élément vide (#niveau), caché. */
  constructor(root) {
    this.root = root;
    this.root.hidden = true;
    this.screen = null;     // nom de l'écran affiché (vérification)
  }

  /** Affiche `html` ; chaque bouton [data-v] résout la promesse avec sa valeur. */
  show(name, html, { autoMs = 0 } = {}) {
    this.root.innerHTML = html;
    this.root.className = `n-${name}`;
    this.root.hidden = false;
    this.screen = name;
    return new Promise(resolve => {
      const t0 = performance.now();
      let timer = 0;
      const done = v => {
        clearTimeout(timer);
        this.root.hidden = true;
        this.root.innerHTML = '';
        this.screen = null;
        resolve(v);
      };
      for (const b of this.root.querySelectorAll('button[data-v]')) {
        b.addEventListener('click', () => { if (performance.now() - t0 >= ARM) done(b.dataset.v); });
      }
      if (autoMs) timer = setTimeout(() => done(null), autoMs);
    });
  }

  /** Victoire : expérience, or, soin de « Prière des morts », progression du niveau, pièce trouvée (`loot`, butin.js). */
  victory({ xp, gold, totalGold, regen, level, xpNow, loot = null }) {
    const next = xpToNext(level);
    const lines = [
      `<li><b>+${xp}</b> exp</li>`,
      `<li><b>+${gold}</b> or <small>(${totalGold} en tout)</small></li>`,
      regen ? `<li><b>+${regen}</b> PV <small>Prière des morts</small></li>` : '',
    ].join('');
    const piece = loot?.piece;
    const found = piece ? `<p class="n-trouve">${icon(piece)}<span>Trouvé : <b style="color:${rarityColor(piece)}">${esc(lootName(loot))}</b>
        <small>${loot.worn ? 'Sur le chevalier' : 'Dans le sac'}</small></span></p>` : '';
    return this.show('victoire', `
      <div class="n-haut"><h2>Victoire</h2><ul class="n-gains">${lines}</ul>
        <p class="n-niv">Niveau ${level} <span class="n-xp"><i style="width:${Math.round((100 * xpNow) / next)}%"></i></span> ${xpNow} / ${next}</p>${found}</div>
      <div class="n-bas"><button type="button" class="n-go" data-v="ok">Continuer</button></div>`, { autoMs: piece ? FOUND_MS : VICTORY_MS });
  }

  /** « Niveau ! » : 3 compétences au choix, décrites pour la tenue `worn` ; résout l'id choisi. */
  chooseSkill({ level, offer, skills, worn }) {
    const cards = offer.map(id => {
      const s = SKILLS[id];
      const rank = (skills[id] ?? 0) + 1;
      const tag = rank > 1 ? `rang ${rank}` : s.active ? 'nouvelle attaque' : 'nouvelle';
      return `<button type="button" class="n-carte" data-v="${id}"><span class="n-ic" aria-hidden="true">${s.icon}</span>
        <span class="n-txt"><b>${esc(s.name)}</b> <small>${tag}</small><span>${esc(skillText(id, rank, worn))}</span></span></button>`;
    }).join('');
    return this.show('niveau', `
      <div class="n-haut"><h2 class="n-titre">Niveau !</h2><p class="n-sous">Niveau ${level} · choisis une compétence.<br>Elle dure jusqu’à ta mort.</p></div>
      <div class="n-bas n-cartes" role="group" aria-label="Compétences">${cards}</div>`);
  }

  /** Mort : retour au premier étage (niveaux et compétences perdus, or et équipement gardés). */
  death({ level, floor, floors }) {
    return this.show('mort', `
      <div class="n-haut"><h2 class="n-mort">Tu es mort</h2>
        <p class="n-sous">Niveau ${level} · étage ${floor} sur ${floors}.<br>Niveaux et compétences sont perdus ; l’or et l’équipement restent.</p></div>
      <div class="n-bas"><button type="button" class="n-go" data-v="ok">Retour au camp</button></div>`);
  }

  /** Le roi est vaincu : la partie est finie. */
  complete({ level, gold }) {
    return this.show('fin', `
      <div class="n-haut"><h2>Le Roi sans tombe est tombé</h2>
        <p class="n-sous">Donjon vaincu au niveau ${level} · ${gold} or.<br>L’or et l’équipement restent. Les morts se relèvent…</p></div>
      <div class="n-bas"><button type="button" class="n-go" data-v="ok">Retour au camp</button></div>`);
  }
}
