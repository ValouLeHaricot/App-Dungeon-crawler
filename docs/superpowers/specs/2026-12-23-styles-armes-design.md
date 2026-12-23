# Styles d'armes et caméra de combat plus basse

Date : 2026-12-23 · Statut : validé par l'auteur (« Yes c'est bon ») ; hauteur de caméra et mouvements à choisir sur images d'essai

## Demandes
- « Attention à l'orientation des personnages : la caméra est plus basse, on surplombe moins les personnages. »
- « L'épée longue et la hache double se tiennent à deux [mains], pas de bouclier. Les attaques et les animations sont différentes. »

## Caméra
Les sprites de **combat** (chevalier et monstres) sont rendus avec une caméra à la hauteur de celle des décors peints, tournés pour se faire face sur la diagonale. L'exploration garde ses sprites à 30°.

## Styles
| | `bouclier` : épée rouillée, hache de bûcheron | `epee2` : épée longue | `hache2` : double hache |
|---|---|---|---|
| Mains | une + bouclier (ou main libre) | deux, sans bouclier | deux, sans bouclier |
| Frapper | 2 gestes, inchangé | 3 gestes rapides, chacun plus léger | 2 gestes lents, très forts |
| Coup lourd | 3 gestes, inchangé | 3 gestes sur une cible | tournoiement : touche tous les monstres |
| Défense | le bouclier absorbe | parade parfaite = riposte | faible, on encaisse |
| Animations | actuelles | garde, coups, parade, coup lourd propres | idem |

- Équiper une arme à deux mains retire le bouclier ; équiper le bouclier avec une arme à deux mains en main remet la dernière arme à une main possédée. Le sac l'indique avant de toucher.
- L'arme à deux mains est tenue des deux mains aussi en exploration (attente, marche).
- Les règles de La Crypte (`regles.js`, `data.js`) restent des copies exactes ; les styles vivent dans un fichier à part.
- Équilibre : à objets de même rareté et niveau, un joueur moyen simulé gagne autant avec les trois styles (± 5 points sur la partie), avec des combats nettement différents.

## Contraintes
GPU < 120 Mo, aucune texture > 4096 px, pixels fins, palette, une main ; seules les animations du style porté sont chargées.
