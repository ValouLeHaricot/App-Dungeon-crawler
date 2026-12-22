# Un vrai niveau : étages générés, butin, 5 nouvelles pièces, écran dégagé

Date : 2026-12-22 · Statut : validé par l'auteur (« Très bien »)

## 1. Intention

Le jeu (page `essai/`, dépôt `ValouLeHaricot/App-Dungeon-crawler`) a une salle d'essai, un chevalier en pixel art à l'équipement visible, et un combat complet repris de La Crypte (écran séparé, transition façon Pokémon, descente de 6 combats, niveaux façon Archero). L'auteur trouve ça « vraiment bien » et veut **passer à la vitesse supérieure** : une **vraie partie** jouable sur iPhone, plus une démo de combat.

Concrètement : remplacer la salle d'essai par **un étage de donjon généré** à explorer, où l'on **trouve** son équipement ; intégrer les **5 pièces Meshy** données plus tôt (`incoming/meshy-plus/`) ; **enlever les commandes du milieu de l'écran**.

## 2. Ce que l'auteur a décidé

- Faire un niveau ; intégrer les 5 nouvelles pièces (heaume à capuche, plastron templier, hache de bûcheron, double hache, épée longue) ; enlever les commandes au milieu de l'écran ; utiliser les plugins utiles.
- Il a validé tel quel le design proposé (section 6).
- Rappels du projet (inchangés) : vue en biais façon Diablo, une grande carte générée au hasard, plusieurs chemins ; écran vertical, une main, joystick au pouce ; pixels fins (héros 112 px) ; textures GPU < 120 Mo, aucune > 4096 px ; combat, XP et niveaux comme aujourd'hui.

## 3. Objectifs

1. Une partie de **3 étages** générés, de plus en plus durs, **le roi au fond** du 3e.
2. Chaque étage : **6 à 8 salles** reliées par des couloirs, **plusieurs chemins**, salle d'entrée, **escalier** qui descend ; **brouillard** levé en avançant.
3. Monstres qui **patrouillent** dans salles et couloirs puis engagent (règles de vue existantes) ; une **salle gardée** par étage (geôlier élite aux étages 1–2, roi au 3).
4. **Butin** : départ en haillons + épée rouillée ; coffres et monstres vaincus donnent des pièces ; les 5 nouvelles pièces sont plus rares.
5. **Inventaire** derrière une icône de sac dans un coin ; toucher une pièce l'équipe (visible sur le chevalier, en exploration et en combat).
6. **Écran dégagé** : plus de boutons au milieu ; en haut une petite barre de vie et le niveau ; joystick invisible sous le pouce.
7. Les 5 pièces rendues par la fabrique pour l'exploration (8 directions) et le combat (k = 5), avec les bonus de La Crypte.

## 4. Non-objectifs

- Pas de camp, de boutique, de sauvegarde entre sessions (l'or s'accumule sans usage pour l'instant).
- Pas de nouveaux monstres, compétences ni règles de combat.
- Pas de minicarte (le brouillard suffit pour ce plan).

## 5. Anti-objectifs (échec même si « ça marche »)

- Un étage où l'on se perd sans repère, ou un cul-de-sac sans issue vers l'escalier.
- Des monstres qui engagent dès l'apparition ou à travers un mur.
- Un écran encombré au-dessus du pouce, ou un inventaire qui demande deux mains.
- Dépasser 120 Mo de textures, ou des saccades en marchant dans l'étage.

## 6. Design validé

**L'étage.** Généré au hasard à chaque partie (graine reproductible pour les tests) : 6 à 8 salles rectangulaires (4×4 à 7×7 cases) sur une grille, reliées par des couloirs d'une case de large ; le graphe des salles est connexe, avec **au moins une boucle** (plusieurs chemins). Salle d'entrée (le chevalier y apparaît), salle de l'escalier la plus éloignée par le graphe, une salle gardée sur le chemin ou à côté. Décor posé par des règles (torches, piliers, tonneaux, coffres, squelettes au sol, bannières), toujours sans bloquer un passage.

**Brouillard.** Les cases jamais vues sont noires ; les cases vues mais hors de vue sont assombries ; la salle ou le couloir où l'on est est éclairé.

**Monstres.** Goules et squelettes patrouillent (règles de vue et de contact existantes : 3 cases, pas de mur entre eux ; calme à l'apparition). Une salle gardée par étage : geôlier élite (étages 1–2), roi (étage 3). Groupes de 1 à 3 au combat comme aujourd'hui (le monstre visible + ses compagnons tirés selon l'étage). L'escalier ne s'ouvre qu'une fois le gardien vaincu.

**Butin.** Départ : torse nu (Haillons de pèlerin) + épée rouillée, sans casque ni bouclier. Coffres (1 à 3 par étage) et monstres vaincus (chance) donnent une pièce ; les 5 nouvelles pièces sont plus rares ; le gardien donne une pièce sûre. Une pièce trouvée s'affiche brièvement (« Trouvé : Épée longue ») et rejoint le sac.

**Écran.** Plus de boutons d'équipement ni de bouton ATTAQUE ni de texte d'aide au milieu. En haut : petite barre de vie et niveau (et l'or). Dans un coin bas : icône de sac → panneau d'inventaire dans le bas de l'écran, pièces par emplacement (casque, plastron, arme, bouclier), toucher = équiper / déséquiper. Joystick invisible sous le pouce (zone basse existante).

**Les 5 pièces** (lien avec les objets de La Crypte, bonus repris tels quels) :

| Pièce Meshy | Objet La Crypte |
|---|---|
| `epee_longue` | Épée runique |
| `hache_double` | Hache de bourreau |
| `hache_bucheron` | Masse cloutée |
| `plastron_templier` | **nouvel objet « Plastron templier »** (rare : +30 PV, armure 5 %) — *choix du constructeur, voir ci-dessous* |
| `hood_helmet` | Heaume cornu |

*Choix du constructeur (après relecture) :* les Haillons de pèlerin de La Crypte (+1 souffle, 0 PV) ne peuvent pas être une trouvaille rare, et ce sont aussi la tenue de départ. Donc : **départ torse nu = Haillons de pèlerin** (aucune pièce rendue) ; `plastron_templier` devient un objet à lui, rare, entre la Cotte de mailles (+20 PV, commun) et les Plaques runiques (+45 PV, armure 10 %, épique). Les autres pièces gardent leur lien actuel (casque_1 Heaume simple, casque_2 Heaume à crête, plastron_1 Plaques runiques, plastron_2 Cotte de mailles, epee_1 Épée rouillée, bouclier_1 Écu croisé).

**Partie.** 3 étages de difficulté croissante (`floorIndex` 0, 1, 2 des règles), roi au fond du 3e. Mort : retour au 1er étage. Niveau, XP et compétences repartent à zéro ; **l'or et les pièces trouvées sont gardés** (règle « die and retry » du projet, section 2). Victoire sur le roi : écran de fin, nouvelle partie.

## 7. Approches envisagées

1. **Étage généré à partir des pièces de décor existantes** (choisie) : un générateur de salles et couloirs sur grille, rendu avec les sols, murs, arches et accessoires déjà nettoyés ; seules quelques images manquent (escalier, mur bas de couloir, porte). Respecte « une grande carte générée », réutilise tout.
2. Salles dessinées à la main assemblées au hasard : plus jolies une à une, mais beaucoup d'images à produire et peu de variété.
3. Une seule très grande salle : rapide, mais sans couloirs ni chemins, loin de l'intention.

## 8. Contraintes

- Mémoire : textures GPU < 120 Mo à tout instant, transitions comprises ; aucune > 4096 px. Goules et squelettes peuvent être nombreux (une planche par type, partagée) ; **un seul gros monstre (geôlier ou roi) par étage** (ruling C13). Seules les pièces portées sont chargées sur le GPU ; le sac n'affiche que des icônes.
- Le chevalier porte au plus une pièce par emplacement ; les 5 nouvelles passent par la fabrique (`tools/fabriquer_heros.sh`, cibles par défaut et `combat`) ; environ 30 min de rendu exploration + 15 min combat par pièce.
- Le décor manquant (escalier, porte, murs de couloir) : images générées (plugin Meshy en texte → image si l'auteur se connecte, sinon prompts ChatGPT donnés à l'auteur), nettoyées par `tools/pixel` comme les autres.
- Plugins : `meshy-3d-agent` pour les images de décor si possible ; `pixel-art-sprites` pour contrôler palette et contours.
- Textes en français ; une main.

## 9. Laissé au constructeur

Algorithme de génération, taille de la grille, règles de pose du décor, rendu du brouillard, tirage du butin (raretés, chances), forme exacte du sac et de ses icônes, paliers de difficulté par étage, mise en page du haut de l'écran — dans le respect des sections 3 à 8.
