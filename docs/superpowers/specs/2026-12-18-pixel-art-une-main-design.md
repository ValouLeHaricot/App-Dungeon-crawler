# Dungeon crawler : passage en pixel art, portrait, jouable à une main

Date : 2026-12-18 · Statut : brouillon pour validation

## 1. Intention

Le jeu de donjon dark fantasy existant (prototype web Three.js, combats au timing, v1 à 55-60 i/s sur iPhone 15, v2 en cours avec gestes toucher + glisser) change d'habillage et de prise en main :

- **Pixel art** au lieu de la 3D affichée telle quelle, avec pour objectif explicite « faire un beau jeu ».
- **Écran vertical**, **jouable entièrement d'une main** (pouce).
- Le style de référence est le concept art `ref/concept-chevalier-torches.png` : pixel art détaillé, vue en biais façon Diablo, pierre brune et grise, lumière orangée des torches, ombres profondes, rouge réservé aux bannières, au sang et aux accents. Il remplace le style « noir/gris/rouge sang » validé auparavant.

Le « pourquoi » : un jeu qu'on lance sur son téléphone d'une main, beau à regarder, dont la boucle die-and-retry donne envie de refaire une partie.

## 2. Ce qui ne change pas (décidé avant)

- Die and retry : donjon différent à chaque partie, impossible à finir du premier coup.
- Progression façon Archero : équipement permanent amélioré au camp ; compétences trouvées dans le donjon et perdues à la mort ; argent gagné en partie.
- Combat au tour par tour : choix de l'action, puis timing (toucher au bon moment pour augmenter ses dégâts ou réduire ceux de l'ennemi), avec des patterns mêlant toucher et glisser dans une direction (v2).
- Équipement trouvé dans des coffres, qui **change visuellement le personnage**.
- Cible : iPhone 15, jeu web (Three.js), lancé depuis le téléphone, code sur git.

## 3. Objectifs

1. **Vue en biais** (isométrique 2:1) façon Diablo, **caméra proche** : le héros occupe environ 1/6 de la hauteur de l'écran, on voit environ une salle et demie autour de lui (échelle du concept art, plus serrée que l'option C de la maquette).
2. **Une seule grande carte par partie**, générée aléatoirement : pas de salles isolées reliées par des écrans de chargement, mais un espace continu avec plusieurs chemins possibles et de grandes zones ouvertes.
3. **Équipement entièrement visible** : chaque objet de chaque emplacement (casque, plastron, gants, jambières, bottes, arme, bouclier/main gauche, cape) a son propre rendu sur le héros, dans toutes les poses et directions.
4. **Animations soignées** (les animations de la v1 ont été jugées insuffisantes) : marche, attente, attaques, encaisser, mort au minimum pour le héros et chaque ennemi.
5. **Tout au pouce** : aucune action n'exige la deuxième main.
6. Rester fluide sur iPhone 15 (objectif 60 i/s, plancher 50).

## 4. Non-objectifs

- Pas de version paysage, pas de contrôle à deux mains.
- Pas de multijoueur.
- Pas d'éditeur de niveaux à la main : la carte est toujours générée.
- Pas de publication sur l'App Store dans ce périmètre (jeu web lancé depuis le téléphone).

## 5. Anti-objectifs (ce qui serait un échec même si ça marche)

- Un « faux » pixel art : pixels de tailles irrégulières, couleurs qui changent d'une image à l'autre, héros et décor qui n'ont pas l'air du même jeu.
- Des pièces d'équipement mal alignées ou qui « flottent » sur le personnage pendant une animation.
- Une carte qui ressemble à du bruit (couloirs d'un pixel, culs-de-sac en série) au lieu du donjon architecturé du concept.
- Une interface où il faut atteindre le haut de l'écran pour une action fréquente.

## 6. Contraintes

- **Les visuels sont générés par l'IA, pas dessinés à la main.** Claude écrit les prompts ; le joueur/auteur génère les images et les renvoie :
  - décor 2D : ChatGPT (génération d'images) ;
  - personnages et équipement : Meshy (modèles 3D, rig, animations).
- Les générateurs d'images produisent un pixel art irrégulier : tout visuel 2D passe par une étape de **nettoyage** (grille de pixels fixe, palette unique commune au jeu, détourage) avant d'entrer dans le jeu.
- Moteur existant : web, Three.js, déjà validé sur iPhone 15.

## 7. Approches envisagées pour les personnages

| | Approche | Pour | Contre |
|---|---|---|---|
| 1 | Héros « marionnette » : pièces 2D ChatGPT sur gabarit, animées par rotation autour des articulations | garde le circuit ChatGPT, ~2 images par objet | animation « pantin », décalages probables entre pièces |
| **2** | **Personnages 3D Meshy rendus en sprites pixel art par un outil (méthode Dead Cells)** | toutes les combinaisons, poses et directions sortent automatiquement et alignées ; vraies animations ; réutilise le travail Meshy | un peu moins « peint main » ; outil de rendu à mettre au point ; personnages faits dans Meshy et non ChatGPT |
| 3 | Scène 3D en temps réel avec filtre pixel | le plus simple pour l'équipement | s'éloigne le plus du concept, décor aussi en 3D |

**Choisie : approche 2 pour les personnages et ennemis.** Le décor reste en 2D (images ChatGPT nettoyées), découpé en pièces, pour garder le rendu peint du concept.

## 8. Ce qui est décidé sur le « comment »

### 8.1 Personnages (héros, ennemis)

- Modèles 3D générés dans Meshy à partir des prompts de Claude : un corps de base riggé pour le héros, et chaque pièce d'équipement comme modèle séparé, attaché à un os du squelette (tête, torse, bras, jambes, mains, dos).
- Animations issues du rig (Meshy ou bibliothèque compatible avec le squelette).
- Un **outil de rendu hors jeu** (« la fabrique de sprites ») photographie chaque modèle :
  - caméra orthographique à l'angle isométrique du décor ;
  - basse résolution (héros d'environ 64 px de haut à l'échelle du jeu, à confirmer avec le premier essai) ;
  - réduction à la palette du jeu, contour sombre d'un pixel, éclairage figé cohérent avec le concept (lumière chaude) ;
  - sortie en planches de sprites par (pièce ou personnage) × animation × direction.
- Le jeu superpose, image par image, le corps et les pièces portées. Comme tout est rendu depuis le même squelette et la même caméra, l'alignement est garanti.

### 8.2 Décor

- Découpé en pièces sur la grille isométrique : sols (plusieurs variantes), murs (droits, coins, extrémités), murs à arche, grilles, piliers, escaliers/estrades, et objets (torches, bannières, statue, tonneaux, coffres, bougies, squelettes, toiles d'araignée, taches de sang).
- Chaque pièce est générée par ChatGPT à partir d'un prompt de Claude, puis nettoyée (grille, palette, détourage) et calée sur la grille.

### 8.3 Lumière

- Ambiance sombre ; chaque torche et bougie éclaire autour d'elle en orangé, avec un léger scintillement ; le héros porte un halo de lumière. C'est ce qui donne le rendu du concept : la lumière compte autant que les sprites.

### 8.4 Carte

- Une grande carte continue par partie, générée aléatoirement : grandes zones ouvertes reliées par plusieurs chemins, en évitant couloirs d'une case et culs-de-sac en série.
- Contient : coffres (équipement, compétences), ennemis visibles sur la carte, décor, sortie vers l'étage suivant.

### 8.5 Relief (décidé par l'auteur)

- **Relief décoratif** : on marche sur un seul niveau. La carte comporte des bords de vide, des arcades et des niveaux inférieurs visibles en contrebas, purement décoratifs, pour retrouver l'aspect du concept. Pas de plateformes ni d'escaliers praticables entre niveaux (hors sortie vers l'étage suivant).

### 8.6 Ennemis sur la carte (proposition de Claude, acceptée)

- Les ennemis sont visibles et patrouillent lentement ; quand l'un d'eux repère le héros, il vient au contact et le combat démarre **sur place**.
- Un combat peut réunir 2 ou 3 ennemis, qui jouent chacun leur tour.
- Conséquence : chaque ennemi a besoin d'une marche dans toutes les directions rendues, en plus des animations de combat.

## 9. Propositions de Claude (sans objection de l'auteur)

- **Déplacement** : toucher un endroit de la carte, le héros y marche (testé dans la maquette).
- **Combat** : pas de changement d'écran ; la caméra se resserre légèrement ; les boutons d'action apparaissent en bas à droite ; les gestes de timing (toucher, glisser) se font sur la moitié basse de l'écran.
- **Interface** : barre de vie et infos en haut (lecture seule) ; tout ce qui se touche dans le tiers bas de l'écran.

## 9 bis. Arbitrages de Claude (à vérifier par l'auteur)

- **Échelle** : mesurée sur le concept, le chevalier fait environ 195 px sur 1312, soit 1/6 à 1/7 de la hauteur ; avec une « taille de pixel » d'environ 3,5 px dans le concept, le héros fait environ 56 pixels de jeu. Cible : fenêtre de jeu d'environ 170 × 370 pixels de jeu, agrandie d'environ ×7 en pixels physiques sur l'iPhone 15. À ajuster une fois, au premier essai sur téléphone, avant toute production en masse.
- **Armure** : les pièces d'équipement ne sont pas rigides. Elles sont « habillées » sur le squelette du héros (poids de déformation recopiés automatiquement depuis le corps, par exemple dans Blender en ligne de commande). C'est l'outillage qui fait cet assemblage à partir des fichiers GLB que l'auteur envoie ; l'auteur ne fait que générer dans Meshy.
- **Murs du premier plan** : comme dans le concept, les murs côté caméra sont bas ou en ruine ; en plus, un mur qui cache le héros devient translucide. Le décor demande donc des versions « mur arrière » (haut) et « mur avant » (bas/en ruine).
- **Taille d'un étage** : environ 5 à 8 minutes d'exploration ; la carte est dessinée par morceaux autour de la caméra pour tenir 60 i/s.
- **Premier périmètre de contenu** : 1 héros, 2 objets par emplacement, 3 types d'ennemis, 1 ensemble de décor (le donjon du concept), 3 étages. On élargit une fois la fabrique de sprites rodée.

## 10. Laissé au constructeur

- L'algorithme exact de génération de carte, tant qu'il respecte 8.4 et les anti-objectifs.
- Le format des planches de sprites et le chargement dans Three.js (sprites 2D sur plan orthographique, tri par profondeur isométrique).
- Le nombre de directions rendues (au moins 4 ; 8 si le coût reste raisonnable, puisque le rendu est automatique).
- La taille exacte de la palette et la méthode de réduction des couleurs.
- Le choix de l'outil de rendu (Blender en ligne de commande, Three.js hors ligne, etc.).
- L'ordre de construction, à condition d'avoir tôt un premier essai visible sur iPhone (un personnage Meshy rendu en pixel art, posé sur quelques pièces de décor) pour valider le rendu avant de produire en masse.

Référence : `ref/concept-chevalier-torches.png`. Maquette de cadrage (décor dessiné par code, pas le rendu final) : https://claude.ai/artifact/F7vPrFYtKkq4k3JE3VzNrk
