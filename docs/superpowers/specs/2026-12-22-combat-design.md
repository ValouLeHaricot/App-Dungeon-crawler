# Combat au tour par tour en pixel art (écran de combat façon Pokémon, mise en scène façon Clair Obscur)

Date : 2026-12-22 · Statut : brouillon pour validation

## 1. Intention

Le jeu (dépôt `ValouLeHaricot/app-dungeon-crawler`, page `essai/`) a son exploration jouable : salle isométrique en pixel art, chevalier Meshy rendu en sprites (8 directions, équipement visible et interchangeable), joystick au pouce. Il manque le cœur du jeu : **le combat**.

L'auteur a déjà conçu, codé et validé un combat dans son projet 3D précédent, **La Crypte** (`ValouLeHaricot/app-test-Iphone`) : tour par tour, choix d'une action puis suite de gestes (toucher / glisser) au bon moment, jugés raté / bien / parfait, parade et esquive au tour ennemi. Il trouvait le timing bon. On **reprend ce combat** et on le **remet en scène en 2D pixel art**, avec :

- une **entrée en combat façon Pokémon** : transition vers un **écran de combat à part** ;
- une **prise de vue façon Clair Obscur** (Expedition 33) : plans qui changent selon qui agit, poussée de caméra, gros plan et ralenti sur impact et parade ;
- un **système d'expérience façon Archero** : on monte vite de niveau dans le donjon, chaque niveau fait choisir une compétence ; tout repart à zéro à chaque descente.

## 2. Ce qui est décidé (par l'auteur)

- Écran de combat **séparé** de la salle d'exploration ; transition à la Pokémon au contact d'un monstre.
- Disposition **diagonale Pokémon** : chevalier en bas à gauche, de trois quarts dos ; 1 à 3 monstres en haut à droite, face à lui ; actions et gestes sous le pouce, en bas.
- Caméra façon Clair Obscur (voir 6.4).
- Pas d'image dédiée à générer pour commencer : le décor de combat est construit avec les pièces de décor existantes.
- Règles, données et déroulé repris de La Crypte (approche 1 ci-dessous).
- Expérience : **niveaux de donjon**, gagnés en battant des monstres, **remis à zéro à chaque descente** ; à chaque niveau, choix d'une compétence parmi trois.
- Rappels du projet (inchangés) : die and retry, compétences perdues à la mort, or et équipement gardés ; écran vertical, une main ; iPhone 15 ; pixels fins (héros 112 px), atlas sous 120 Mo, aucune texture > 4096 px.

## 3. Objectifs

1. Un combat complet jouable sur iPhone à une main : entrée, tours, gestes jugés, dégâts, mort d'un monstre, victoire, défaite.
2. Les **règles et chiffres de La Crypte** à l'identique (fenêtres de timing, dégâts, souffle, effets, attaques ennemies), avec leurs tests.
3. Les **4 monstres de La Crypte** (goule, squelette en armure, geôlier, roi) en sprites pixel art avec leurs animations.
4. Le chevalier se bat avec **son équipement visible** et les **animations de combat** du héros de La Crypte.
5. Mise en scène qui donne de l'impact : plans, ralentis, tremblements, étincelles, sang, chiffres de dégâts.
6. Expérience et niveaux de donjon avec choix de compétence façon Archero.
7. Fluide sur iPhone 15 (60 i/s visé, 50 plancher).

## 4. Non-objectifs

- Pas la carte du donjon complète, les étages ni le camp (plans suivants) : on branche le combat sur la salle d'essai.
- Pas de nouveaux monstres ni de nouvelles compétences au-delà de La Crypte.
- Pas de combat en temps réel.

## 5. Anti-objectifs

- Un timing qui « flotte » : le jugement doit rester aussi précis que dans La Crypte (fenêtres de 65 à 185 ms) malgré le rendu en sprites à 12 images/s.
- Des gestes ratés parce que le pouce touche un bouton ou que la page défile.
- Des monstres qui ne ressemblent pas au pixel art du chevalier (pas de 3D lissée dans un monde pixel).
- Un combat illisible : on doit toujours savoir qui joue, quel geste faire et quand.

## 6. Comment c'est construit

### 6.1 Approches envisagées

| | Approche | Pour | Contre |
|---|---|---|---|
| **1** | **Reprendre La Crypte : règles, données, tests et déroulé tels quels ; réécrire la mise en scène en 2D** | garde l'équilibrage et le timing validés ; tout l'effort va au nouveau | la mise en scène de La Crypte est très liée à la 3D : à réécrire avec soin |
| 2 | Réécrire un combat neuf en 2D inspiré de La Crypte | liberté totale | refaire l'équilibrage et les tests pour un résultat au mieux équivalent |
| 3 | Garder le combat 3D de La Crypte avec un filtre pixel | le plus rapide | personnages différents du chevalier pixel art, deux moteurs dans un même jeu |

**Choisie : 1** (recommandée, l'auteur ne s'y est pas opposé).

### 6.2 Reprise de La Crypte

- `src/game/rules.js` et `src/game/data.js` (sans three.js) et leurs tests `tests/logic.test.js` sont repris tels quels (copiés dans le dépôt, origine indiquée), y compris `WINDOWS`, `judge`, `heroHitDamage`, `damageTaken`, `HERO_MOVES`, `ENEMY_ATTACKS`, `ENEMIES`, `SKILLS`, `GESTURES`.
- `src/game/combat.js` sert de **référence du déroulé** : intro, choix d'action, attaque (suite de gestes, coup final si tout parfait), garde, tour ennemi (gestes annoncés, parade au toucher, esquive au glisser, riposte), groupe de 1 à 3, cible au toucher, effets (poison, brûlure, étourdissement, phase 2 du roi), mort du héros. Le nouveau code garde cette logique et remplace positions 3D, clips et caméra par leur équivalent 2D.
- Les **bruitages** de La Crypte (`public/sfx/*.mp3`, `src/core/audio.js`) sont repris, crédits compris (`CREDITS.md`).
- **Ce qui change par rapport à La Crypte** : les compétences ne se choisissent plus après chaque victoire mais à chaque **niveau de donjon** (6.6).

### 6.3 Écran de combat

- Arène isométrique construite avec les pièces existantes (sol, murs du fond, arche, torches, éventuellement ruines devant), centrée sur l'affrontement.
- Chevalier sur la case en bas à gauche, tourné vers le haut à droite ; monstres sur 1 à 3 cases en haut à droite, tournés vers lui. Seules les directions utiles en combat sont nécessaires (chevalier et monstres se font face) ; les déplacements d'attaque (course jusqu'à la cible, bond, retour) se font sur cet axe.
- Interface en bas, dans la zone du pouce : boutons d'action (Frapper, Coup lourd, Garde, compétences actives et leur coût en souffle), suite de gestes à faire (icônes toucher / flèches), anneau de timing sur la cible, barres de vie du chevalier et du monstre visé, souffle, chiffres de dégâts et messages (« Parfait », « Trop tôt »…).
- Gestes : toucher et glisser dans 4 directions, sur toute la moitié basse de l'écran hors boutons ; plusieurs doigts gérés (comme le joystick d'exploration).

### 6.4 Caméra façon Clair Obscur

- Caméra 2D : position et zoom. Le zoom reste au pixel entier à l'arrêt (rendu net) ; les transitions de zoom peuvent passer par des échelles non entières pendant le mouvement.
- Plans repris des `SHOTS` de La Crypte et transposés : **large** (choix d'action), **poussée** sur l'attaquant, **gros plan** sur l'impact, **cri** du monstre à l'entrée, **victoire**, **mort**.
- Ralenti (time scale) sur coup parfait, parade parfaite et coup final ; tremblement, flash, étincelles, sang au sol, recul des personnages, comme dans La Crypte.

### 6.5 Entrée et sortie de combat

- Dans la salle d'exploration, un monstre visible patrouille ; s'il voit le chevalier, il vient vers lui. Au contact : arrêt, **transition façon Pokémon** (flash blanc puis volet ou spirale en pixels, ≈ 1 s), puis l'écran de combat avec l'intro (cri du monstre, plan sur lui).
- Fin : victoire → expérience gagnée, éventuel niveau gagné (choix de compétence), or ; retour à la salle par la transition inverse, le monstre ayant disparu. Défaite → écran de mort, retour au début (or et équipement gardés, niveaux et compétences perdus).

### 6.6 Expérience et niveaux de donjon (façon Archero)

- Chaque monstre vaincu donne de l'expérience (plus pour un élite ou un boss). Les premiers niveaux viennent vite, puis un peu moins vite.
- À chaque niveau : pause, **3 compétences tirées au hasard** parmi `SKILLS` de La Crypte ; l'auteur en choisit une ; une compétence déjà prise peut revenir pour monter de rang (jusqu'à son `max`).
- Tout repart de 0 à chaque descente (niveau, expérience, compétences).
- **Vie (décidé par l'auteur)** : la vie se garde d'un combat à l'autre pendant la descente, comme dans La Crypte ; chaque niveau gagné rend **30 % de la vie maximale**, façon Archero ; « Prière des morts » soigne après chaque combat comme dans La Crypte.

### 6.7 Personnages

- **Monstres** : les GLB de La Crypte (`public/assets/{ghoul,skeleton,jailer,king}.glb`, animés, textures en JPG à côté) passent par la fabrique de sprites (couleur + profondeur, atlas serrés), même palette, même éclairage chaud que le chevalier, à une taille cohérente avec lui (le roi plus grand, le geôlier un peu plus grand, comme les facteurs de taille de La Crypte).
  Animations disponibles : goule `idle walk run attack leap reap scream hit death knock`, squelette `attack death hit idle run spin thrust walk`, geôlier `attack charge death hit idle run scream slam walk`, roi `attack cast combo death hit idle run scream sweep walk`. Les monstres d'exploration réutilisent `idle`/`walk` de ces mêmes modèles.
- **Chevalier** : corps torse nu actuel + équipement ; on lui applique les animations de combat du héros de La Crypte (`public/assets/hero.glb` : `idle walk run attack slashr upper thrust finish dodge parry block hit death`), même squelette Meshy, noms d'os sans le préfixe `mixamorig:` (la fabrique sait déjà importer des actions d'un autre GLB ; il faut faire correspondre les noms).
- Budget mémoire : chevalier + équipement porté + jusqu'à 3 monstres sous 120 Mo de textures, aucune texture > 4096 px.

## 6.8 Arbitrages de Claude (à vérifier par l'auteur)

- **La « descente » de la salle d'essai** : une suite fixe de combats rejoués dans la salle d'essai, pour tester tout le contenu : goule seule → squelette seul → goule + squelette → geôlier (élite) → groupe de 3 → roi (boss). Les monstres réapparaissent quand on recommence la descente. Un sélecteur caché (`#combat=<id>`) lance directement un combat donné pour les tests. Le niveau d'étage passé aux règles de La Crypte (`enemyScaled`) suit la position dans la suite (1er étage pour les deux premiers combats, puis 2e, puis 3e pour le roi).
- **Équipement et statistiques** : chaque pièce visible correspond à un objet de La Crypte, avec ses statistiques : `casque_1` → heaume simple, `casque_2` → heaume à crête rouge, `plastron_1` → plaques runiques, `plastron_2` → cotte de mailles, `epee_1` → épée rouillée, `bouclier_1` → écu croisé. Une case vide ne donne aucune statistique. Rien ne se gagne ni ne s'achète encore (le camp et la forge viendront plus tard) : l'or gagné est seulement affiché.
- **Ordre** : la correction en cours du bouclier pendant la marche passe avant le rendu des animations de combat du chevalier, pour ne rendre et vérifier le héros qu'une fois.

## 7. Laissé au constructeur

- Le découpage du code (combat logique / mise en scène / interface), le format des données d'arène et la manière de mettre en pause l'exploration.
- La courbe d'expérience exacte (« vite au début, puis un peu moins »), tant qu'on gagne environ un niveau par combat au début.
- Le dessin de la transition Pokémon et des effets, dans le style pixel art du jeu.
- La taille à l'écran des monstres en combat et le cadrage exact des plans, à valider sur iPhone.
- L'ordre de construction, à condition d'avoir tôt un combat jouable contre une goule sur l'iPhone pour valider timing et lisibilité.
