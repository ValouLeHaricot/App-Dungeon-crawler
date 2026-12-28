// Interface de combat (DOM, dans la zone sûre) : barre de la créature visée en haut ; dans le tiers bas,
// sous le pouce, la suite de gestes en icônes, la vie et le souffle du chevalier, les boutons d'action
// avec leur coût en souffle ; messages (« Parfait », « Trop tôt »…) au milieu de l'écran.
// D'après l'interface de combat de La Crypte (src/ui/ui.js : combatBars, actions, seq, msg, toast).

const ARROW = { left: 180, right: 0, up: -90, down: 90 };
/** Icône d'un geste : point pour un toucher, flèche pour un glisser (La Crypte, gestureIcon). */
export const gestureIcon = g =>
  g === 'tap'
    ? '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="8"/></svg>'
    : `<svg viewBox="0 0 40 40" aria-hidden="true" style="transform:rotate(${ARROW[g]}deg)"><path d="M5 15h17V6l14 14-14 14v-9H5z"/></svg>`;
const GESTURE_NAME = { tap: 'toucher', left: 'glisser à gauche', right: 'glisser à droite', up: 'glisser vers le haut', down: 'glisser vers le bas' };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * Un bouton déclenché au premier contact (`down`, pointerdown) ; le `click` qui suit ce même contact
 * est ignoré, quelle que soit la durée de l'appui. Un `click` sans contact (clavier, lecteur d'écran)
 * déclenche.
 */
export function pressOnce(fire) {
  let pressed = false;
  return {
    down() { pressed = true; fire(); },
    click() { if (pressed) pressed = false; else fire(); },
  };
}

export class CombatUI {
  /**
   * @param {HTMLElement} root  couche de combat (#combat), vide.
   * @param {{ onAct: (id: string) => void }} opts
   */
  constructor(root, { onAct }) {
    this.root = root;
    this.onAct = onAct;
    root.innerHTML = `
      <div class="c-haut" hidden>
        <div class="c-nom"></div>
        <div class="c-barre c-ennemi"><i></i></div>
        <div class="c-etat"></div>
      </div>
      <p class="c-toast" hidden></p>
      <p class="c-msg" role="status" hidden></p>
      <div class="c-bas">
        <div class="c-seq" hidden></div>
        <div class="c-heros" hidden>
          <span class="c-pv"></span>
          <div class="c-barre c-vie"><i></i></div>
          <span class="c-souffle" aria-label="Souffle"></span>
        </div>
        <div class="c-actions" role="group" aria-label="Actions" hidden></div>
      </div>`;
    this.$ = sel => root.querySelector(sel);
    this.msgT = 0;
    this.toastT = 0;
    this.seqI = 0;
    this.breath = 0;
  }

  /** Événement `ui` du moteur (voir l'interface `Scene` dans moteur.js). */
  handle(event, data) {
    const fn = this[`on_${event}`];
    if (fn) fn.call(this, data);
  }

  on_hud(on) {
    this.$('.c-haut').hidden = !on;
    this.$('.c-heros').hidden = !on;
    if (!on) {
      this.$('.c-actions').hidden = true;
      this.$('.c-seq').hidden = true;
    }
  }

  on_bars({ s, name }) {
    this.$('.c-nom').textContent = name;
    this.$('.c-ennemi > i').style.width = `${(100 * s.ehp) / s.emax}%`;
    this.$('.c-vie > i').style.width = `${(100 * s.hp) / s.max}%`;
    this.$('.c-pv').textContent = `${Math.ceil(s.hp)} / ${s.max}`;
    this.$('.c-souffle').innerHTML = [0, 1, 2, 3].map(i => `<i class="${i < s.breath ? 'on' : ''}"></i>`).join('');
    const fx = [];
    if (s.poison) fx.push(`poison ${s.poison}`);
    if (s.burn) fx.push(`brûlure ${s.burn}`);
    if (s.stun) fx.push('étourdi');
    if (s.phase2) fx.push('fureur');
    this.$('.c-etat').textContent = fx.join(' · ');
    this.root.classList.toggle('bas-vie', s.hp > 0 && s.hp <= s.max * 0.25);
    this.breath = s.breath;
    for (const b of this.root.querySelectorAll('.c-actions button')) b.disabled = (+b.dataset.cost || 0) > s.breath;
  }

  on_actions(data) {
    const a = this.$('.c-actions');
    if (!data) {
      a.hidden = true;
      return;
    }
    a.innerHTML = '';
    a.classList.toggle('many', data.list.length > 3);
    data.list.forEach((x, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = (i === 0 ? 'main ' : '') + (x.skill ? 'skill' : '');
      b.dataset.act = x.id;
      b.dataset.cost = x.cost ?? 0;
      const cost = x.cost ? `<span class="cout" aria-label="${x.cost} souffle${x.cost > 1 ? 's' : ''}">${'<i></i>'.repeat(x.cost)}</span>` : '';
      // « Lame de », « Coup de » : jamais un « de » seul sur sa ligne.
      b.innerHTML = `${esc(x.name.replace(' de ', '\u00a0de '))}${cost}<small>${esc(x.sub)}</small>`;
      b.disabled = (x.cost ?? 0) > data.breath;
      // Au premier contact (pointerdown) : un `click` peut ne pas venir quand un autre doigt est posé.
      const press = pressOnce(() => this.onAct(x.id));
      b.addEventListener('pointerdown', () => { if (!b.disabled) press.down(); });
      b.addEventListener('click', press.click);
      a.append(b);
    });
    a.hidden = false;
  }

  on_seq(data) {
    const s = this.$('.c-seq');
    if (!data) {
      s.hidden = true;
      return;
    }
    this.seqI = 0;
    s.innerHTML = data.list.map((g, i) => `<span class="${i ? '' : 'cur'}" title="${GESTURE_NAME[g]}">${gestureIcon(g)}</span>`).join('');
    s.classList.toggle('foe', !!data.foe);
    s.setAttribute('aria-label', `Gestes : ${data.list.map(g => GESTURE_NAME[g]).join(', ')}`);
    s.hidden = false;
  }

  on_seqMark(res) {
    const c = this.$('.c-seq').children;
    if (c[this.seqI]) c[this.seqI].className = res;
    this.seqI++;
    if (c[this.seqI]) c[this.seqI].className = 'cur';
  }

  on_msg({ text, kind = '', dur = 1 }) {
    const m = this.$('.c-msg');
    m.textContent = text;
    m.className = `c-msg ${kind}`;
    m.hidden = false;
    m.style.animation = 'none';
    void m.offsetWidth;
    m.style.animation = '';
    this.msgT = dur;
  }

  on_toast({ text, dur = 1.8 }) {
    const t = this.$('.c-toast');
    t.textContent = text;
    t.hidden = false;
    this.toastT = dur;
  }

  /** Temps réel (les messages ne ralentissent pas avec le ralenti). */
  update(dt) {
    if (this.msgT > 0 && (this.msgT -= dt) <= 0) this.$('.c-msg').hidden = true;
    if (this.toastT > 0 && (this.toastT -= dt) <= 0) this.$('.c-toast').hidden = true;
  }

  /** Texte affiché (vérification). */
  get message() { const m = this.$('.c-msg'); return m.hidden ? '' : m.textContent; }

  clear() {
    this.root.innerHTML = '';
    this.root.classList.remove('bas-vie');
  }
}
