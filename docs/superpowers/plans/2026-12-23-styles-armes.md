# Styles d'armes et caméra de combat — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal :** sprites de combat vus à 18°, et trois styles d'armes (bouclier, épée longue à deux mains, double hache à deux mains) avec leurs animations et leurs règles.

**Architecture :** la fabrique Blender gagne une prise de vue réglable, une prise à deux mains (IK des deux bras) et des coups écrits ; elle livre un jeu de planches par style. `essai/combat/styles.js` décrit chaque style (suite de gestes, dégâts, défense, clip et instants par geste) ; le moteur le lit au lieu de constantes.

**Tech Stack :** Python 3.13 + `bpy` 5.3.1 depuis `tools/`, pytest ; modules ES, `node:test` ; `essai/verifier.py`.

**Spec :** `docs/superpowers/specs/2026-12-23-styles-armes-design.md`

## Global Constraints
- Combat : élévation 18°, chevalier k = 4,8, monstres k = 0,75, étiquetés 5 et 1 dans les planches. Exploration : 30°, 8 directions, inchangée.
- Chevalier 112 px ; palette, contour 1 px, aucune arme en morceaux ; GPU < 120 Mo ; planches ≤ 4096 px ; seul le style porté est chargé.
- Styles : `bouclier` (epee_1, hache_bucheron, avec ou sans bouclier), `epee2` (epee_longue), `hache2` (hache_double), deux mains = sans bouclier.
- Gestes : `tap`, `left`, `right`, `up`, `down` ont chacun leur coup dans chaque style.
- `regles/data.js` et `regles/regles.js` restent des copies exactes de La Crypte. Textes en français.

## Review Focus
1. Une main lâche le manche, un bras traverse le corps ou l'arme disparaît pendant un coup.
2. Raccord garde ↔ coup ↔ garde : pas de saut de pose.
3. Changer d'arme ou de bouclier à tout moment : tenue toujours valide, bouclier jamais visible avec une arme à deux mains.
4. Tournoiement avec 1, 2, 3 monstres, monstre déjà mort, dernier monstre tué par le tournoiement.
5. Compétence « coup de bouclier » sans bouclier : jamais proposée ni utilisable.

### Task 1 : Fabrique — prise de vue, deux mains, planches

**Files :** Modify `tools/factory/{render,rig,pack,__main__}.py`, `tools/fabriquer_heros.sh`, `tools/fabriquer_monstres.sh`, `README.md` ; Create `tools/factory/deux_mains.py`, `tools/factory/coups.py`, tests ; Rendus `assets/hero-combat/` (bouclier), `assets/hero-combat-epee2/`, `assets/hero-combat-hache2/`, `assets/monstres/<id>/corps.*`, et en exploration `assets/hero-epee2/`, `assets/hero-hache2/` (idle, walk, 8 directions).

**Interfaces :** Produces, dans chaque `corps.json` de combat du chevalier : `coups: { tap|left|right|up|down: { clip, w, r, h, e }, final: {…}, lourd?: {…} }` (secondes dans le clip : début, armé, impact, fin ; mêmes sens que `MOVES` de `essai/combat/moteur.js`) ; `vue: { elevation, k }`. Mêmes noms de clips communs qu'aujourd'hui : `idle run dodge parry block hit death`.

- [ ] **Step 1 : Tests** (géométrie sur le mannequin d'essai puis sur les vrais modèles) : élévation et décalage d'azimut appliqués à la caméra, étiquettes inchangées, défaut 30° identique ; deux mains : poing gauche à moins de 1 cm du manche à chaque image, coudes dans leur sens, arme rigide dans la main droite ; première et dernière image de chaque coup à moins de 5° et 3 cm de la garde après fondu ; instants `w < r < h < e` dans le clip ; aucune arme en morceaux dans les planches livrées.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter, puis rendre. **Step 4 :** PASS ; planches de contrôle et GIF à 10 i/s de chaque coup regardés. **Step 5 :** commit.

### Task 2 : Règles, moteur, scène et sac

**Files :** Create `essai/combat/styles.js` + test ; Modify `essai/combat/{moteur,scene}.js`, `essai/niveau/{sac,butin,partie}.js`, `essai/{hero,main,memoire}.js`, `essai/verifier.py`, `README.md`.

**Interfaces :** Consumes `coups` et les dossiers de la tâche 1. Produces `styleOf(worn) -> 'bouclier'|'epee2'|'hache2'` ; `STYLES[id] = { hands, combat, exploration, light: { gestures, dmg, gap }, heavy: { gestures, dmg, gap, all }, guard, riposte }` ; `equip` gère la main du bouclier.
- Règles : `bouclier` inchangé au chiffre près ; `epee2` : 3 gestes rapides plus légers, parade parfaite = riposte ; `hache2` : 2 gestes lents très forts, coup lourd = tournoiement sur tous les vivants, garde faible.

- [ ] **Step 1 : Tests** : `styleOf` et `equip` dans tous les sens (Review Focus 3) ; combat `bouclier` rejoué à l'identique d'avant sur 200 graines ; riposte ; tournoiement (Review Focus 4) ; coup de bouclier absent sans bouclier (5) ; simulation de 1000 parties par style et par profil : joueur moyen à ± 5 points.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter. **Step 4 :** PASS ; vérifieur entièrement vert, mémoire réelle relevée par style, captures de chaque style regardées. **Step 5 :** commit.

### Task 3 : Vue à hauteur des yeux, personnages deux fois plus gros

Demande de l'auteur (24/12) : « je veux que la caméra soit plus basse », « au moins grossis en 2 » ; il a validé 4° et la taille 3 des maquettes `incoming/essai-armes/vue3/{camera_basse,taille_basse}.png` (script `v3c.py`, `v3d.py`). Cette vue remplace les 18° de la spec et le cadrage du plan combat-decor.

**Files :** rendus `assets/hero-combat*`, `assets/monstres/*/corps.*` ; Modify `tools/pixel/fond_combat.py`, `assets/fonds/*`, `essai/combat/{arene,camera,effets,scene}.js`, tests, `essai/verifier.py`, `README.md`.

- Caméra 4°, chevalier k = 4,55, monstres k = 0,55 (files de rendu : `/tmp/vb/file.sh`).
- Taille : à 393 × 852 en densité 3, un pixel du jeu = 6 pixels de l'écran, soit un chevalier deux fois plus gros qu'avant ; mêmes proportions à l'écran sur les autres tailles et densités (360–440 × 640–956, densités 2, 2,625, 3, 3,5), jamais moins que la taille 2 (5 pixels à densité 3).
- Décor : image coupée à la ligne du sol (y = 400 de la source, à vérifier par décor), mur réduit à 0,42, sol à 0,42 × 0,62 en hauteur ; sol encore éclairé sous les pieds du chevalier ; aucun bord visible.
- Composition de la maquette « Taille 3 » : chevalier en bas à gauche, pieds vers 88 % de la zone de jeu ; monstres à droite et plus haut, le roi et trois monstres entiers à l'écran, armes comprises au repos.
- Gros plans du coup final et des cris : revus pour cette taille (un zoom ×2 serait trop fort).
- Interface lisible, sans cacher les têtes ni les cibles ; chiffres et anneaux à l'échelle.

- [ ] **Step 1 : Tests** : cadrage sur toute la plage de tailles et densités (chevalier, groupe de 3, roi, décor couvrant), taille du chevalier à l'écran, prise de vue des planches. **Step 2 :** FAIL. **Step 3 :** implémenter, régler à l'œil chaque coup de chaque style dans le vrai combat, image par image. **Step 4 :** PASS, vérifieur complet vert, captures des trois décors regardées. **Step 5 :** commit.
