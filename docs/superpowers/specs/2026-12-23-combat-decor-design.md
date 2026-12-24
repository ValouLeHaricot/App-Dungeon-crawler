# Combat sur décor peint, caméra en arrière

Date : 2026-12-23 · Statut : validé par l'auteur (« Oui c'est tout bon ») · Demande : « faire plus comme Pokémon, avec une vue plus en arrière avec une image en arrière-plan »

## Ce qui change
- Une **image peinte** remplace le carrelage isométrique et les murs de l'arène ; un décor par étage : `crypte` (étage 1, fourni), `geoles` (2), `trone` (3). Tant qu'une image manque, `crypte` sert de repli.
- **Caméra en arrière** : le plan large (zoom 1) reste le plan de tout le combat, chevalier de dos en bas à gauche, monstres en haut à droite, tous visibles. Seuls le coup final et le cri d'entrée d'un gardien gardent un zoom ×2.
- Rien d'autre : mêmes gestes, règles, fenêtres de temps, effets, sons, transition et interface.

## Cadre (maquette validée, vue de jeu 393 × 852)
Image réduite à l'échelle 0,56 (573 px de large), centrée, haut coupé de 10 px ; sous l'image, la couleur unie du bas. Pieds : chevalier vers (95, 500) ; monstres vers (285, 395), (215, 360), (345, 358). Personnages à leur taille actuelle (pixels fins, échelle 1).

## Contraintes
Palette du jeu (32 couleurs, sans tramage), pixels nets, GPU < 120 Mo, aucune texture > 4096 px, écrans de 360 à 440 px de large et jusqu'à 956 de haut sans bord visible ; barre du monstre lisible sur le décor ; les personnages paraissent éclairés par le décor.

## Approches écartées
Garder l'arène isométrique et seulement reculer (pas d'image de fond : ce n'est pas la demande) ; chevalier ×2 au premier plan (plus proche de Pokémon, mais gros pixels, et il devrait rapetisser en courant vers sa cible).
