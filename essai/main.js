// Page du jeu : un étage généré (niveau/etage.js), le héros en calques, lumière de torches, brouillard.
// Tout est rendu dans une image en pixels de jeu (pixels fins, ruling R26) qui remplit tout l'écran à un
// facteur entier (R37 : ≈ 393 × 852 au facteur 3 sur iPhone 15). Sol et objets en case de 160 × 80, murs
// hauts de 2,2 × le héros (R35) ; un décor qui passe devant un acteur devient translucide. La caméra suit
// le héros (R28) ; il marche au joystick virtuel, au pouce (R29). Le fil de la partie (monstres, combats,
// escalier, mort) est dans niveau/aventure.js. Avant et après chaque partie : le camp (niveau/camp.js), premier écran
// montré ; l'étage se charge derrière lui.
import * as THREE from 'three';
import {
  TILE, GAME, gridToScreen, gameViewport, topLeftFor, flameOverride,
  stickInput, stickDirection, gridDirection, moveWithCollision, followCamera,
} from './iso.js';
import { HeroLayers } from './hero.js';
import {
  DK, loadTexture, Sprite, makeLightUniforms, makePost, torchFlicker,
} from './rendu.js';
import { loadJSON, prefetch, again, launchProgress } from './chargement.js';
import { FLOOR_DECOR_NAMES, MAX_TORCHES } from './niveau/rendu-etage.js';
import { Adventure } from './niveau/aventure.js';
import { loadCreatureSheets } from './niveau/creatures.js';
import { NAMES, PIECES, lootName, rarityColor, dress } from './niveau/butin.js';
import { icon } from './icones.js';
import { Bag } from './niveau/sac.js';
import { Camp, Forge, campView, campViewport, BUTTONS } from './niveau/camp.js';
import { openSlot } from './niveau/sauvegarde.js';
import { makeDresser, prefetchCombat } from './niveau/tenue.js';
import { Hud } from './niveau/hud.js';
import { FloorMap, TapWatch, ClickGuard, mapView } from './niveau/carte.js';
import { newGame, openGame, beginRun, enterFloor, snapshot, grant, restHero, living, LAST_FLOOR } from './niveau/partie.js';
import { STYLES, styleOf } from './combat/styles.js';
import { makeBattleScreen, prefetchBackdrop } from './combat/scene.js';
import { combatViewport } from './combat/camera.js';
import { Transition } from './combat/transition.js';
import { LevelScreens } from './combat/niveau-ui.js';
import { makeRng } from './regles/util.js';
import { textureBytes, megabytes, MAX_TEXTURE_SIDE, slotOf } from './memoire.js';
import { sfx, unlockOn } from './sons/audio.js';

const K = 2;                                        // pixels de jeu par pixel « gros » (constantes du héros)
const CONF = { decor: 'decor/' };

// Héros : où la caméra le garde à l'écran (fraction de la fenêtre de jeu, au-dessus du pouce).
const HERO_ON_SCREEN = { x: 0.5, y: 0.42 };
// Joystick (pixels CSS) : zone morte, rayon de vitesse max ; vitesse max en cases par seconde ; zone
// où le pouce peut se poser (fraction basse de l'écran).
const STICK = { dead: 10, max: 60, zone: 0.6 };
const SPEED = 1.5;                                  // cases par seconde (ruling N29)
// Vitesse à laquelle les pieds ne glissent pas quand la marche se joue à sa cadence d'origine (≈ 1,17 case/s) :
// la cadence suit la vitesse.
const WALK_PACE = SPEED / (1.3 * 144 / TILE.w);
// Même rayon à l'écran qu'avec la case de 144, quelle que soit la case.
const HERO_RADIUS = 0.22 * 144 / TILE.w;            // ≈ 0,2 case
// Silhouette d'un acteur autour de ses pieds (pixels de jeu : demi-largeur, hauteur) : le décor qui la
// recouvre devient translucide (R35).
const ACTOR_BOX = { half: 26, h: 112 };
const SEEN_MARGIN = 12;           // px : un monstre n'engage que s'il est à l'écran, avec cette marge
const HINT_MS = 2400;             // indice affiché (« Le gardien tient encore l'escalier »)
const FOUND_MS = 1500;            // « Trouvé : … »
const NO_SAVE_MS = 4000;          // « Sauvegarde impossible sur ce téléphone »…
const NO_SAVE_WAIT = 4000;        // … après ce que l'écran avait à dire (« Trouvé : … », « Étage 1 »)
const WAIT_MS = 1000;             // écran noir depuis plus longtemps : « Chargement… »
const MAX_FAULTS = 10;            // images de suite en erreur : le jeu ne reprendra pas
const THUMB_KEY = 'donjon.pouce'; // le joueur a déjà marché une fois : plus d'aide au premier pas

// Pièces de décor de l'étage. Leur placement (`place`), leur ancre et leurs
// flammes cuites (`lights`, ruling R18) sont des données de l'index du décor (convention : iso.js).
const DECOR_NAMES = FLOOR_DECOR_NAMES;

// --- chargement ------------------------------------------------------------------------------
/** Le chevalier : corps (le plus gros) et jeu de planches ; les pièces portées (`worn`) suivent d'avance. Chaque fichier est retenté. */
async function loadHero(worn) {
  const style = styleOf(worn), folder = STYLES[style].exploration;
  for (const piece of worn) for (const ext of ['json', 'png']) void prefetch(`${folder}${piece}.${ext}`, { once: true });
  const [corps, set] = await Promise.all([
    loadHeroLayer(folder, 'corps', again),        // seul le corps : les pièces, quand elles sont portées (R32)
    again(() => heroSet(style)),
  ]);
  return { corps, set };
}

/** Ce qu'il faut à un étage. Les planches de monstres viennent après : sans la sienne, un monstre dort. */
async function loadFloorAssets() {
  const decor = {};
  const [decorIndex, sheets] = await Promise.all([
    again(() => loadJSON(`${CONF.decor}index.json`)), loadCreatureSheets(),
    ...DECOR_NAMES.map(async name => { decor[name] = { texture: await again(() => loadTexture(`${CONF.decor}${name}.png`)) }; }),
  ]);
  for (const name of DECOR_NAMES) {
    if (!decorIndex[name]) throw new Error(`pièce de décor « ${name} » absente de ${CONF.decor}index.json`);
    decor[name].meta = decorIndex[name];
  }
  return { decor, sheets };
}

/** Jeu de planches d'exploration du style (HeroLayers) : sa liste de calques est lue une fois. */
const heroSets = new Map();
async function heroSet(style) {
  if (!heroSets.has(style)) {
    const folder = STYLES[style].exploration, { calques } = await loadJSON(`${folder}index.json`);
    heroSets.set(style, { id: style, names: calques, load: name => loadHeroLayer(folder, name) });
  }
  return heroSets.get(style);
}

async function loadHeroLayer(folder, name, attempt = load => load()) {
  const [meta, texture] = await Promise.all([
    attempt(() => loadJSON(`${folder}${name}.json`)), attempt(() => loadTexture(`${folder}${name}.png`, false))]);
  const { width, height } = texture.image;
  if (Math.max(width, height) > MAX_TEXTURE_SIDE) {
    console.warn(`${name} : ${width} × ${height} px dépasse ${MAX_TEXTURE_SIDE} px (taille de texture garantie, R32)`);
  }
  return { meta, texture };
}

// --- interface -------------------------------------------------------------------------------
// R37 : le canvas couvre tout l'écran (encoche et barre d'accueil comprises), à la résolution exacte de
// l'écran (un pixel de canvas = un pixel physique : le navigateur ne rééchantillonne rien). La fenêtre de
// jeu (GAME, mise à jour en place) est l'écran divisé par le facteur entier `scale`, arrondie au pixel
// de jeu supérieur et centrée (décalage ≤ 0 : rien de noir autour). L'interface reste dans la zone sûre.
function layout(canvas, renderer, viewport) {
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  const bw = Math.round(cw * dpr), bh = Math.round(ch * dpr);
  renderer.setPixelRatio(1);
  if (canvas.width !== bw || canvas.height !== bh) renderer.setSize(bw, bh, false);     // la taille redonnée efface l'écran
  const { scale, w, h } = viewport(bw, bh);
  GAME.w = w; GAME.h = h;
  const pw = w * scale, ph = h * scale;
  const ox = Math.floor((bw - pw) / 2), oy = Math.floor((bh - ph) / 2);   // haut-gauche, pixels physiques
  return { scale, dpr, ox, oy, pw, ph, bw, bh };
}

// Message d'un problème passager (on réessaie) ; `hideNotice(text)` ne l'efface que s'il est encore affiché (pas une
// erreur arrivée depuis).
function showNotice(text) {
  const el = document.getElementById('erreur');
  el.textContent = text;
  el.style.display = 'block';
}
function hideNotice(text) {
  const el = document.getElementById('erreur');
  if (el.textContent === text) el.style.display = 'none';
}

let hintTimer = 0;
function showHint(text, { ms = HINT_MS, html = null } = {}) {
  const el = document.getElementById('indice');
  clearTimeout(hintTimer);
  if (html) el.innerHTML = html;
  else el.textContent = text;
  el.hidden = false;
  hintTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/** Butin d'un coffre, au-dessus du chevalier. */
function showFound(loot) {
  const { piece, worn, gold } = loot;
  const html = piece
    ? `${icon(piece)}<span>Trouvé : <b style="color:${rarityColor(piece)}">${lootName(loot)}</b><small>${worn ? 'Sur le chevalier' : 'Dans le sac'}</small></span>`
    : `${icon('or')}<span>Trouvé : ${gold} or</span>`;
  showHint('', { ms: FOUND_MS, html });
}

// Aide au premier pas (le joystick est invisible) : jusqu'à la première marche, puis plus jamais.
const thumb = {
  get done() { try { return localStorage.getItem(THUMB_KEY) !== null; } catch { return false; } },
  start(el) { this.el = el; el.hidden = this.done; },
  stop() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    try { localStorage.setItem(THUMB_KEY, '1'); } catch { /* navigation privée : l'aide reviendra */ }
  },
};

// --- programme -------------------------------------------------------------------------------
const page = window.donjon;                         // lancement et « toucher pour recharger » (index.html)

async function main() {
  page.started();
  const launched = launchProgress(page.progress);
  const canvas = document.getElementById('jeu');
  const ui = document.getElementById('ui');
  const launchScreen = document.getElementById('lancement');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL 2 indisponible sur cet appareil');
  // Contexte WebGL perdu (iPhone : mémoire reprise par le système, appli longtemps en arrière-plan) : les
  // planches ont quitté le GPU, on ne les renvoie pas une à une ; un toucher recharge la page.
  let battle, halted = false;     // halted : jeu arrêté pour de bon : il ne reste qu'à recharger
  function halt(text, detail) {
    halted = true;
    battle?.halt();
    sfx.halt();
    page.reload(text, detail);
  }
  canvas.addEventListener('webglcontextlost', () => halt('Affichage perdu — Toucher pour recharger'));
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // couleurs de la palette telles quelles
  renderer.setClearColor(0x000000, 1);
  // Test (`#fond=test`) : fond magenta au lieu du noir, pour vérifier qu'aucune bande hors de la fenêtre
  // de jeu ne reste à l'écran (R37).
  if (/(?:^#|&)fond=test/.test(location.hash)) renderer.setClearColor(0xff00ff, 1);

  const lightUniforms = makeLightUniforms();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, GAME.w, 0, -GAME.h, -10, 10);
  const gameTarget = new THREE.WebGLRenderTarget(GAME.w, GAME.h, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: false,
  });
  // Test : `#graine=N` fixe la partie (étages et tirages des combats), `#etage=N` (0, 1 ou 2) son premier
  // étage, `#tenue=casque_1,plastron_1…` donne ces pièces et les porte, `#pv=N` : N PV au départ. Avec l'une de ces
  // options, une partie neuve commence droit sur l'étage, sans lire ni écrire la sauvegarde ; avec `#camp` en plus, au camp.
  const hashNumber = name => { const m = new RegExp(`(?:^#|&)${name}=(\\d+)`).exec(location.hash); return m ? +m[1] : null; };
  const seed = (hashNumber('graine') ?? Math.random() * 2 ** 32) >>> 0;
  const skipCamp = /(?:^#|&)(?:graine|etage|tenue|pv|combat|flammes)=/.test(location.hash) && !/(?:^#|&)camp(?:&|$)/.test(location.hash);
  const slot = openSlot();
  const game = skipCamp ? newGame(seed) : openGame(slot.load(), seed);
  const save = (state = snapshot(game)) => {
    if (skipCamp || halted) return;
    const result = slot.store(state);
    if (result === 'stale') changedElsewhere();
    else if (result === 'failed') tellNoSave();
  };
  if (skipCamp) {
    const given = (/(?:^#|&)tenue=([^&]*)/.exec(location.hash)?.[1] ?? '').split(',').filter(n => PIECES.includes(n));
    if (given.length) {
      grant(game, given);
      dress(game, given.filter((n, i) => given.findIndex(m => slotOf(m) === slotOf(n)) === i));
    }
    restHero(game);
    const hp = hashNumber('pv'), stage = hashNumber('etage');
    if (hp) game.run.hp = Math.min(game.run.hp, hp);
    game.entry = { ...game.run };     // la vie vient de changer : c'est elle que garde la sauvegarde
    if (stage && stage <= LAST_FLOOR) enterFloor(game, stage);
  }
  let atCamp = !skipCamp;               // le camp est à l'écran (ou va l'être) à la place de l'étage
  let decor = {}, adventure = null;   // l'étage : null tant que ses fichiers ne sont pas là (loadFloor)

  const { corps, set } = await loadHero(game.worn);
  const hero = new HeroLayers(renderer, corps, set);
  const heroSprite = new Sprite(hero.texture, hero.cell.w, hero.cell.h, lightUniforms);
  scene.add(heroSprite.mesh);

  const player = { ...game.floor.start, dir: 0, action: 'idle' };
  const heroScreen = () => gridToScreen(player.gx, player.gy);
  const camTarget = () => {
    const h = heroScreen();
    return { x: h.x - GAME.w * HERO_ON_SCREEN.x, y: h.y - GAME.h * HERO_ON_SCREEN.y };
  };
  let cam = { ...camTarget(), px: 0, py: 0 };
  // Le chevalier vient d'apparaître : la caméra est déjà sur lui et le brouillard déjà levé autour.
  let arriving = true;
  const arrive = () => {
    Object.assign(player, game.floor.start, { dir: 0, action: 'idle' });
    arriving = true;
  };

  const { mesh: post, scene: postScene } = makePost(gameTarget, GAME);

  // Tenue `game.worn` sur le chevalier (niveau/tenue.js).
  let fight = null;               // combat ouvert : la tenue de la partie n'y change pas
  const applyWorn = makeDresser({
    game, hero, setOf: heroSet, fight: () => fight, ready: () => launchScreen.hidden, hint: showHint, mark: () => bag.mark(),
    done() {
      showDebug();
      if (atCamp) camp.render();
    },
  });
  const bag = new Bag({
    button: document.getElementById('sac'), panel: document.getElementById('inventaire'), game,
    setOpen(open) {
      if (atCamp) {
        forge.toggle(false);
        return open && !leaving;
      }
      const on = adventure.setBag(open);
      if (on) release({ pointerId: stick.id });
      return on;
    },
    wear(worn, piece) {
      dress(game, worn);
      save();
      sfx.ui();
      void applyWorn(piece);
    },
  });
  const hud = new Hud(document.getElementById('haut'));
  const map = new FloorMap({
    mini: document.getElementById('carte'), full: document.getElementById('plan'),
    setOpen(open) {
      const on = adventure.setMap(open);
      if (on) {
        release({ pointerId: stick.id });
        map.full.querySelector('b').textContent = `Étage ${game.floorIndex + 1}`;
      }
      return on;
    },
  });
  const forge = new Forge({
    panel: document.getElementById('forge'), game,
    changed() {
      save();
      camp.render();
      sfx.clang();
    },
  });
  thumb.start(document.getElementById('pouce'));

  // Ligne de débogage (`#debug`) : échelle, et mémoire GPU des textures (décor, calques du héros chargés, cibles
  // de rendu ; RGBA 8 bits, budget R32).
  const debug = document.getElementById('debug');
  debug.hidden = !/(?:^#|&)debug(?:&|$)/.test(location.hash);
  const decorSizes = () => Object.values(decor).map(d => ({ w: d.texture.image.width, h: d.texture.image.height }));
  const bytesOf = sizes => sizes.reduce((s, t) => s + textureBytes(t.w, t.h), 0);
  const ownSizes = () => [...decorSizes(), ...hero.textureSizes, ...(atCamp ? camp.textureSizes : []), { w: GAME.w, h: GAME.h }];   // tout sauf les monstres
  const gpu = () => {
    const sizes = [...ownSizes(), ...(adventure?.creatures.textureSizes ?? [])];
    return {
      bytes: bytesOf(sizes),
      maxSide: Math.max(...sizes.map(t => Math.max(t.w, t.h))),
      layers: Object.keys(hero.layers),
    };
  };
  let view;
  // De la mise en place d'un combat à sa fermeture, la salle n'est pas dessinée (elle renverrait au GPU les planches
  // qui viennent d'en sortir), et la fenêtre de jeu est celle du combat.
  let inBattle = false;
  const showDebug = () => {
    debug.textContent = `échelle ×${view.scale} · dpr ${view.dpr} · ${GAME.w}×${GAME.h} · textures ${megabytes(gpu().bytes)} Mo`;
  };
  const transition = new Transition(document.getElementById('transition'), { speed: 1 / (+(/(?:^#|&)lent=(\d+)/.exec(location.hash)?.[1] ?? 1) || 1) });
  const relayout = () => {
    view = layout(canvas, renderer, inBattle ? combatViewport : atCamp ? campViewport : gameViewport);
    transition.layout(GAME.w, GAME.h, { x: view.ox / view.dpr, y: view.oy / view.dpr, w: view.pw / view.dpr, h: view.ph / view.dpr });
    // La fenêtre de jeu suit l'écran : image de jeu, caméra et post-traitement à la nouvelle taille.
    gameTarget.setSize(GAME.w, GAME.h);
    camera.right = GAME.w; camera.bottom = -GAME.h;
    camera.updateProjectionMatrix();
    post.material.uniforms.size.value.set(GAME.w, GAME.h);
    camp.stage = ((ui.parentElement.getBoundingClientRect().bottom - BUTTONS) * view.dpr - view.oy) / view.scale;
    showDebug();
    return view;
  };
  // Enregistrer ne marche pas (navigation privée, stockage plein) : dit une fois, au calme, sans gêner le jeu.
  let noSaveSaid = false;
  function tellNoSave(delay = NO_SAVE_WAIT) {
    if (noSaveSaid) return;
    noSaveSaid = true;
    setTimeout(() => showHint('Sauvegarde impossible sur ce téléphone', { ms: NO_SAVE_MS }), delay);
  }
  // Un autre onglet a écrit une sauvegarde plus récente. Au camp, elle prend la place de celle d'ici ; pendant une partie,
  // cet onglet s'arrête, n'écrit plus rien, et propose de reprendre ici (la page se recharge avec elle).
  function changedElsewhere() {
    if (halted) return;
    if (!atCamp) {
      halt('Reprendre ici', 'Une partie plus récente est ouverte dans un autre onglet.');
      return;
    }
    const next = game.waiting ? game.seed : Math.random() * 2 ** 32;
    Object.assign(game, { waiting: false }, openGame(slot.load(), next));
    if (adventure) {
      adventure.build();
      void adventure.approach();
    }
    camp.render();
    forge.render();
    bag.render();
    void applyWorn();
  }
  // Un onglet gelé ne reçoit pas l'évènement : il regarde à son retour.
  const lookElsewhere = () => { if (!skipCamp && slot.stale()) changedElsewhere(); };
  addEventListener('storage', lookElsewhere);
  addEventListener('pageshow', lookElsewhere);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lookElsewhere(); });

  const camp = new Camp({
    renderer, gameTarget, camera, view: GAME, present, hero, game, root: document.getElementById('camp'),
    leave: () => { void leaveCamp(); },
    openForge(at) { if (!leaving && forge.press(true, at)) sfx.ui(); },
  });
  relayout();
  addEventListener('resize', relayout);

  // Joystick flottant (R29) : il naît là où le pouce se pose dans les 60 % bas de l'écran (hors
  // boutons : ils captent leurs propres touchers), suit le doigt et disparaît au relâcher.
  const stickEl = document.getElementById('joystick'), knob = stickEl.firstElementChild;
  // Posé sur la carte, il ne se montre qu'une fois le doigt parti : un toucher bref l'agrandit.
  const stick = { id: null, x0: 0, y0: 0, dx: 0, dy: 0, quiet: false };
  const taps = new TapWatch(), clicks = new ClickGuard(window);
  const showStick = () => {
    if (stick.quiet && Math.hypot(stick.dx, stick.dy) <= STICK.dead) return;
    stick.quiet = false;
    const m = Math.min(Math.hypot(stick.dx, stick.dy), STICK.max), a = Math.atan2(stick.dy, stick.dx);
    Object.assign(stickEl.style, { display: 'block', left: `${stick.x0}px`, top: `${stick.y0}px` });
    knob.style.transform = `translate(${Math.cos(a) * m}px, ${Math.sin(a) * m}px)`;
  };
  const safe = ui.parentElement;
  safe.addEventListener('pointerdown', e => {
    void adventure?.retrySheets();
    if (bag.takes(e.target)) return;
    if (atCamp) {
      if (!e.target.closest('#forge')) forge.toggle(false);
      return;
    }
    // Carte agrandie : le toucher qui la referme peut déjà glisser pour marcher.
    const onPlan = map.open, onMap = !onPlan && map.mini.contains(e.target);
    map.toggle(false);
    if (onPlan) clicks.arm();
    if (onMap) taps.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
    if (stick.id !== null || e.target.closest('button') || battle.active) return;
    const r = safe.getBoundingClientRect();
    if (e.clientY - r.top < r.height * (1 - STICK.zone)) return;
    stick.id = e.pointerId;
    stick.x0 = e.clientX - r.left; stick.y0 = e.clientY - r.top; stick.dx = stick.dy = 0; stick.quiet = onPlan || onMap;
    safe.setPointerCapture(e.pointerId);
    showStick();
    e.preventDefault();
  });
  safe.addEventListener('pointermove', e => {
    taps.move(e.pointerId, e.clientX, e.clientY);
    if (e.pointerId !== stick.id) return;
    const r = safe.getBoundingClientRect();
    stick.dx = e.clientX - r.left - stick.x0; stick.dy = e.clientY - r.top - stick.y0;
    showStick();
  });
  canvas.addEventListener('pointerdown', () => { bag.toggle(false); forge.toggle(false); });   // hors de la zone sûre (encoche, barre d'accueil)
  const release = e => {
    if (e.pointerId !== stick.id) return;
    stick.id = null; stick.dx = stick.dy = 0;
    stickEl.style.display = 'none';
  };
  safe.addEventListener('pointerup', e => {
    release(e);
    if (taps.up(e.pointerId, e.timeStamp)) map.toggle(true);
  });
  // Son débloqué dès le premier toucher de la salle (joystick compris), avant la première rencontre :
  // au pointerup / click (iPhone), et repris au toucher suivant après un passage en arrière-plan. La
  // couche de combat (#combat) est dans #safe : ses touchers remontent ici aussi.
  unlockOn(safe);
  safe.addEventListener('pointercancel', e => {
    taps.cancel(e.pointerId);
    release(e);
  });
  safe.addEventListener('lostpointercapture', release);
  // Page cachée doigt posé (appel, verrouillage) : son lever n'arrivera jamais.
  const letGo = () => release({ pointerId: stick.id });
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });
  addEventListener('pagehide', letGo);

  // Braises qui montent des torches.
  const sparks = [];
  let clock = performance.now(), time = 0, flicker = [];

  function step(dt) {
    time += dt;
    // Déplacement au joystick : direction de sprite la plus proche du doigt, marche dans cette direction,
    // vitesse selon l'écart. Rencontre en cours (transition, combat) ou sac ouvert : la salle est figée.
    const input = stickInput(stick.dx, stick.dy, STICK.dead, STICK.max);
    player.action = !adventure.paused && input.amount > 0 ? 'walk' : 'idle';
    if (player.action === 'walk') {
      player.dir = stickDirection(input.x, input.y);
      const g = gridDirection(player.dir), d = SPEED * input.amount * dt;
      Object.assign(player, moveWithCollision(player, { gx: g.gx * d, gy: g.gy * d }, adventure.blocked, HERO_RADIUS));
      thumb.stop();
    }
    cam = followCamera(cam, camTarget(), arriving ? 1e3 : dt);
    hero.play(player.action, player.dir);
    hero.update(player.action === 'walk' ? dt * WALK_PACE : dt);
    adventure.step(dt);

    // Scintillement des torches, à 12 pas par seconde comme les animations.
    flicker = torchFlicker(Math.floor(time * 12), MAX_TORCHES);
    // Braises.
    const burning = adventure.level.torches.active.filter(t => t.level === 1);
    if (burning.length && Math.random() < dt * 7) {
      const f = burning[Math.floor(Math.random() * burning.length)].flame;
      sparks.push({ x: f.x + (Math.random() * 4 - 2) * DK, y: f.y - 2 * DK, vx: (Math.random() * 6 - 3) * DK, vy: -(10 + Math.random() * 10) * DK, life: 0.6 + Math.random() * 0.7, age: 0 });
    }
    for (const p of sparks) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    while (sparks.length && sparks[0].age > sparks[0].life) sparks.shift();
    const su = post.material.uniforms.sparks.value;
    su.forEach((v, i) => {
      const p = sparks[i];
      v.set(p ? p.x - cam.px : 0, p ? p.y - cam.py : 0, p ? Math.max(0, 1 - p.age / p.life) : 0);
    });
  }

  function render(dt) {
    hero.draw();
    // Héros : pixel d'ancre (le sol sous ses pieds) sur sa position, arrondie au pixel de jeu.
    heroSprite.resize(hero.cell.w, hero.cell.h);
    const at = topLeftFor(gridToScreen(player.gx, player.gy), hero.anchor, hero.cell.w);
    heroSprite.moveTo(at.x, at.y);
    // Caméra au pixel de jeu entier.
    camera.position.set(cam.px, -cam.py, 0);
    const pace = arriving ? Infinity : dt;
    const actors = [{ gx: player.gx, gy: player.gy, sprite: heroSprite }, ...adventure.draw(pace)].map(a => ({ ...a, ...ACTOR_BOX }));
    adventure.level.update(player, {
      dt: pace, screen: { x: cam.px, y: cam.py, w: GAME.w, h: GAME.h }, actors, flicker,
      glows: post.material.uniforms.glows.value, toScreen: (x, y) => ({ x: x - cam.px, y: y - cam.py }),
    });
    arriving = false;
    // Lumière qui suit le héros, après celles des torches.
    const feet = gridToScreen(player.gx, player.gy);
    lightUniforms.lights.value[MAX_TORCHES].set(feet.x, feet.y - 16 * K, 60 * K, 1.5 * (0.9 + 0.1 * flicker[0]));
    lightUniforms.lightColors.value[MAX_TORCHES].setRGB(1.0, 0.68, 0.38);
    renderer.setRenderTarget(gameTarget);
    renderer.clear();
    renderer.render(scene, camera);
    cost.draws = renderer.info.render.calls;
    renderer.setRenderTarget(null);
    present(postScene);
  }

  // Image de jeu → écran, au facteur entier (passe finale de la salle ou du combat).
  function present(post) {
    renderer.setViewport(0, 0, view.bw, view.bh);
    renderer.clear();
    renderer.setViewport(view.ox, view.bh - view.oy - view.ph, view.pw, view.ph);
    renderer.render(post, camera);
  }

  // Écran de combat (tâche 6). Pendant un combat, la salle n'est ni animée ni dessinée, le joystick est
  // coupé, et les planches d'exploration (héros, monstres) quittent le GPU (budget R32 : seules la tenue de
  // combat et les créatures y sont) ; celles du héros y reviennent à la sortie, celles des monstres proches ensuite.
  const battleLayer = document.getElementById('combat');
  battle = makeBattleScreen({ renderer, gameTarget, layer: battleLayer, view: () => view, present });
  async function openBattle(opts) {
    ui.hidden = true;
    bag.toggle(false);
    map.toggle(false);
    release({ pointerId: stick.id });
    inBattle = true;
    relayout();
    adventure.creatures.pool.clear();
    // Une pièce de tenue encore en chargement n'est pas attendue : le combat a ses propres planches, et celle-ci
    // reste hors du GPU jusqu'à la fin.
    hero.park();
    let over;
    fight = new Promise(resolve => { over = resolve; });
    try {
      return await battle.openBattle({ worn: game.worn, ...opts });
    } finally {
      hero.unpark();
      fight = null;
      over();
      inBattle = false;
      relayout();
      ui.hidden = adventure.paused;
    }
  }

  // --- la partie ---------------------------------------------------------------------------------
  // `#auto` : gestes parfaits ; `#auto=mal` : gestes toujours faux (défaite) ; `#sans-monstre` : étages vides.
  const autoHash = /(?:^#|&)auto(=mal)?(?:&|$)/.exec(location.hash);
  const screens = new LevelScreens(document.getElementById('niveau'));
  const makeFloor = sheets => new Adventure({
    game, renderer, scene, lightUniforms, decor, sheets, player, radius: HERO_RADIUS, rng: makeRng(seed),
    auto: autoHash ? (autoHash[1] ? { wrong: true } : {}) : null,
    noMonsters: /(?:^#|&)sans-monstre(?:&|$)/.test(location.hash),
    page: {
      openBattle, transition, screens, arrive,
      freeze(on) {
        ui.hidden = on;
        if (!on) return;
        bag.toggle(false);
        map.toggle(false);
        release({ pointerId: stick.id });
      },
      // Matériaux prêts avant la première image de l'étage (pas d'à-coup en entrant dans une salle).
      floorBuilt() { renderer.compile(scene, camera); },
      save,
      camp: showCamp,
      wornChanged: () => applyWorn(),
      gained({ piece, worn }) {
        if (piece && !worn) bag.mark();
      },
      found(loot) {
        showFound(loot);
        if (loot.gold) sfx.coin();
      },
      onScreen(gx, gy) {
        const p = gridToScreen(gx, gy), x = p.x - cam.px, y = p.y - cam.py, side = ACTOR_BOX.half + SEEN_MARGIN;
        return x >= side && x <= GAME.w - side && y - ACTOR_BOX.h >= SEEN_MARGIN && y <= GAME.h - SEEN_MARGIN;
      },
      // Décor de combat perdu en route : redemandé (déjà là, ou en chemin : rien ne part).
      fightLikely: () => { void prefetchBackdrop(game.floorIndex); },
      otherBytes: () => bytesOf(ownSizes()),
      notice: showNotice, hideNotice, hint: showHint,
    },
  });
  // L'étage de `game`, une fois ses fichiers là ; un échec (réseau) est oublié : la demande suivante recommence.
  let floorJob = null;
  const loadFloor = () => (floorJob ??= (async () => {
    const assets = await loadFloorAssets();
    decor = assets.decor;
    adventure = makeFloor(assets.sheets);
    // `#flammes=N` (test) : N torches dans la salle de départ au lieu de celles de l'étage.
    const forced = flameOverride(location.hash);
    if (forced !== null) {
      const r = game.floor.rooms.find(o => o.kind === 'start');
      adventure.level.torches.flames = Array.from({ length: forced }, (_, i) => {
        const gx = r.x + i % r.w, gy = r.y + Math.floor(i / r.w) % r.h, c = gridToScreen(gx, gy);
        return { x: c.x, y: c.y - 20 * DK, gx, gy };
      });
    }
    for (const d of Object.values(decor)) renderer.initTexture(d.texture);
    showDebug();
  })().catch(err => { floorJob = null; throw err; }));

  // --- le camp -------------------------------------------------------------------------------------
  let leaving = false, floorNotice = null;
  const setCamp = on => {
    atCamp = on;
    ui.classList.toggle('au-camp', on);
    camp.root.hidden = !on;
    if (on) camp.render();
    else camp.hide();
    relayout();
  };
  /** Le camp prend la place de l'étage (écran couvert). Résout une fois son image là, ou perdue. */
  async function showCamp() {
    setCamp(true);
    await camp.load();
    showDebug();
  }
  /** « Descendre » ou « Reprendre » : l'étage prend la place du camp dès qu'il est chargé ; sinon le camp revient, et le dit. */
  async function leaveCamp() {
    if (leaving || !atCamp) return;
    leaving = true;
    bag.toggle(false);
    forge.toggle(false);
    ui.hidden = true;
    if (floorNotice) hideNotice(floorNotice);
    sfx.step();
    await transition.play('cover');
    try {
      await loadFloor();
    } catch (err) {
      console.error(err);
      floorNotice = `L’étage n’a pas pu être chargé (${err.message}). Touchez « ${campView(game).go} » pour réessayer.`;
      showNotice(floorNotice);
      await transition.play('uncover');
      ui.hidden = false;
      leaving = false;
      return;
    }
    lookElsewhere();              // un autre onglet a pu jouer pendant ce temps
    beginRun(game);
    setCamp(false);
    await adventure.enter();
    leaving = false;
  }

  if (atCamp) await Promise.all([showCamp(), applyWorn()]);
  else {
    await loadFloor();
    await applyWorn();
  }
  clock = performance.now();

  // Première image dessinée : l'écran de lancement s'en va, les commandes arrivent. Le reste part d'avance, dans l'ordre
  // où il servira : l'étage (au camp, il se charge derrière), les planches des monstres proches (sans elles, pas de
  // combat), puis la tenue de combat (compressée : rien sur le GPU).
  function firstImage() {
    launched();
    page.launched();
    ui.hidden = inBattle;
    if (!skipCamp && !slot.works()) tellNoSave(0);
    void (async () => {
      try {
        await loadFloor();
      } catch (err) {
        console.warn(`étage : ${err.message}`);      // redemandé au départ du camp
        return;
      }
      await (atCamp ? adventure.approach() : adventure.creatures.pool.settled());
      prefetchCombat(game.worn);
      if (!atCamp) void camp.load();                 // `#graine` et autres tests : il servira à la fin de la partie
    })();
  }

  // Décor de combat de l'étage, demandé une fois l'étage affiché, ou chargé derrière le camp.
  let backdropAsked = null;
  function askBackdrop() {
    if (!adventure || backdropAsked === game.floorIndex) return;
    backdropAsked = game.floorIndex;
    void (atCamp ? adventure.approach() : adventure.creatures.pool.settled()).then(() => prefetchBackdrop(backdropAsked));
  }

  const cost = { frames: 0, total: 0, max: 0, draws: 0 };   // temps CPU des images de l'étage (ms), appels de dessin
  let sheetCount = 0;   // planches de monstres comptées dans la ligne de débogage
  let frames = 0;       // images affichées (la vérification s'assure que la page s'anime)
  let faults = 0;       // images de suite arrêtées par une erreur
  let dark = 0;         // heure à laquelle le volet a tout couvert, 0 s'il ne couvre pas tout
  const waiting = document.getElementById('attente');
  function frame(now) {
    if (halted) return;
    requestAnimationFrame(frame);     // d'abord : une erreur dans une image n'arrête pas les suivantes
    try {
      image(now);
      faults = 0;
    } catch (err) {
      if (!faults++) console.error(err);
      if (faults >= MAX_FAULTS) halt('Le jeu s’est arrêté — Toucher pour recharger');
    }
  }
  function image(now) {
    // L'horodatage de requestAnimationFrame est le début de l'image : il peut précéder `clock` (pris
    // juste avant) ; un dt négatif ferait reculer l'animation avant sa première image.
    const dt = Math.min(0.1, Math.max(0, (now - clock) / 1000));
    clock = now;
    if (battle.active) {
      battle.frame(dt);
      // Volet fermé pendant la mise en place : le combat apparaît dès qu'il est ouvert.
      if (adventure?.reveal && !transition.debug.running) { transition.clear(); adventure.reveal = false; }
    } else if (!inBattle) {
      const t = performance.now();
      if (atCamp) camp.frame(dt);
      else {
        step(dt);
        render(dt);
        map.update({ floor: game.floor, fog: adventure.level.fog, player, foes: adventure.inSight });
      }
      hud.update(game);
      const ms = performance.now() - t;
      cost.frames++; cost.total += ms; cost.max = Math.max(cost.max, ms);
    }
    transition.update(dt);
    if (!launchScreen.hidden && (battle.active || !inBattle)) firstImage();
    if (!inBattle) askBackdrop();
    // Écran noir qui dure (planches en route) : le dire.
    dark = transition.closed ? dark || now : 0;
    waiting.hidden = !dark || now - dark < WAIT_MS;
    frames++;
    const count = adventure?.creatures.pool.loaded.length ?? 0;
    if (count !== sheetCount) { sheetCount = count; showDebug(); }
  }
  requestAnimationFrame(frame);

  // Accès pour la vérification automatique (capture headless) : pose figée, test casque/corps.
  window.__essai = {
    get view() { return view; },
    hero, player, game: GAME, heroRadius: HERO_RADIUS, cost,
    get floor() { return game.floor; },
    get blocked() { return adventure.blocked; },
    get fog() { return adventure.level.fog; },
    tileCenter: gridToScreen, tile: TILE,
    get camera() { return { x: cam.px, y: cam.py }; },
    /** Position du héros à l'écran (pixels de jeu de la fenêtre). */
    heroOnScreen() { const h = heroScreen(); return { x: h.x - cam.px, y: h.y - cam.py }; },
    /** Carte de l'étage : agrandie ou non, nombre de dessins, ce qu'elle montre. */
    get map() { return { open: map.open, draws: map.draws, ...mapView({ floor: game.floor, fog: adventure.level.fog, player, foes: adventure.inSight }) }; },
    get stickVisible() { return stickEl.style.display === 'block'; },
    /** Pièces de décor posées (nom, case, coin haut-gauche en pixels du monde, miroir), par groupe. */
    get placed() {
      const out = { floor: [], back: [], inside: [], front: [] };
      for (const p of adventure.level.pieces) {
        out[p.group].push({ name: p.name, kind: p.kind, gx: p.gx, gy: p.gy, x: p.sprite.x, y: p.sprite.y, flip: p.flip, drawn: p.sprite.mesh.visible });
      }
      return out;
    },
    /** Décor dessiné devant le héros qui recouvre sa silhouette (groupe, case, opacité). */
    get occluders() {
      return adventure.level.pieces.filter(p => p.sprite.mesh.visible && p.fade < 1 && p.sprite.mesh.renderOrder > heroSprite.mesh.renderOrder)
        .map(p => ({ group: p.group, kind: p.kind, gx: p.gx, gy: p.gy, opacity: p.fade }));
    },
    /** Torches allumées (au plus 4) : case et force (0 à 1). */
    get torches() { return adventure.level.torches.active.map(t => ({ gx: t.flame.gx, gy: t.flame.gy, level: t.level })); },
    /** Place le chevalier en (gx, gy), caméra et brouillard déjà en place. */
    teleport(gx, gy) { Object.assign(player, { gx, gy }); arriving = true; },

    /** Donne et porte `names` ; résout une fois la tenue affichée. */
    setWorn(names) { grant(game, names); dress(game, names); bag.render(); return applyWorn(); },
    /** Mémoire GPU des textures : octets, plus grand côté, calques du héros chargés. */
    get gpu() { return gpu(); },
    /** Part d'une pièce seule qui reste visible une fois composée avec le corps (image `frame`, direction `dir`) ; `upper` : de sa moitié haute. */
    async layerCoverage(item, dir, frame = 0) {
      const { w, h } = hero.cell;
      const saved = { ...hero.state };
      await hero.setWorn([...game.worn.filter(n => slotOf(n) !== slotOf(item)), item]);
      const read = names => {
        hero.show(names);
        if (!names.includes('corps')) hero.layers.corps.mesh.visible = false;
        hero.state.dir = dir; hero.state.mode = 'loop'; hero.state.t = frame / hero.meta.anims[hero.state.name].fps;
        hero.draw();
        const px = new Uint8Array(w * h * 4);
        renderer.readRenderTargetPixels(hero.target, 0, 0, w, h, px);
        return px;
      };
      const alone = read([item]), both = read(['corps', item]);
      let total = 0, kept = 0;
      const rows = Array.from({ length: h }, () => [0, 0]);         // de bas en haut : [pixels, visibles]
      for (let i = 0; i < alone.length; i += 4) {
        if (!alone[i + 3]) continue;
        total++;
        const row = rows[Math.floor(i / 4 / w)];
        row[0]++;
        if (alone[i] === both[i] && alone[i + 1] === both[i + 1] && alone[i + 2] === both[i + 2]) { kept++; row[1]++; }
      }
      hero.state = saved;
      await applyWorn();
      const own = rows.filter(r => r[0]), high = own.slice(Math.floor(own.length / 2)), sum = k => high.reduce((s, r) => s + r[k], 0);
      return { total, kept, ratio: total ? kept / total : 0, upper: total ? sum(1) / sum(0) : 0 };
    },
    /** Nombre d'images affichées depuis le chargement. */
    get frames() { return frames; },
    get flameCount() { return adventure.level.torches.flames.length; },
    /** Flammes des torches en vue, en pixels de la fenêtre de jeu (caméra courante). */
    get flames() { return adventure.level.torches.flames.filter(f => adventure.level.fog.shade(f.gx, f.gy) === 1).map(f => ({ x: Math.floor(f.x - cam.px), y: Math.floor(f.y - cam.py) })); },
    /** Couleur d'un pixel de la fenêtre de jeu (y vers le bas). */
    gamePixel(x, y) {
      const px = new Uint8Array(4);
      renderer.readRenderTargetPixels(gameTarget, x, GAME.h - 1 - y, 1, 1, px);
      return [...px.slice(0, 3)];
    },
    /** Rend un pixel de couleur `rgb` en (x, y), émissif ou non, et renvoie la couleur obtenue. */
    probe(rgb, x, y, emissive = false) {
      const tex = new THREE.DataTexture(new Uint8Array([...rgb, 255]), 1, 1);
      tex.needsUpdate = true;
      const s = new Sprite(tex, 1, 1, lightUniforms, false, emissive ? [[0, 0]] : []);
      s.moveTo(x + cam.px, y + cam.py);
      s.mesh.renderOrder = 1e6;
      scene.add(s.mesh);
      renderer.setRenderTarget(gameTarget);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      scene.remove(s.mesh);
      s.mesh.material.dispose(); tex.dispose();
      return this.gamePixel(x, y);
    },
    /** Combat isolé ; état courant pour la vérification. */
    openBattle,
    /** La partie : état, monstres vivants de l'étage (gardien : index −1), transition, écran de fin affiché. */
    partie: game,
    /** Met `piece` au sac, comme un butin. */
    gain(piece) { grant(game, [piece]); bag.mark(); },
    get run() { return game.run; },
    get paused() { return !!adventure?.paused; },
    /** Le camp : à l'écran ou non, étage chargé derrière. */
    get atCamp() { return atCamp; },
    get floorLoaded() { return !!adventure; },
    get forgeOpen() { return forge.open; },
    get monsters() {
      return living(game).map(({ index, id, ai, encounter }) => {
        const c = gridToScreen(ai.gx, ai.gy), view = adventure.creatures.pool.get(id)?.views.get(index);
        return {
          index, id, gx: ai.gx, gy: ai.gy, mode: ai.mode, anim: ai.anim, dir: ai.dir, calm: ai.calm, patrol: ai.patrol, group: encounter.foes.map(f => f.id),
          awake: adventure.creatures.awake(id), shown: view?.shown ?? 0, drawn: view?.sprite.mesh.visible ?? false,
          screen: { x: c.x - cam.px, y: c.y - cam.py }, glow: (view?.glow ?? []).map(p => ({ x: p.x - cam.px, y: p.y - cam.py })),
        };
      });
    },
    /** Planches d'exploration de monstres sur le GPU. */
    get sheets() { return adventure.creatures.pool.loaded; },
    get transition() { return transition.debug; },
    pauseTransition(on) { transition.paused = on; },
    get endScreen() { return screens.screen; },
    get battle() { return battle.debug; },
    get combat() { return battle.combat; },
    battleLuminance: () => battle.luminance,
    battleBoxes: () => battle.boxes,
    /** Textures vivantes sur le GPU (Three.js). */
    get gpuTextures() { return renderer.info.memory.textures; },
    /** Géométries vivantes sur le GPU (Three.js). */
    get gpuGeometries() { return renderer.info.memory.geometries; },
    get ready() { return launchScreen.hidden; },
  };

  // `#combat=ghoul,skeleton` (test) : combat isolé, hors de la partie (ids ; `elite`/`boss` déduits des règles) ;
  // avec `#etage=N`, à cet étage-là.
  const direct = /(?:^#|&)combat=([^&]*)/.exec(location.hash);
  if (direct) {
    const foes = decodeURIComponent(direct[1]).split(',').filter(Boolean);
    openBattle({ foes, floorIndex: game.floorIndex, auto: /(?:^#|&)auto(?:&|$)/.test(location.hash) ? {} : null, seed: hashNumber('graine') ?? 7 })
      .then(r => { window.__essai.battleResult = r; }, err => { console.error(err); showNotice(`Combat impossible : ${err.message}`); });
  }
}

main().catch(err => { console.error(err); page.failed(err.message); });
