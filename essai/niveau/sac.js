// Le sac (DOM) : icône en bas à droite, et panneau dans le bas de l'écran, à portée du pouce. Quatre rangées
// (casque, plastron, arme, bouclier) ; toucher une pièce la porte ou l'enlève. Les règles sont dans butin.js.
import { bagRows, equip } from './butin.js';
import { icon } from '../icones.js';
import { pressOnce } from '../combat/interface.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const PIPS = { commun: 1, rare: 2, epique: 3 };
const RARITY_NAME = { commun: 'commun', rare: 'rare', epique: 'épique' };
const NONE = { casque: 'Aucun casque', plastron: 'Torse nu : +1 souffle', epee: '', bouclier: 'Aucun bouclier' };

function cell(p) {
  const pips = `<i class="s-rarete" role="img" aria-label="${RARITY_NAME[p.rarity]}">${'◆'.repeat(PIPS[p.rarity])}</i>`;
  const diff = p.worn ? '<b>Porté</b>' : p.changes.map(c => `<span class="${c.better ? 'plus' : 'moins'}">${esc(c.text)}</span>`).join('');
  return `<button type="button" class="s-piece${p.hands === 2 ? ' deux' : ''}" data-piece="${p.piece}" aria-pressed="${p.worn}" style="--rarete:${p.color}">
    ${icon(p.piece)}${p.level > 1 ? `<i class="s-niveau" aria-label="Niveau ${p.level}">Niv. ${p.level}</i>` : ''}<span class="s-ecart">${pips}${diff}</span><span class="s-nom">${esc(p.name)}</span><span class="s-bonus">${esc(p.bonus)}</span>${p.note && `<span class="s-mains">${esc(p.note)}</span>`}</button>`;
}

export class Bag {
  /**
   * `button`, `panel` : éléments de la page ; `game` : la partie. `setOpen(oui)` → état obtenu (l'ouverture peut être
   * refusée) ; `wear(tenue, pièce)` : la nouvelle tenue est choisie, en touchant `pièce`.
   */
  constructor({ button, panel, game, setOpen, wear }) {
    Object.assign(this, { button, panel, game, setOpen, wear });
    this.open = false;
    button.innerHTML = icon('sac');
    // Au premier contact : un `click` n'arrive pas quand le pouce tient le joystick.
    const press = pressOnce(() => this.toggle());
    button.addEventListener('pointerdown', press.down);
    button.addEventListener('click', press.click);
    panel.addEventListener('click', e => {
      const piece = e.target.closest('[data-piece]')?.dataset.piece;
      if (!piece || !this.open) return;
      const worn = equip(this.game.worn, piece, this.game.oneHanded);
      if (worn !== this.game.worn) this.wear(worn, piece);
      this.render();
    });
    this.show();
  }

  /** Une pièce est arrivée dans le sac : point sur l'icône, jusqu'à la prochaine ouverture. */
  mark() {
    if (!this.open) this.button.classList.add('neuf');
    this.render();
  }

  toggle(open = !this.open) {
    if (open === this.open) return;
    this.open = this.setOpen(open);
    this.show();
  }

  /** Toucher `target` quand le sac est ouvert : dehors, il se ferme. Vrai si ce toucher est pour le sac (rien d'autre n'en fait). */
  takes(target) {
    if (this.button.contains(target)) return true;
    if (!this.open) return false;
    if (!this.panel.contains(target)) this.toggle(false);
    return true;
  }

  show() {
    if (this.open) this.button.classList.remove('neuf');
    this.button.setAttribute('aria-expanded', String(this.open));
    this.panel.hidden = !this.open;
    this.render();
  }

  render() {
    if (!this.open) return;
    this.panel.innerHTML = bagRows(this.game).map(({ slot, label, pieces }) => (
      `<div class="s-rangee ${slot} n${pieces.length}" role="group" aria-label="${label}">${pieces.map(cell).join('') || `<p>${NONE[slot]}</p>`}</div>`)).join('');
  }
}
