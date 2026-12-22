// Repris de La Crypte (ValouLeHaricot/app-test-Iphone), tests/logic.test.js (blocs données et règles).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS, SKILLS, ENEMIES, ENEMY_ATTACKS, STARTING_GEAR, upgradeCost, MAX_ITEM_LEVEL, GESTURES } from './data.js';
import { heroStats, judge, damageTaken, heroHitDamage, offerSkills, addSkill, rollChest, grantItem, enemyScaled } from './regles.js';
import { makeRng } from './util.js';

// La sauvegarde de La Crypte n'est pas reprise : seul le profil de départ sert aux tests.
const newProfile = () => ({
  items: Object.fromEntries(Object.values(STARTING_GEAR).map((id) => [id, { lvl: 1 }])),
  equipped: { ...STARTING_GEAR },
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.005, `${a} ≉ ${b}`);

describe('données', () => {
  it('chaque attaque ennemie existe et utilise des gestes connus', () => {
    for (const e of Object.values(ENEMIES))
      for (const a of e.attacks) {
        const atk = ENEMY_ATTACKS[a];
        assert.ok(atk, a);
        for (const h of atk.hits) assert.ok(GESTURES.includes(h.g));
      }
  });
  it('coûts de forge croissants et bornés', () => {
    for (const id of Object.keys(ITEMS)) {
      let prev = 0;
      for (let l = 1; l < MAX_ITEM_LEVEL; l++) {
        const c = upgradeCost(id, l);
        assert.ok(c > prev);
        prev = c;
      }
      assert.equal(upgradeCost(id, MAX_ITEM_LEVEL), null);
    }
  });
  it('chaque compétence a une description pour chaque niveau', () => {
    for (const s of Object.values(SKILLS)) for (let l = 1; l <= s.max; l++) assert.ok(s.desc(l).length > 10);
  });
});

describe('règles', () => {
  it('statistiques de départ', () => {
    const s = heroStats(newProfile());
    assert.equal(s.maxHp, 120);
    assert.equal(s.atk, 1);
    near(s.block, 0.3);
  });
  it('le timing', () => {
    assert.equal(judge(true, 0.02, 'light'), 'perfect');
    assert.equal(judge(true, 0.12, 'light'), 'good');
    assert.equal(judge(true, 0.3, 'light'), 'miss');
    assert.equal(judge(false, 0, 'light'), 'miss');
    assert.equal(judge(true, 0.08, 'light', 0.1), 'perfect');
  });
  it('dégâts reçus', () => {
    const stats = heroStats(newProfile());
    assert.equal(damageTaken({ dmg: 20, result: 'perfect', stats }), 0);
    const good = damageTaken({ dmg: 20, result: 'good', stats });
    const miss = damageTaken({ dmg: 20, result: 'miss', stats });
    assert.ok(good < miss);
    assert.ok(damageTaken({ dmg: 20, result: 'miss', stats, guard: true }) < miss);
  });
  it('fureur et bourreau', () => {
    const stats = heroStats(newProfile());
    const base = heroHitDamage({ base: 10, result: 'perfect', stats, hp: 100, maxHp: 100, rand: 0 });
    assert.ok(heroHitDamage({ base: 10, result: 'perfect', stats, skills: { fureur: 2 }, hp: 20, maxHp: 100, rand: 0 }) > base);
    assert.ok(heroHitDamage({ base: 10, result: 'perfect', stats, skills: { bourreau: 1 }, finisher: true, hp: 100, maxHp: 100, rand: 0 }) > base);
  });
  it('compétences : 3 au choix, jamais au-delà du maximum', () => {
    const rng = makeRng(3);
    let skills = {};
    for (let i = 0; i < 40; i++) {
      const offer = offerSkills(skills, rng);
      if (!offer.length) break;
      assert.equal(new Set(offer).size, offer.length);
      skills = addSkill(skills, offer[0]);
    }
    for (const [k, v] of Object.entries(skills)) assert.ok(v <= SKILLS[k].max);
  });
  it('les ennemis grossissent avec les étages', () => {
    assert.ok(enemyScaled('ghoul', 2).maxHp > enemyScaled('ghoul', 0).maxHp);
  });
  it('coffres : un objet déjà possédé monte de niveau', () => {
    let p = newProfile();
    const r1 = grantItem(p, 'epee_rouillee');
    assert.equal(r1.kind, 'level');
    assert.equal(r1.profile.items.epee_rouillee.lvl, 2);
    const r2 = grantItem(p, 'hache_bourreau');
    assert.equal(r2.kind, 'new');
    const rng = makeRng(5);
    for (let i = 0; i < 50; i++) {
      const c = rollChest(p, 1, rng);
      assert.ok(c.gold > 0);
      if (c.item) assert.ok(!ITEMS[c.item].bossOnly);
    }
    assert.equal(rollChest(p, 2, rng, { boss: true }).item, 'couronne_brisee');
  });
});

describe('groupes d’ennemis', () => {
  it('en groupe, chaque créature est plus faible', () => {
    const solo = enemyScaled('ghoul', 1, 0, 1);
    const trio = enemyScaled('ghoul', 1, 0, 3);
    assert.ok(trio.maxHp < solo.maxHp);
    assert.ok(trio.dmgMul < solo.dmgMul);
    assert.ok(trio.maxHp * 3 > solo.maxHp * 1.5);
  });
});
