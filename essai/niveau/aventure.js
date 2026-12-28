// Le fil de la partie dans la page : étage courant (décor, collisions, monstres), rencontres, combats et
// leurs écrans de fin, escalier, changement d'étage, mort, fin. Les règles sont dans partie.js ; main.js
// garde le chevalier, la caméra, les commandes et le dessin.
import { buildFloor, collision } from './rendu-etage.js';
import { Creatures, creatureSizes } from './creatures.js';
import {
  enterFloor, onVictory, onDefeat, onKingFallen, stairsOpen, isOver, toCamp, snapshot, living, foeAt, settle, calmDown, statsOf,
  nearbyTypes, opponentsOf, AtlasBudget, GUARD, SPAWN_CALM, FLOOR_COUNT,
} from './partie.js';
import { takeLoot } from './butin.js';
import { stepMonster, sees } from '../monstre.js';
import { gridDirection } from '../iso.js';
import { prefetch } from '../chargement.js';
import { offerFor, chooseSkill } from '../combat/descente.js';
import { sfx } from '../sons/audio.js';

const RETRY_MS = 4000;            // planche de monstre pas chargée : nouvel essai (ms)
const COVER_MS = 3000;            // écran couvert : attente des planches, au plus (ms)
const NOTICE_MS = 5000;           // « Le combat n'a pas pu s'ouvrir » : ms après le retour à l'étage
const TOUCH = 0.06;               // cases : le chevalier touche l'escalier à cette distance de son bord au plus
const REACH = 0.15;               // cases : et ouvre un coffre vers lequel il marche, à celle-ci

const tile = v => Math.floor(v + 0.5);

export class Adventure {
  /**
   * `game` (partie.js) ; `player` : { gx, gy, dir, action } du chevalier, `radius` son rayon ; `rng` : tirages des combats ;
   * `auto` : gestes joués par le moteur (test) ; `noMonsters` : étages sans monstres (test).
   * `page` : ce que main.js fournit —
   *   openBattle(opts) (libère d'abord les planches d'exploration : budget de 120 Mo), transition, screens (LevelScreens), freeze(oui) (commandes cachées ou rendues),
   *   arrive() (chevalier à l'entrée, caméra posée), floorBuilt() (nouvel étage en place), wornChanged() → Promise,
   *   fightLikely() (un monstre se lance à la poursuite du chevalier, ou le touche), otherBytes() (GPU hors monstres), onScreen(gx, gy) (un monstre là serait tout entier à l'écran), notice(texte),
   *   hideNotice(texte), hint(texte), save(sauvegarde) (à écrire : début d'étage, victoire, mort, butin), camp() → Promise (écran couvert : le camp à la place de l'étage), gained(butin) (takeLoot : pièce ou or qui vient d'être gagné), found(butin) (l'annoncer).
   */
  constructor({ game, renderer, scene, lightUniforms, decor, sheets, player, radius, rng, auto = null, noMonsters = false, page }) {
    Object.assign(this, { game, scene, lightUniforms, decor, player, radius, rng, auto, noMonsters, page });
    this.budget = new AtlasBudget(creatureSizes(sheets));
    this.creatures = new Creatures({
      renderer, scene, lightUniforms, sheets,
      onFail: (id, err) => this.sheetFailed(err),
      onArrive: id => this.wake(id),
    });
    this.busy = false;            // rencontre, combat ou changement d'étage
    this.bagOpen = this.mapOpen = false;
    this.reveal = false;          // écran couvert jusqu'à l'ouverture du combat
    this.level = null;
    this.inSight = [];            // monstres dessinés, à la dernière image
    this.retryTimer = 0;
    this.sheetNotice = null;
    this.battleNotice = null;
    this.hinted = false;
    this.build();
  }

  /** Décor, brouillard et collisions de l'étage de `game`, à la place du précédent. */
  build() {
    this.creatures.pool.clear();
    this.level?.dispose();
    const { floor } = this.game;
    this.level = buildFloor(this.decor, this.scene, this.lightUniforms, floor);
    this.blocked = collision(floor, this.decor);
    // Les monstres ne descendent jamais l'escalier, même ouvert.
    this.blockedForFoes = (gx, gy) => (gx === floor.stairs.gx && gy === floor.stairs.gy) || this.blocked(gx, gy);
    this.hinted = false;
    this.page.floorBuilt?.();
  }

  /** La salle est figée : ni marche, ni monstre, ni rencontre. */
  get paused() { return this.busy || this.bagOpen || this.mapOpen; }

  /** Ouvre ou ferme le sac ; renvoie son état. Refusé pendant une rencontre, un combat ou un changement d'étage, et carte agrandie. */
  setBag(open) {
    this.bagOpen = open && !this.busy && !this.mapOpen;
    return this.bagOpen;
  }

  /** De même pour la carte agrandie. */
  setMap(open) {
    this.mapOpen = open && !this.paused;
    return this.mapOpen;
  }

  get foes() { return this.noMonsters ? [] : living(this.game); }

  // --- planches ------------------------------------------------------------------------------------

  /** Demande les planches des monstres proches ; libère les autres. */
  requestSheets() {
    const { pool } = this.creatures;
    const near = this.noMonsters ? [] : nearbyTypes(this.game, this.player, [...pool.wanted]);
    pool.request(this.budget.want(near, this.page.otherBytes()));
  }

  /**
   * (Re)demande les planches des monstres proches ; résout une fois en place, en échec (signalé), ou au bout de
   * COVER_MS : l'écran ne reste jamais couvert faute de réseau. Les retardataires dorment jusqu'à leur arrivée.
   */
  async loadSheets() {
    const { pool } = this.creatures;
    pool.retry();
    this.requestSheets();
    let timer, late = false;
    const all = pool.settled().then(() => {
      clearTimeout(timer);
      if (!this.sheetNotice || pool.failed.size) return;
      this.page.hideNotice(this.sheetNotice);
      this.sheetNotice = null;
    });
    await Promise.race([all, new Promise(resolve => { timer = setTimeout(() => { late = true; resolve(); }, COVER_MS); })]);
    if (late) this.tellSheets('Un monstre tarde à charger…');
  }

  tellSheets(text) {
    this.sheetNotice = text;
    if (this.battleNotice) return;        // « Le combat n'a pas pu s'ouvrir » d'abord ; celui-ci suivra (dropBattleNotice)
    this.page.notice(text);
  }

  /** Efface « Le combat n'a pas pu s'ouvrir » ; un souci de planche qui attendait derrière s'affiche. */
  dropBattleNotice() {
    clearTimeout(this.noticeTimer);
    if (!this.battleNotice) return;
    this.page.hideNotice(this.battleNotice);
    this.battleNotice = null;
    if (this.sheetNotice) this.page.notice(this.sheetNotice);
  }

  /**
   * Planche en place. Ses planches de combat partent d'avance (compressées, rien sur le GPU). Arrivée en retard, le
   * chevalier déjà en vue : ses monstres apparaissent, mais n'engagent pas aussitôt.
   */
  wake(id) {
    this.prepareFight(opponentsOf(this.game, id), 'low');
    for (const f of this.foes) {
      if (f.id === id && sees(f.ai, this.player, this.blockedForFoes)) foeAt(this.game, f.index).ai = { ...f.ai, calm: Math.max(f.ai.calm, SPAWN_CALM) };
    }
  }

  prepareFight(species, priority) {
    for (const id of species) for (const ext of ['json', 'png']) void prefetch(`monstres/${id}/corps.${ext}`, { priority });
  }

  // Planche pas chargée (réseau coupé…) : ses monstres dorment, et on réessaie au prochain toucher ou dans
  // RETRY_MS. Sans le gardien, la partie ne pourrait pas continuer.
  sheetFailed(err) {
    console.error(err);
    this.tellSheets(`Un monstre n'a pas pu être chargé (${err.message}). Touchez l'écran pour réessayer.`);
    this.retryLater();
  }

  retryLater() {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.retrySheets(), RETRY_MS);
  }

  async retrySheets() {
    const { pool } = this.creatures;
    if (!pool.failed.size) return;
    if (this.busy) { this.retryLater(); return; }
    clearTimeout(this.retryTimer);
    await this.loadSheets();
  }

  // --- une image -----------------------------------------------------------------------------------

  step(dt) {
    if (this.paused) return;
    this.requestSheets();
    for (const f of this.foes) {
      if (!this.creatures.awake(f.id)) continue;
      const mayStart = this.level.fog.shade(tile(f.ai.gx), tile(f.ai.gy)) === 1 && this.page.onScreen(f.ai.gx, f.ai.gy);
      const ai = foeAt(this.game, f.index).ai = stepMonster(f.ai, this.player, dt, this.blockedForFoes, mayStart);
      if (ai.mode === 'chase' && f.ai.mode !== 'chase') this.page.fightLikely();
      if (ai.contact) { void this.encounter(f.index); return; }
    }
    this.checkChests();
    this.checkStairs();
  }

  /**
   * Pose les monstres (`dt` infini : tout de suite dans leur état final) ; renvoie ceux qui se voient, pour
   * `level.update` : [{ gx, gy, sprite }]. Hors de vue du chevalier, un monstre est caché, sauf s'il le poursuit.
   */
  draw(dt) {
    const actors = [];
    this.inSight = [];
    for (const f of this.foes) {
      const { ai } = f;
      const shade = this.level.fog.shade(tile(ai.gx), tile(ai.gy)), visible = ai.mode === 'chase' || shade === 1;
      // Sur une case jamais vue, il disparaît d'un coup (poursuite finie dans le noir) ; ailleurs, en fondu.
      const sprite = this.creatures.draw(f, visible, !visible && shade === 0 ? Infinity : dt);
      if (sprite && visible) this.inSight.push(ai);
      if (sprite) actors.push({ gx: ai.gx, gy: ai.gy, sprite });
    }
    return actors;
  }

  /** Marcher contre un coffre l'ouvre, une fois. */
  checkChests() {
    const { player, game } = this, half = this.decor.coffre.meta.footprint;
    if (player.action !== 'walk') return;
    const step = gridDirection(player.dir);
    for (const chest of game.floor.chests) {
      const dx = chest.gx - player.gx, dy = chest.gy - player.gy;
      const gap = Math.hypot(Math.max(0, Math.abs(dx) - half), Math.max(0, Math.abs(dy) - half)) - this.radius;
      if (chest.open || gap > REACH || step.gx * dx + step.gy * dy < 0.5 * Math.hypot(step.gx, step.gy) * Math.hypot(dx, dy)) continue;
      chest.open = true;
      sfx.chest();
      const loot = takeLoot(game, 'chest', this.rng);
      this.page.save(snapshot(game));
      this.page.gained(loot);
      this.page.found(loot);
      if (loot.worn) void this.page.wornChanged();
      return;
    }
  }

  checkStairs() {
    const { stairs } = this.game.floor, { gx, gy } = this.player;
    if (stairsOpen(this.game)) {
      if (tile(gx) === stairs.gx && tile(gy) === stairs.gy) void this.descend();
      return;
    }
    const gap = Math.hypot(Math.max(0, Math.abs(gx - stairs.gx) - 0.5), Math.max(0, Math.abs(gy - stairs.gy) - 0.5)) - this.radius;
    if (gap <= TOUCH && !this.hinted) {
      this.hinted = true;
      sfx.chains(0.15);
      this.page.hint('Le gardien tient encore l’escalier');
    } else if (gap > 1) this.hinted = false;
  }

  // --- rencontres ----------------------------------------------------------------------------------

  /** Contact : la salle se fige, flash et volet, puis le combat. */
  async encounter(index) {
    if (this.busy) return;
    this.pause();
    const foe = foeAt(this.game, index);
    foe.ai = { ...foe.ai, anim: 'idle' };
    this.prepareFight(foe.encounter.foes.map(f => f.id));       // le temps de la transition
    this.page.fightLikely();
    await this.page.transition.play('enter');
    await this.fight(index);
  }

  pause() {
    this.busy = true;
    this.bagOpen = this.mapOpen = false;
    this.page.freeze(true);
  }

  /** Combat contre le monstre `index`, puis retour à l'étage (volet qui se retire). */
  async fight(index) {
    const { game, page } = this, { encounter } = foeAt(game, index), stats = statsOf(game);
    this.reveal = page.transition.active;
    this.dropBattleNotice();
    let result = null, retreat = false;
    try {
      result = await page.openBattle({
        foes: encounter.foes, floorIndex: encounter.floorIndex, cycle: game.cycle, auto: this.auto, seed: this.rng.int(1, 1e9),
        hero: { stats, hp: Math.min(game.run.hp, stats.maxHp), skills: game.run.skills },
        exit: r => this.battleEnd(index, r),
      });
    } catch (err) {
      console.error(err);
      this.battleNotice = `Le combat n'a pas pu s'ouvrir (${err.message}).`;
      page.notice(this.battleNotice);
      await page.transition.play('cover');
    }
    this.reveal = false;
    const over = game.ended || isOver(game);
    void page.wornChanged();              // pièce trouvée portée ; sans attendre : la tenue d'avant reste affichée d'ici là
    try {
      if (over) await this.restart();
      else if (!result) {               // combat pas ouvert : le monstre est toujours là
        calmDown(game);
        settle(game, game.floor.start, this.blockedForFoes);
        page.arrive();
      } else if (settle(game, this.player, this.blockedForFoes)) {
        retreat = true;
        page.arrive();
      }
      if (!over) await this.loadSheets();
    } finally {
      await this.resume();
    }
    if (over) void this.approach();
    if (this.battleNotice) this.noticeTimer = setTimeout(() => this.dropBattleNotice(), NOTICE_MS);
    const opened = index === GUARD && result?.won && stairsOpen(game);
    if (opened) sfx.gate();
    if (opened || retreat) page.hint([opened && 'L’escalier s’ouvre', retreat && 'Tu te replies à l’entrée'].filter(Boolean).join('. '));
  }

  /** Écrans de fin, sur l'écran de combat, puis volet. */
  async battleEnd(index, r) {
    const { game } = this, { screens, transition } = this.page;
    if (r.won) {
      const { levelsGained, regen } = onVictory(game, index, r);
      const loot = takeLoot(game, index === GUARD ? 'guard' : 'monster', this.rng);
      if (isOver(game)) onKingFallen(game);
      this.page.save(snapshot(game));     // avant tout écran : la page peut se fermer là
      if (loot) this.page.gained(loot);
      await screens.victory({ loot, xp: r.xp, gold: r.gold + (loot?.gold ?? 0), totalGold: game.gold, regen, level: game.run.level, xpNow: game.run.xp });
      for (let i = levelsGained - 1; i >= 0; i--) {
        const offer = offerFor(game.run, this.rng, game.worn);
        if (!offer.length) break;
        game.run = chooseSkill(game.run, await screens.chooseSkill({ level: game.run.level - i, offer, skills: game.run.skills, worn: game.worn }));
      }
      if (isOver(game)) await screens.complete({ level: game.run.level, gold: game.gold });
    } else {
      this.page.save(onDefeat(game));
      await screens.death({ level: game.run.level, floor: game.floorIndex + 1, floors: FLOOR_COUNT });
    }
    await transition.play('cover');
  }

  /** Partie finie, écran couvert : retour au camp ; la suivante y attend, son premier étage déjà en place. */
  async restart() {
    toCamp(this.game);
    this.build();
    // Une planche perdue à l'étage quitté : ni nouvel essai ni message au camp ; elle sera redemandée au départ.
    clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.creatures.pool.retry();
    if (this.sheetNotice) this.page.hideNotice(this.sheetNotice);
    this.sheetNotice = null;
    await this.page.camp();
  }

  /** Au camp : les planches des monstres proches de l'entrée arrivent d'avance, compressées (rien sur le GPU). */
  approach() {
    const near = this.noMonsters ? [] : nearbyTypes(this.game, this.game.floor.start);
    return Promise.all(near.map(id => prefetch(`monstres/${id}/exploration/corps.png`, { once: true, priority: 'low' })));
  }

  /** Écran couvert, le chevalier à l'entrée de l'étage de `game` : il s'écrit dans la sauvegarde, puis se découvre. */
  async enter() {
    this.pause();
    this.page.save(snapshot(this.game));
    this.page.arrive();
    try {
      await this.loadSheets();
    } finally {
      await this.resume();
    }
    this.page.hint(`Étage ${this.game.floorIndex + 1}`);
  }

  /** L'escalier ouvert : volet, étage suivant. */
  async descend() {
    if (this.busy) return;
    this.pause();
    sfx.step();
    await this.page.transition.play('cover');
    enterFloor(this.game, this.game.floorIndex + 1);
    this.build();
    await this.enter();
  }

  /** Le volet se retire, puis la salle reprend (le calme des monstres ne court qu'à partir d'ici). */
  async resume() {
    await this.page.transition.play('uncover');
    this.busy = false;
    this.page.freeze(false);
  }
}
