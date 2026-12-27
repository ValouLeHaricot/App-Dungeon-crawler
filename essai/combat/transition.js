// Transition façon Pokémon entre la salle et l'écran de combat (spec 6.5) : flash blanc 0,15 s (plein la
// première moitié, puis il retombe par paliers), puis
// volet en damier de pixels 0,6 s qui couvre l'écran ; à la sortie, le volet couvre l'écran de combat
// puis se retire sur la salle (inverse). Dessinée en pixels de jeu dans un canvas 2D posé sur l'image
// de jeu, agrandi au facteur entier sans lissage ; elle capte les touchers tant qu'elle est visible.

export const FLASH = 0.15;        // s
export const WIPE = 0.6;          // s
export const COLS = 64;           // cases du damier en largeur, environ : même grain à l'étage et au combat, dont les pixels sont plus gros
/** Côté d'une case, en pixels de jeu, sur une image de `w` pixels de large. */
export const blockFor = w => Math.max(1, Math.round(w / COLS));
const WHITE = '#faf4de';          // couleurs de la palette : la plus claire, la plus sombre
const DARK = '#03030b';
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const SWEEP = 0.55;               // part du balayage en diagonale (le reste : motif de Bayer 4 × 4)

/**
 * Instant d'apparition de chaque case (rangées de haut en bas), dans [0, 1[ : balayage en diagonale du
 * haut-gauche vers le bas-droite, entrelacé d'un motif de Bayer (les cases voisines alternent).
 */
export function cellOrder(cols, rows) {
  const out = new Float32Array(cols * rows);
  const span = Math.max(1, cols + rows - 2);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      out[y * cols + x] = SWEEP * ((x + y) / span) + (1 - SWEEP) * (BAYER[(y % 4) * 4 + (x % 4)] / 16);
    }
  }
  return out;
}

/** Avancée du volet (0..1) → seuil des cases couvertes. */
export const coverAt = p => Math.min(1, Math.max(0, p));
export const covered = (order, cover) => order < cover;

/**
 * État de la transition `kind` au temps t (s) : 'enter' (flash puis volet qui couvre), 'cover' (volet
 * qui couvre), 'uncover' (volet qui se retire). { flash: opacité du blanc, cover: 0..1, done }.
 */
export function phaseAt(kind, t) {
  if (kind === 'enter') {
    if (t < FLASH) return { flash: Math.min(1, 2 - (2 * t) / FLASH), cover: 0, done: false };   // blanc plein, puis retombe
    const k = Math.min(1, (t - FLASH) / WIPE);
    return { flash: 0, cover: k, done: k >= 1 };
  }
  const k = Math.min(1, t / WIPE);
  return { flash: 0, cover: kind === 'cover' ? k : 1 - k, done: k >= 1 };
}

export class Transition {
  /**
   * @param {HTMLCanvasElement} canvas  couche au-dessus de tout (pointer-events gérés ici).
   * @param {{ speed?: number }} opts  `speed` < 1 ralentit (vérification : captures en cours de volet).
   */
  constructor(canvas, { speed = 1 } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.speed = speed;
    this.paused = false;
    this.run = null;            // { kind, t, resolve }
    this.state = { flash: 0, cover: 0, done: true };
    this.kind = null;
    this.size = { w: 0, h: 0 };
    this.order = null;
    this.hide();
  }

  /** Place la couche sur l'image de jeu (pixels CSS) ; taille en pixels de jeu. */
  layout(w, h, rect) {
    Object.assign(this.canvas.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
    if (w !== this.size.w || h !== this.size.h) {
      this.size = { w, h };
      this.canvas.width = w;
      this.canvas.height = h;
      this.block = blockFor(w);
      this.cols = Math.ceil(w / this.block);
      this.rows = Math.ceil(h / this.block);
      this.order = cellOrder(this.cols, this.rows);
    }
    this.draw();
  }

  /** Joue `kind` ; résout à la fin. Un écran couvert reste couvert jusqu'à 'uncover' ou clear(). */
  play(kind) {
    this.run?.resolve();
    return new Promise(resolve => {
      this.run = { kind, t: 0, resolve };
      this.kind = kind;
      this.state = phaseAt(kind, 0);
      this.canvas.hidden = false;
      this.draw();
    });
  }

  /** Avance de dt (s, temps réel). */
  update(dt) {
    const r = this.run;
    if (!r || this.paused) return;
    r.t += dt * this.speed;
    this.state = phaseAt(r.kind, r.t);
    this.draw();
    if (this.state.done) {
      this.run = null;
      if (!this.state.cover) this.hide();
      r.resolve();
    }
  }

  /** Retire tout de suite la couche. */
  clear() {
    this.run?.resolve();
    this.run = null;
    this.kind = null;
    this.state = { flash: 0, cover: 0, done: true };
    this.hide();
  }

  hide() {
    this.canvas.hidden = true;
  }

  get active() { return !this.canvas.hidden; }
  /** Tout l'écran est couvert, volet arrêté : on attend la suite. */
  get closed() { return this.active && !this.run && this.state.cover >= 1; }

  /** État pour la vérification. */
  get debug() {
    return { kind: this.kind, running: !!this.run, t: this.run?.t ?? null, ...this.state, visible: this.active };
  }

  draw() {
    const { ctx } = this, { w, h } = this.size;
    if (!w || this.canvas.hidden) return;
    ctx.clearRect(0, 0, w, h);
    const { cover, flash } = this.state;
    if (cover > 0) {
      ctx.fillStyle = DARK;
      const p = coverAt(cover);
      if (p >= 1) ctx.fillRect(0, 0, w, h);
      else {
        for (let y = 0; y < this.rows; y++) {
          for (let x = 0; x < this.cols; x++) {
            if (covered(this.order[y * this.cols + x], p)) ctx.fillRect(x * this.block, y * this.block, this.block, this.block);
          }
        }
      }
    }
    if (flash > 0) {
      // Opacité par paliers de 1/4 (pas de dégradé lisse dans un monde en pixels).
      ctx.globalAlpha = Math.ceil(flash * 4) / 4;
      ctx.fillStyle = WHITE;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
  }
}
