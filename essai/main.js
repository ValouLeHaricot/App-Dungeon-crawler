// Page d'essai : une salle isométrique plus grande que l'écran, le héros en calques, lumière de torches.
// Tout est rendu dans une image en pixels de jeu (pixels fins, ruling R26) qui remplit tout l'écran à un
// facteur entier (R37 : ≈ 393 × 852 au facteur 3 sur iPhone 15). Sol et objets en case de 160 × 80, murs
// hauts de 2,2 × le héros (R35) ; un décor qui passe devant le héros devient translucide. La caméra suit
// le héros (R28) ; il marche au joystick virtuel, au pouce (R29).
import * as THREE from 'three';
import {
  TILE, GAME, gridToScreen, gameViewport, drawOrder, topLeftFor, litFlames,
  flameOverride, stickInput, stickDirection, gridDirection, moveWithCollision, followCamera,
} from './iso.js';
import { HeroLayers } from './hero.js';
import {
  DK, MAX_LIGHTS, loadJSON, loadTexture, Sprite, placeDecor, makeLightUniforms, makePost, torchFlicker, lightFlames,
} from './rendu.js';
import { makeBattleScreen } from './combat/scene.js';
import { Transition } from './combat/transition.js';
import { LevelScreens } from './combat/niveau-ui.js';
import {
  DESCENTE, newRun, nextEncounter, winBattle, loseBattle, chooseSkill, offerFor, isComplete,
} from './combat/descente.js';
import { stepMonster, spawnFarFrom, roomMonsterOf, AtlasSlot } from './monstre.js';
import { heroStats } from './regles/regles.js';
import { profileFor } from './regles/equipement.js';
import { makeRng } from './regles/util.js';
import { textureBytes, megabytes, MAX_TEXTURE_SIDE } from './memoire.js';
import { unlockOn } from './sons/audio.js';

const K = 2;                                        // pixels de jeu par pixel « gros » (constantes du héros)
const UI_TOP = 2 / 3;                               // bandeau de commandes : tiers bas de la zone sûre
const CONF = { decor: 'decor/', hero: 'hero/' };

// Centre de la case (0, 0) en coordonnées du monde (pixels de jeu) ; la caméra fait le reste.
const ORIGIN = { x: 0, y: 0 };
const ROOM = 6;
// Héros : où la caméra le garde à l'écran (fraction de la fenêtre de jeu, au-dessus des commandes).
const HERO_ON_SCREEN = { x: 0.5, y: 0.42 };
// Joystick (pixels CSS) : zone morte, rayon de vitesse max ; vitesse max en cases par seconde ; zone
// où le pouce peut se poser (fraction basse de l'écran).
const STICK = { dead: 10, max: 60, zone: 0.6 };
// Mêmes vitesse et rayon à l'écran qu'avec la case de 144 (1,3 et 0,22 case), quelle que soit la case.
const SPEED = 1.3 * 144 / TILE.w;                   // ≈ 1,17 case/s (case 160)
const HERO_RADIUS = 0.22 * 144 / TILE.w;            // ≈ 0,2 case
// Décor qui passe devant le héros (R35) : opacité, et boîte du héros autour de ses pieds (pixels de
// jeu : demi-largeur, hauteur) pour savoir s'il est caché.
const SEE_THROUGH = 0.45;
const HERO_BOX = { half: 26, h: 112 };
// Monstre de la salle (tâche 7) : patrouille entre deux cases du côté droit, derrière le pilier (4, 3)
// vu du départ du chevalier ; le suivant de la descente reste calme un moment après son apparition.
const PATROL = [{ gx: 5, gy: 3.5 }, { gx: 5, gy: 5 }];
const START = { gx: 2, gy: 2 };
const SPAWN_CALM = 2.5;           // s
const RETRY_MS = 4000;            // planche du monstre suivant pas chargée : nouvel essai (ms)
const GLOW_RADIUS = 2.5;          // yeux de la goule : pixels émissifs autour de chaque point (comme en combat)

// Pièces de décor utilisées par la salle. Leur placement (`place`), leur ancre et leurs flammes
// cuites (`lights`, ruling R18) sont des données de l'index du décor (convention : iso.js).
const DECOR_NAMES = [
  'sol_dalles_a', 'sol_dalles_b', 'mur_arriere_coin', 'arche_grille', 'mur_avant_ruine',
  'mur_arriere_droit_c', 'mur_arriere_droit', 'mur_arriere_droit_b',
  'pilier', 'coffre', 'tonneau', 'squelette_sol',
];

// --- chargement ------------------------------------------------------------------------------
async function loadAssets() {
  const [decorIndex, heroIndex] = await Promise.all([loadJSON(`${CONF.decor}index.json`), loadJSON(`${CONF.hero}index.json`)]);
  const decor = {};
  await Promise.all(DECOR_NAMES.map(async name => {
    if (!decorIndex[name]) throw new Error(`pièce de décor « ${name} » absente de ${CONF.decor}index.json`);
    decor[name] = { meta: decorIndex[name], texture: await loadTexture(`${CONF.decor}${name}.png`) };
  }));
  // Héros : seul le corps est chargé ici ; les pièces le sont quand elles sont portées (R32).
  const corps = await loadHeroLayer('corps');
  return { decor, corps, calques: heroIndex.calques };
}

async function loadHeroLayer(name) {
  const [meta, texture] = await Promise.all([loadJSON(`${CONF.hero}${name}.json`), loadTexture(`${CONF.hero}${name}.png`, false)]);
  const { width, height } = texture.image;
  if (Math.max(width, height) > MAX_TEXTURE_SIDE) {
    console.warn(`${name} : ${width} × ${height} px dépasse ${MAX_TEXTURE_SIDE} px (taille de texture garantie, R32)`);
  }
  return { meta, texture };
}

// --- scène -----------------------------------------------------------------------------------
function tileCenter(gx, gy) {
  const s = gridToScreen(gx, gy);
  return { x: ORIGIN.x + s.x, y: ORIGIN.y + s.y };
}

// Salle 6 × 6 : murs arrière droit (cases (g, 0)) et gauche (miroir, cases (0, g)) sur toute la
// longueur, case du coin comprise (sinon un vide entre le coin et le premier mur, R30), le coin par-dessus
// leur raccord ; l'arche dans le mur droit, une torche par mur (variantes à torche cuite, ruling R20 ; le
// mur sans torche ailleurs), murs bas en ruine sur une partie des arêtes avant.
const BACK_RIGHT = ['mur_arriere_droit_c', 'mur_arriere_droit_c', 'arche_grille', 'mur_arriere_droit', 'mur_arriere_droit_c', 'mur_arriere_droit_c'];
const BACK_LEFT = ['mur_arriere_droit_c', 'mur_arriere_droit_c', 'mur_arriere_droit_c', 'mur_arriere_droit_b', 'mur_arriere_droit_c', 'mur_arriere_droit_c'];
const FRONT_LEFT = [0, 1, 4];     // cases (g, ROOM − 1)
const FRONT_RIGHT = [0, 2, 3, 5]; // cases (ROOM − 1, g), miroir
const PROPS = [['tonneau', 0, 2], ['coffre', 2, 0], ['pilier', 5, 0], ['pilier', 4, 3]];

function buildRoom(decor, scene, lightUniforms) {
  const groups = { floor: [], back: [], inside: [], front: [] };
  const blocked = new Map();
  const flames = [];
  const add = (group, name, gx, gy, layer = 0, flip = false) => {
    const { sprite, flames: lit } = placeDecor(decor[name], name, tileCenter(gx, gy), lightUniforms, flip);
    scene.add(sprite.mesh);
    groups[group].push({ gx, gy, layer, sprite, name, flip });
    flames.push(...lit);   // flamme cuite → lumière de la salle (centre du pixel de flamme, en pixels de jeu)
    return sprite;
  };

  for (let gx = 0; gx < ROOM; gx++) {
    for (let gy = 0; gy < ROOM; gy++) {
      add('floor', (gx * 7 + gy * 13) % 3 === 0 ? 'sol_dalles_b' : 'sol_dalles_a', gx, gy);
    }
  }
  add('floor', 'squelette_sol', 1, 4, 1);

  for (let g = 0; g < ROOM; g++) {
    add('back', BACK_RIGHT[g], g, 0);
    add('back', BACK_LEFT[g], 0, g, 0, true);          // mur arrière gauche = miroir
  }
  add('back', 'mur_arriere_coin', 0, 0, 1);            // par-dessus le raccord des deux murs
  for (const [name, gx, gy] of PROPS) {
    add('inside', name, gx, gy);
    blocked.set(`${gx},${gy}`, decor[name].meta.footprint ?? true);   // empreinte au sol (R36)
  }
  for (const g of FRONT_LEFT) add('front', 'mur_avant_ruine', g, ROOM - 1);
  for (const g of FRONT_RIGHT) add('front', 'mur_avant_ruine', ROOM - 1, g, 0, true);
  return { groups, blocked, flames };
}

// Case infranchissable : hors de la salle (case entière : les murs sont sur ses arêtes), ou objet
// (tonneau, coffre, pilier) : son empreinte au sol (demi-côté en cases, R36), voir moveWithCollision.
function blockedTile(blocked) {
  return (gx, gy) => (gx < 0 || gy < 0 || gx >= ROOM || gy >= ROOM) || (blocked.get(`${gx},${gy}`) ?? false);
}

// --- interface -------------------------------------------------------------------------------
const SLOT_LABELS = { casque: 'Casque', plastron: 'Plastron', epee: 'Épée', bouclier: 'Bouclier' };
const slotOf = name => name.split('_')[0];

function itemLabel(name, all) {
  const slot = slotOf(name);
  const base = SLOT_LABELS[slot] ?? slot.charAt(0).toUpperCase() + slot.slice(1);
  const suffix = name.slice(slot.length + 1);
  const sameSlot = all.filter(n => slotOf(n) === slot).length;
  return sameSlot > 1 && suffix ? `${base} ${suffix}` : base;
}

// R37 : le canvas couvre tout l'écran (encoche et barre d'accueil comprises), à la résolution exacte de
// l'écran (un pixel de canvas = un pixel physique : le navigateur ne rééchantillonne rien). La fenêtre de
// jeu (GAME, mise à jour en place) est l'écran divisé par le facteur entier `scale`, arrondie au pixel
// de jeu supérieur et centrée (décalage ≤ 0 : rien de noir autour). L'interface reste dans la zone sûre.
function layout(canvas, ui, renderer) {
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  const bw = Math.round(cw * dpr), bh = Math.round(ch * dpr);
  renderer.setPixelRatio(1);
  renderer.setSize(bw, bh, false);
  const { scale, w, h } = gameViewport(bw, bh);
  GAME.w = w; GAME.h = h;
  const pw = w * scale, ph = h * scale;
  const ox = Math.floor((bw - pw) / 2), oy = Math.floor((bh - ph) / 2);   // haut-gauche, pixels physiques
  const safe = ui.parentElement;
  const top = Math.round(safe.clientHeight * UI_TOP);
  Object.assign(ui.style, { left: '0px', top: `${top}px`, width: `${safe.clientWidth}px`, height: `${safe.clientHeight - top}px` });
  return { scale, dpr, ox, oy, pw, ph, bw, bh };
}

function showError(message) {
  showNotice(`Impossible de lancer l'essai : ${message}`);
}

// Message sans le préfixe d'échec (problème passager : on réessaie) ; `hideNotice(text)` ne l'efface que
// s'il est encore affiché (pas une erreur arrivée depuis).
function showNotice(text) {
  const el = document.getElementById('erreur');
  el.textContent = text;
  el.style.display = 'block';
}
function hideNotice(text) {
  const el = document.getElementById('erreur');
  if (el.textContent === text) el.style.display = 'none';
}

// --- programme -------------------------------------------------------------------------------
async function main() {
  const canvas = document.getElementById('jeu');
  const ui = document.getElementById('ui');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL 2 indisponible sur cet appareil');
  // Contexte WebGL perdu (iPhone : mémoire reprise par le système, appli longtemps en arrière-plan) : les
  // planches ont quitté le GPU, on ne les renvoie pas une à une ; un toucher recharge la page.
  const reload = document.getElementById('recharger');
  reload.addEventListener('click', () => location.reload());
  canvas.addEventListener('webglcontextlost', () => { reload.hidden = false; });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // couleurs de la palette telles quelles
  renderer.setClearColor(0x000000, 1);
  // Test (`#fond=test`) : fond magenta au lieu du noir, pour vérifier qu'aucune bande hors de la fenêtre
  // de jeu ne reste à l'écran (R37).
  if (/(?:^#|&)fond=test/.test(location.hash)) renderer.setClearColor(0xff00ff, 1);

  const { decor, corps, calques } = await loadAssets();

  const lightUniforms = makeLightUniforms();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, GAME.w, 0, -GAME.h, -10, 10);
  const gameTarget = new THREE.WebGLRenderTarget(GAME.w, GAME.h, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: false,
  });
  const room = buildRoom(decor, scene, lightUniforms);
  // Flammes qui éclairent : bornées au nombre de lumières du shader (une est au héros) ; `#flammes=N`
  // (test) les remplace par N copies des vraies, réparties dans la salle.
  const forced = flameOverride(location.hash);
  if (forced !== null) {
    const src = room.flames.length ? room.flames : [tileCenter(0, 0)];
    room.flames = Array.from({ length: forced }, (_, i) => {
      const c = tileCenter(i % ROOM, Math.floor(i / ROOM) % ROOM);
      return { x: c.x, y: c.y - 20 * DK, ...(i < src.length ? src[i] : {}) };
    });
  }
  const lit = litFlames(room.flames, MAX_LIGHTS);
  if (lit.dropped) console.warn(`${lit.dropped} flamme(s) sans lumière (au plus ${MAX_LIGHTS - 1})`);
  const flames = lit.kept;

  const hero = new HeroLayers(renderer, corps, { names: calques, load: loadHeroLayer });
  const heroSprite = new Sprite(hero.texture, hero.cell.w, hero.cell.h, lightUniforms);
  scene.add(heroSprite.mesh);
  const player = { ...START, dir: 0, action: 'idle' };
  let monster = null;     // monstre de la salle (tâche 7) : { sheet, ai }
  let paused = false;     // rencontre en cours : salle figée, commandes cachées
  const free = blockedTile(room.blocked);
  const heroScreen = () => tileCenter(player.gx, player.gy);
  const camTarget = () => {
    const h = heroScreen();
    return { x: h.x - GAME.w * HERO_ON_SCREEN.x, y: h.y - GAME.h * HERO_ON_SCREEN.y };
  };
  let cam = { ...camTarget(), px: 0, py: 0 };
  cam = followCamera(cam, camTarget(), 1);

  const { mesh: post, scene: postScene } = makePost(gameTarget, GAME);

  // Équipement : un bouton par pièce, groupés par emplacement ; une seule pièce par emplacement
  // (casque_1 / casque_2…), toucher la pièce portée l'enlève. Tenue de départ : celle du fragment
  // d'URL (`#tenue=casque_1,epee_1`), sinon la première pièce de chaque emplacement.
  const items = hero.items;
  const fromHash = /(?:^#|&)tenue=([^&]*)/.exec(location.hash);
  let worn = fromHash ? decodeURIComponent(fromHash[1]).split(',').filter(n => items.includes(n)) : [];
  if (!fromHash) for (const name of items) if (!worn.some(w => slotOf(w) === slotOf(name))) worn.push(name);
  const buttons = new Map();
  const bar = document.getElementById('equipement');
  const slotGroups = new Map();
  for (const name of items) {
    if (!slotGroups.has(slotOf(name))) {
      const g = document.createElement('span');
      g.className = 'emplacement';
      g.setAttribute('role', 'group');
      g.setAttribute('aria-label', SLOT_LABELS[slotOf(name)] ?? slotOf(name));
      (slotOf(name) === 'epee' || slotOf(name) === 'bouclier' ? document.getElementById('armes') : bar).append(g);
      slotGroups.set(slotOf(name), g);
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = itemLabel(name, items);
    b.addEventListener('click', () => {
      worn = worn.includes(name) ? worn.filter(n => n !== name)
        : [...worn.filter(n => slotOf(n) !== slotOf(name)), name];
      applyWorn();
    });
    slotGroups.get(slotOf(name)).append(b);
    buttons.set(name, b);
  }
  // Le bouton suit le choix tout de suite ; le héros change dès que les pièces sont chargées et
  // envoyées au GPU (la tenue précédente reste affichée d'ici là).
  function applyWorn() {
    for (const [name, b] of buttons) b.setAttribute('aria-pressed', String(worn.includes(name)));
    return hero.setWorn(worn).then(done => { if (done) showDebug(); return done; }, err => {
      console.error(err);
      showError(`équipement : ${err.message}`);
      return false;
    });
  }

  // Attaque au premier contact du doigt (pointerdown) : un `click` n'arrive pas quand un autre doigt
  // tient le joystick. `click` reste pour le clavier et l'accessibilité, ignoré juste après un contact.
  const attackButton = document.getElementById('attaque');
  let pressedAt = -Infinity;
  const attack = () => {
    player.action = 'attack';
    hero.play('attack', player.dir);
    hero.state.t = 0;
  };
  attackButton.addEventListener('pointerdown', () => { pressedAt = performance.now(); attack(); });
  attackButton.addEventListener('click', () => { if (performance.now() - pressedAt > 1000) attack(); });

  // Ligne de débogage : échelle, et mémoire GPU des textures (décor, calques du héros chargés, cibles
  // de rendu ; RGBA 8 bits, budget R32).
  const debug = document.getElementById('debug');
  const gpu = () => {
    const sizes = [
      ...Object.values(decor).map(d => ({ w: d.texture.image.width, h: d.texture.image.height })),
      ...hero.textureSizes, { w: GAME.w, h: GAME.h },
      ...(monster ? [monster.sheet.texture.image, monster.sheet.layers.cell].map(t => ({ w: t.width ?? t.w, h: t.height ?? t.h })) : []),
    ];
    return {
      bytes: sizes.reduce((s, t) => s + textureBytes(t.w, t.h), 0),
      maxSide: Math.max(...sizes.map(t => Math.max(t.w, t.h))),
      layers: Object.keys(hero.layers),
    };
  };
  let view;
  const showDebug = () => {
    debug.textContent = `échelle ×${view.scale} · dpr ${view.dpr} · ${GAME.w}×${GAME.h} · textures ${megabytes(gpu().bytes)} Mo`;
  };
  const transition = new Transition(document.getElementById('transition'), { speed: 1 / (+(/(?:^#|&)lent=(\d+)/.exec(location.hash)?.[1] ?? 1) || 1) });
  const relayout = () => {
    view = layout(canvas, ui, renderer);
    transition.layout(GAME.w, GAME.h, { x: view.ox / view.dpr, y: view.oy / view.dpr, w: view.pw / view.dpr, h: view.ph / view.dpr });
    // La fenêtre de jeu suit l'écran : image de jeu, caméra et post-traitement à la nouvelle taille.
    gameTarget.setSize(GAME.w, GAME.h);
    camera.right = GAME.w; camera.bottom = -GAME.h;
    camera.updateProjectionMatrix();
    post.material.uniforms.size.value.set(GAME.w, GAME.h);
    showDebug();
    return view;
  };
  relayout();
  await applyWorn();
  addEventListener('resize', relayout);

  // Joystick flottant (R29) : il naît là où le pouce se pose dans les 60 % bas de l'écran (hors
  // boutons : ils captent leurs propres touchers), suit le doigt et disparaît au relâcher.
  const stickEl = document.getElementById('joystick'), knob = stickEl.firstElementChild;
  const stick = { id: null, x0: 0, y0: 0, dx: 0, dy: 0 };
  const showStick = () => {
    const m = Math.min(Math.hypot(stick.dx, stick.dy), STICK.max), a = Math.atan2(stick.dy, stick.dx);
    Object.assign(stickEl.style, { display: 'block', left: `${stick.x0}px`, top: `${stick.y0}px` });
    knob.style.transform = `translate(${Math.cos(a) * m}px, ${Math.sin(a) * m}px)`;
  };
  const safe = ui.parentElement;
  safe.addEventListener('pointerdown', e => {
    retryMonster();
    if (stick.id !== null || e.target.closest('button') || battle.active) return;
    const r = safe.getBoundingClientRect();
    if (e.clientY - r.top < r.height * (1 - STICK.zone)) return;
    stick.id = e.pointerId;
    stick.x0 = e.clientX - r.left; stick.y0 = e.clientY - r.top; stick.dx = stick.dy = 0;
    safe.setPointerCapture(e.pointerId);
    showStick();
    e.preventDefault();
  });
  safe.addEventListener('pointermove', e => {
    if (e.pointerId !== stick.id) return;
    const r = safe.getBoundingClientRect();
    stick.dx = e.clientX - r.left - stick.x0; stick.dy = e.clientY - r.top - stick.y0;
    showStick();
  });
  const release = e => {
    if (e.pointerId !== stick.id) return;
    stick.id = null; stick.dx = stick.dy = 0;
    stickEl.style.display = 'none';
  };
  safe.addEventListener('pointerup', release);
  // Son débloqué dès le premier toucher de la salle (joystick compris), avant la première rencontre :
  // au pointerup / click (iPhone), et repris au toucher suivant après un passage en arrière-plan. La
  // couche de combat (#combat) est dans #safe : ses touchers remontent ici aussi.
  unlockOn(safe);
  safe.addEventListener('pointercancel', release);
  safe.addEventListener('lostpointercapture', release);

  // Braises qui montent des torches.
  const sparks = [];
  let clock = performance.now(), time = 0, flickerStep = -1, flicker = [];

  function step(dt) {
    time += dt;
    // Déplacement au joystick : direction de sprite la plus proche du doigt, marche dans cette
    // direction, vitesse selon l'écart ; l'attaque en cours se termine d'abord. Rencontre en cours
    // (transition, combat) : la salle est figée.
    if (player.action === 'attack' && hero.finished) player.action = 'idle';
    if (paused) player.action = 'idle';
    else if (player.action !== 'attack') {
      const input = stickInput(stick.dx, stick.dy, STICK.dead, STICK.max);
      if (input.amount > 0) {
        player.dir = stickDirection(input.x, input.y);
        const g = gridDirection(player.dir), d = SPEED * input.amount * dt;
        Object.assign(player, moveWithCollision(player, { gx: g.gx * d, gy: g.gy * d }, free, HERO_RADIUS));
        player.action = 'walk';
      } else {
        player.action = 'idle';
      }
    }
    cam = followCamera(cam, camTarget(), dt);
    hero.play(player.action, player.dir);
    hero.update(dt);
    if (monster) {
      if (!paused) {
        monster.ai = stepMonster(monster.ai, player, dt, free);
        if (monster.ai.contact) encounter();
      }
      monster.sheet.layers.play(monster.ai.anim, monster.ai.dir);
      monster.sheet.layers.update(dt);
    }

    // Scintillement des torches, à 12 pas par seconde comme les animations.
    const s = Math.floor(time * 12);
    if (s !== flickerStep) {
      flickerStep = s;
      flicker = torchFlicker(s, flames.length);
    }
    const lights = lightUniforms.lights.value, colors = lightUniforms.lightColors.value;
    lightFlames(flames, flicker, lightUniforms, post.material.uniforms.glows.value, (x, y) => ({ x: x - cam.px, y: y - cam.py }));
    const feet = tileCenter(player.gx, player.gy);
    const k = flames.length;
    lights[k].set(feet.x, feet.y - 16 * K, 60 * K, 1.5 * (0.9 + 0.1 * (flicker[0] ?? 1)));   // lumière qui suit le héros
    colors[k].setRGB(1.0, 0.68, 0.38);

    // Braises.
    if (room.flames.length && Math.random() < dt * 7) {
      const f = room.flames[Math.floor(Math.random() * room.flames.length)];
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

  function render() {
    hero.draw();
    // Héros : pixel d'ancre (le sol sous ses pieds) sur sa position, arrondie au pixel de jeu.
    const at = topLeftFor(tileCenter(player.gx, player.gy), hero.anchor, hero.cell.w);
    heroSprite.moveTo(at.x, at.y);
    // Caméra au pixel de jeu entier.
    camera.position.set(cam.px, -cam.py, 0);
    // Ordre du peintre : sol, murs du fond, intérieur (héros compris), mur avant.
    let order = 0;
    const heroItem = { gx: player.gx, gy: player.gy, layer: 0, sprite: heroSprite };
    const actors = [heroItem];
    if (monster) actors.push(drawMonster());
    for (const group of ['floor', 'back', 'inside', 'front']) {
      const list = group === 'inside' ? [...room.groups.inside, ...actors] : room.groups[group];
      for (const it of drawOrder(list)) it.sprite.mesh.renderOrder = order++;
    }
    // Décor dessiné après le héros (donc devant lui) dont l'image recouvre sa silhouette : translucide.
    const feet = tileCenter(player.gx, player.gy);
    const box = { x0: feet.x - HERO_BOX.half, x1: feet.x + HERO_BOX.half, y0: feet.y - HERO_BOX.h, y1: feet.y };
    for (const group of ['back', 'inside', 'front']) {
      for (const it of room.groups[group]) {
        const s = it.sprite;
        const covers = s.mesh.renderOrder > heroSprite.mesh.renderOrder
          && s.x < box.x1 && s.x + s.w > box.x0 && s.y < box.y1 && s.y + s.h > box.y0;
        s.opacity = covers ? SEE_THROUGH : 1;
      }
    }
    renderer.setRenderTarget(gameTarget);
    renderer.clear();
    renderer.render(scene, camera);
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
  // coupé, et les planches d'exploration du héros quittent le GPU (budget R32 : seules la tenue de
  // combat et les créatures y sont) ; elles y reviennent à la sortie.
  const battleLayer = document.getElementById('combat');
  const battle = makeBattleScreen({ renderer, gameTarget, decor, layer: battleLayer, view: () => view, present });
  // De la mise en place à la fermeture, la salle n'est pas dessinée (elle renverrait au GPU les planches
  // qui viennent d'en sortir).
  let inBattle = false;
  async function openBattle(opts) {
    ui.hidden = true;
    release({ pointerId: stick.id });
    inBattle = true;
    // Pièce de tenue encore en chargement : elle arrive (et part au GPU) avant le combat, pas pendant.
    await Promise.allSettled(hero.loading.values());
    for (const l of Object.values(hero.layers)) l.texture.dispose();
    try {
      return await battle.openBattle({ worn, ...opts });
    } finally {
      for (const l of Object.values(hero.layers)) renderer.initTexture(l.texture);
      inBattle = false;
      ui.hidden = paused;
    }
  }

  // --- monstre de la salle et descente (tâche 7) -------------------------------------------------
  // Une seule planche d'exploration de monstre à la fois (ruling C13) ; elle quitte le GPU avant que
  // l'écran de combat charge les siennes (budget de 120 Mo pendant la transition).
  const noMonster = /(?:^#|&)sans-monstre(?:&|$)/.test(location.hash);
  // `auto` : gestes parfaits ; `auto=mal` : gestes toujours faux (défaite).
  const autoHash = /(?:^#|&)auto(=mal)?(?:&|$)/.exec(location.hash);
  const autoFights = autoHash ? (autoHash[1] ? { wrong: true } : {}) : null;
  const seedHash = /(?:^#|&)graine=(\d+)/.exec(location.hash);
  const rng = makeRng(seedHash ? +seedHash[1] : Date.now() % 1e9);
  const maxHpNow = () => heroStats(profileFor(worn), run.skills).maxHp;
  let run = newRun(heroStats(profileFor(worn), {}).maxHp);
  // Test : `#pv=N` commence la descente avec N PV (vie gardée d'un combat à l'autre vérifiable).
  const hpHash = /(?:^#|&)pv=(\d+)/.exec(location.hash);
  if (hpHash) run = { ...run, hp: Math.min(run.maxHp, Math.max(1, +hpHash[1])) };
  let reveal = false;     // écran couvert jusqu'à l'ouverture du combat
  const screens = new LevelScreens(document.getElementById('niveau'));

  async function loadMonsterSheet(id) {
    const base = `monstres/${id}/exploration/`;
    const [meta, texture] = await Promise.all([loadJSON(`${base}corps.json`), loadTexture(`${base}corps.png`, false)]);
    const layers = new HeroLayers(renderer, { meta, texture }, { names: ['corps'], load: () => Promise.reject(new Error('une seule planche')) });
    const sprite = new Sprite(layers.texture, layers.cell.w, layers.cell.h, lightUniforms);
    return { id, texture, layers, sprite };
  }
  function disposeMonsterSheet(sheet) {
    scene.remove(sheet.sprite.mesh);
    sheet.sprite.mesh.material.dispose();
    sheet.layers.dispose();             // planche (sheet.texture), cible, matériau et rectangle
  }
  const monsterSlot = new AtlasSlot(loadMonsterSheet, disposeMonsterSheet);

  /** Pose dans la salle la créature du combat `enc` (ou aucune), loin du chevalier. */
  async function showMonster(enc, calm = 0) {
    monster = null;
    const id = noMonster ? null : roomMonsterOf(enc);
    if (!id) { monsterSlot.unload(); return; }
    const sheet = await monsterSlot.load(id);
    if (!sheet) return;
    scene.add(sheet.sprite.mesh);
    monster = { sheet, ai: spawnFarFrom(PATROL, player, calm) };
  }

  // Planche du monstre suivant pas chargée (réseau coupé…) : la salle reprend sans lui, et on réessaie
  // au prochain toucher de la salle ou dans RETRY_MS — sans lui, la descente ne pourrait pas continuer.
  let monsterRetry = null;    // { enc, calm, timer, notice }
  async function placeMonster(enc, calm = 0) {
    try {
      await showMonster(enc, calm);
      if (monsterRetry) hideNotice(monsterRetry.notice);
      monsterRetry = null;
    } catch (err) {
      console.error(err);
      clearTimeout(monsterRetry?.timer);
      const notice = `Le monstre suivant n'a pas pu être chargé (${err.message}). Touchez l'écran pour réessayer.`;
      showNotice(notice);
      monsterRetry = { enc, calm, notice, timer: setTimeout(retryMonster, RETRY_MS) };
    }
  }
  function retryMonster() {
    if (!monsterRetry || monsterRetry.busy) return;
    clearTimeout(monsterRetry.timer);
    if (paused) { monsterRetry.timer = setTimeout(retryMonster, RETRY_MS); return; }   // salle couverte
    monsterRetry.busy = true;
    void placeMonster(monsterRetry.enc, monsterRetry.calm);
  }

  function drawMonster() {
    const { sheet, ai } = monster, { layers, sprite } = sheet;
    layers.draw();
    const a = layers.meta.anims[layers.state.name];
    const glow = a.glow?.[layers.state.dir]?.[layers.frame] ?? [];
    sprite.mesh.material.uniforms.spots.value.forEach((v, i) => (glow[i] ? v.set(glow[i][0] + 0.5, glow[i][1] + 0.5, GLOW_RADIUS) : v.set(0, 0, 0)));
    const at = topLeftFor(tileCenter(ai.gx, ai.gy), layers.anchor, layers.cell.w);
    sprite.moveTo(at.x, at.y);
    monster.glowAt = glow.map(([x, y]) => ({ x: sprite.x + x - cam.px, y: sprite.y + y - cam.py }));
    return { gx: ai.gx, gy: ai.gy, layer: 0, sprite };
  }

  /** Contact : la salle se fige, flash et volet, puis le combat. */
  async function encounter() {
    if (paused) return;
    paused = true;
    ui.hidden = true;
    release({ pointerId: stick.id });
    monster.ai = { ...monster.ai, anim: 'idle' };
    await transition.play('enter');
    await fight();
  }

  /** Combat suivant de la descente, puis retour à la salle (volet qui se retire). */
  async function fight() {
    const enc = nextEncounter(run);
    const maxHp = maxHpNow();
    monster = null;
    monsterSlot.unload();
    reveal = transition.active;
    const exit = async r => {
      if (r.won) {
        const w = winBattle(run, r, maxHp);
        run = w.state;
        await screens.victory({ xp: r.xp, gold: r.gold, totalGold: run.gold, regen: w.regen, level: run.level, xpNow: run.xp });
        for (let i = w.levelsGained - 1; i >= 0; i--) {
          const offer = offerFor(run, rng);
          if (!offer.length) break;
          run = chooseSkill(run, await screens.chooseSkill({ level: run.level - i, offer, skills: run.skills }));
        }
        if (isComplete(run)) {
          await screens.complete({ level: run.level, gold: run.gold });
          run = newRun(maxHpNow(), run.gold);
        }
      } else {
        await screens.death({ level: run.level, fight: enc.index + 1, total: DESCENTE.length });
        run = loseBattle(run, maxHpNow());
      }
      await transition.play('cover');
    };
    try {
      await openBattle({
        foes: enc.foes, floorIndex: enc.floorIndex, auto: autoFights, seed: rng.int(1, 1e9), exit,
        hero: { hp: Math.min(run.hp, maxHp), skills: run.skills },
      });
    } catch (err) {
      console.error(err);
      showError(`combat : ${err.message}`);
      await transition.play('cover');
    }
    reveal = false;
    // Retour au départ après chaque combat (victoire ou mort) : le monstre suivant apparaît hors de vue,
    // derrière le pilier, et on a le temps de changer d'équipement.
    Object.assign(player, START, { dir: 0, action: 'idle' });
    try {
      await placeMonster(nextEncounter(run), SPAWN_CALM);
    } finally {
      await transition.play('uncover');
      // La salle reprend une fois découverte (le calme du monstre suivant ne court qu'à partir d'ici).
      paused = false;
      ui.hidden = false;
    }
  }

  let frames = 0;   // images affichées (la vérification s'assure que la page s'anime)
  function frame(now) {
    // L'horodatage de requestAnimationFrame est le début de l'image : il peut précéder `clock` (pris
    // juste avant) ; un dt négatif ferait reculer l'animation avant sa première image.
    const dt = Math.min(0.1, Math.max(0, (now - clock) / 1000));
    clock = now;
    if (battle.active) {
      battle.frame(dt);
      // Volet fermé pendant la mise en place : le combat apparaît dès qu'il est ouvert.
      if (reveal && !transition.debug.running) { transition.clear(); reveal = false; }
    } else if (!inBattle) {
      step(dt);
      render();
    }
    transition.update(dt);
    frames++;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Entrées de test (spec 6.8) : `#combat=3` lance directement le combat n° 3 de la descente (écrans de
  // fin, retour à la salle et suite de la descente compris) ; `#combat=ghoul,skeleton` ouvre un combat
  // isolé (ids de monstres, `elite`/`boss` déduits des règles ; tâche 6), sans descente ; `#etape=5` :
  // descente commencée au combat n° 5, son monstre dans la salle. `&auto` : gestes parfaits joués par le
  // moteur (aussi pour les combats lancés depuis la salle) ; `&graine=N`.
  const direct = /(?:^#|&)combat=([^&]*)/.exec(location.hash);
  const stage = /(?:^#|&)etape=(\d+)/.exec(location.hash);
  if (stage && +stage[1] < DESCENTE.length) run = { ...run, index: +stage[1] };
  if (direct && /^\d+$/.test(direct[1]) && +direct[1] < DESCENTE.length) {
    run = { ...run, index: +direct[1] };
    paused = true;
    ui.hidden = true;
    void fight();
  } else {
    await placeMonster(nextEncounter(run));
  }
  // Accès pour la vérification automatique (capture headless) : pose figée, test casque/corps.
  window.__essai = {
    get view() { return view; },
    hero, player, game: GAME, origin: ORIGIN, heroRadius: HERO_RADIUS,
    tileCenter, tile: TILE,
    get camera() { return { x: cam.px, y: cam.py }; },
    /** Position du héros à l'écran (pixels de jeu de la fenêtre). */
    heroOnScreen() { const h = heroScreen(); return { x: h.x - cam.px, y: h.y - cam.py }; },
    get stickVisible() { return stickEl.style.display === 'block'; },
    /** Pièces de décor posées (nom, coin haut-gauche en pixels du monde, miroir), par groupe. */
    get placed() {
      return Object.fromEntries(Object.entries(room.groups).map(([g, list]) =>
        [g, list.map(it => ({ name: it.name, gx: it.gx, gy: it.gy, x: it.sprite.x, y: it.sprite.y, flip: it.flip }))]));
    },
    /** Décor dessiné devant le héros qui recouvre sa silhouette (groupe, case, opacité) ; les murs du
     *  fond n'y figurent jamais (ils sont dessinés avant lui). */
    get occluders() {
      const out = [];
      for (const group of ['back', 'inside', 'front']) {
        for (const it of room.groups[group]) {
          if (it.sprite.mesh.renderOrder > heroSprite.mesh.renderOrder && it.sprite.opacity < 1) {
            out.push({ group, gx: it.gx, gy: it.gy, opacity: it.sprite.opacity });
          }
        }
      }
      return out;
    },

    /** Porte `names` ; résout une fois la tenue affichée. */
    setWorn(names) { worn = names; return applyWorn(); },
    /** Mémoire GPU des textures : octets, plus grand côté, calques du héros chargés. */
    get gpu() { return gpu(); },
    /** Part d'une pièce seule qui reste visible une fois composée avec le corps (image `frame`, direction `dir`). */
    async layerCoverage(item, dir, frame = 0) {
      const { w, h } = hero.cell;
      const saved = { ...hero.state };
      await hero.setWorn([...worn.filter(n => slotOf(n) !== slotOf(item)), item]);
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
      for (let i = 0; i < alone.length; i += 4) {
        if (!alone[i + 3]) continue;
        total++;
        if (alone[i] === both[i] && alone[i + 1] === both[i + 1] && alone[i + 2] === both[i + 2]) kept++;
      }
      hero.state = saved;
      await applyWorn();
      return { total, kept, ratio: total ? kept / total : 0 };
    },
    /** Flammes des torches (pixels de jeu) et couleur d'un pixel de l'image de jeu (y vers le bas). */
    /** Nombre d'images affichées depuis le chargement. */
    get frames() { return frames; },
    flameCount: room.flames.length,
    /** Flammes en pixels de la fenêtre de jeu (caméra courante). */
    get flames() { return room.flames.map(f => ({ x: Math.floor(f.x - cam.px), y: Math.floor(f.y - cam.py) })); },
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
    /** Combat : ouvre (tâche 7 : depuis la salle) ; état courant pour la vérification. */
    openBattle,
    /** Descente (tâche 7) : état, monstre de la salle, transition, écran de fin affiché. */
    get run() { return run; },
    get paused() { return paused; },
    get monster() {
      if (!monster) return null;
      const { ai, sheet } = monster, c = tileCenter(ai.gx, ai.gy);
      return {
        id: sheet.id, gx: ai.gx, gy: ai.gy, mode: ai.mode, anim: ai.anim, dir: ai.dir, calm: ai.calm,
        screen: { x: c.x - cam.px, y: c.y - cam.py }, glow: monster.glowAt ?? [],   // yeux (pixels de la fenêtre de jeu)
      };
    },
    get transition() { return transition.debug; },
    pauseTransition(on) { transition.paused = on; },
    get endScreen() { return screens.screen; },
    get battle() { return battle.debug; },
    get combat() { return battle.combat; },
    battleLuminance: () => battle.luminance,
    /** Textures vivantes sur le GPU (Three.js). */
    get gpuTextures() { return renderer.info.memory.textures; },
    /** Géométries vivantes sur le GPU (Three.js). */
    get gpuGeometries() { return renderer.info.memory.geometries; },
    ready: true,
  };

  if (direct && !/^\d+$/.test(direct[1])) {
    const foes = decodeURIComponent(direct[1]).split(',').filter(Boolean);
    const seed = /(?:^#|&)graine=(\d+)/.exec(location.hash);
    openBattle({ foes, auto: /(?:^#|&)auto(?:&|$)/.test(location.hash) ? {} : null, seed: seed ? +seed[1] : 7 })
      .then(r => { window.__essai.battleResult = r; }, err => { console.error(err); showError(`combat : ${err.message}`); });
  }
}

main().catch(err => { console.error(err); showError(err.message); });
