# Mini-carte et butin plus varié — conception

Demandes de l'auteur (28/12) : « ajouter une mini map en bas à gauche qui se découvre en même temps qu'on explore » ; « l'équipement trouvé n'était pas très aléatoire, je suis tombé 5x sur 6 sur l'épée rouillée ».

## Mini-carte
- En bas à gauche pendant l'exploration, dans la palette et le style des cadres existants ; environ 96 px CSS de côté, au-dessus de la zone de sécurité, sans toucher le bouton du sac.
- Orientée comme l'écran (même vue de biais que le sol) : ce qui est en haut à l'écran est en haut sur la carte.
- Ne montre que ce que le brouillard a découvert : sol, murs ou bords ; le chevalier (point clair, sens de marche), escalier (fermé ou ouvert), coffres vus (ouverts ou non), monstres seulement s'ils sont en vue.
- Centrée sur le chevalier, défile avec lui. Un toucher bref l'agrandit en plein écran avec tout l'étage découvert ; un autre la referme. Le pouce peut toujours partir de la carte pour le joystick : un glissé déplace, un toucher bref agrandit.
- Cachée pendant les combats, au camp, sac ouvert, écrans de fin. Découverte conservée pendant l'étage ; un étage repris après fermeture repart couvert, comme le brouillard.
- Presque gratuite : redessinée seulement quand le chevalier change de case ou qu'une case s'éclaire.

## Butin
Constat : le tirage est juste, mais 60 % va aux pièces communes, et il n'y en a que trois ; l'Épée rouillée, donnée au départ, sort une fois sur cinq.
- L'Épée rouillée ne tombe plus jamais (la forge l'améliore toujours).
- Tant qu'il manque des pièces, une pièce trouvée est nouvelle dans au moins deux cas sur trois ; jamais deux fois de suite la même pièce, d'une partie à l'autre comprise.
- La rareté garde un sens : les épiques restent plus rares au premier étage qu'au dernier.
- Rythme inchangé (coffre 50 %, monstre 10 %, gardien toujours une pièce sous le niveau 5 s'il en reste).
