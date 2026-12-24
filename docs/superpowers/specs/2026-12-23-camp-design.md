# L'entre-deux parties : camp, forge, sauvegarde

Date : 2026-12-23 · Statut : validé par l'auteur (« Oui c'est tout bon »)

## Intention
Donner envie de relancer une partie : l'or sert, l'équipement progresse, rien n'est perdu en fermant la page. Aujourd'hui une partie donne presque les 11 pièces, l'or est inutile et recharger efface tout.

## Le camp
- Feu de camp la nuit devant la porte du donjon, image peinte (`camp`), chevalier vu de face dans sa tenue du moment. On y arrive au lancement, après une mort et après le roi.
- Bas de l'écran, une main : **Descendre** (ou **Reprendre l'étage N**), **Forge**, sac existant ; en haut l'or.

## La forge
- Chaque pièce possédée a un niveau 1 à 5 ; règles de La Crypte telles quelles : `upgradeCost`, `perLevel`, `itemStat`, `MAX_ITEM_LEVEL`. Chaque ligne montre le niveau, le bonus actuel, le suivant et le prix ; sans assez d'or, le bouton est inactif et dit ce qui manque.
- Les niveaux comptent en combat et dans le sac. Torse nu (haillons) ne s'améliore pas.

## La sauvegarde
- `localStorage`, versionnée, réparée plutôt qu'effacée si elle est incomplète ; le jeu marche sans stockage. Gardés : or, pièces, niveaux, tenue, cycle.
- Partie en cours : gardée au **début de chaque étage** (graine, étage, cycle, vie, niveau, XP, compétences). Fermer la page fait reprendre au début de cet étage, avec l'or et les pièces acquis depuis. Mort ou victoire effacent la partie en cours.

## Le butin
- Environ deux fois moins de pièces : coffre 50 % pièce / 50 % or ; monstre 10 % ; gardien toujours une pièce.
- Une pièce déjà possédée monte d'un niveau (« Heaume à plumet, niveau 3 ») ; au niveau 5, de l'or.

## Après le roi
Cycle suivant : le donjon recommence, plus dur (`enemyScaled(…, cycle)` de La Crypte), affiché au camp (« Cycle 2 »).

## Non-objectifs
Marchand, nouvelles pièces, compte en ligne, statistiques détaillées.

## Contraintes
Celles du niveau : 120 Mo de GPU, une main, 393 × 852, français, palette ; premier affichage pas plus lent qu'aujourd'hui.
