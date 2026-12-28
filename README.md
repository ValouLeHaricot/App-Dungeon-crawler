# Donjon — dungeon crawler en pixel art

Dungeon crawler dark fantasy pour mobile, en pixel art vu en biais façon Diablo, écran vertical, jouable d'une main (joystick au pouce).

## Contenu

- `essai/` — le jeu, page Three.js sans étape de construction (dossier au nom d'origine) : une partie de 3 étages générés (`essai/niveau/` : générateur, rendu, brouillard, règles de la partie dans `partie.js`, monstres, combats, coffres et escalier dans `aventure.js`, butin dans `butin.js`, sac dans `sac.js`, haut d'écran dans `hud.js`, mini-carte et carte agrandie dans `carte.js` ; entre deux parties, le camp et la forge dans `camp.js`, leurs règles dans `forge.js`, la sauvegarde — `localStorage`, clé `donjon.sauvegarde` — dans `sauvegarde.js`), les combats (`essai/combat/` : places, prise de vue et décor dans `arene.js`, plans dans `camera.js`, écran dans `scene.js`, déroulé dans `moteur.js`, styles d'armes dans `styles.js` : une main avec ou sans bouclier, épée longue ou double hache à deux mains, chacun avec ses gestes, ses dégâts, sa défense et ses planches), héros équipable (casques, plastrons, armes, bouclier), joystick flottant, caméra qui suit le héros. Tests : `node --test essai/*.test.js essai/*/*.test.js` ; vérification visuelle : `python3 essai/verifier.py`.
- `tools/pixel/` — palette 32 couleurs tirée du concept art, nettoyage des images de décor ChatGPT (`decor_clean`), allongement des murs (`wall_stretch`), pièces provisoires de l'étage (`decor_niveau` : escalier, arche ouverte, mur nu, bout de mur, coffre ouvert), icônes du sac découpées dans les planches du héros (`icones_sac`), décors peints du combat (`fond_combat` : coupés à la ligne du sol, sol aplati pour la caméra basse) et image du camp (`fond_camp`).
- `tools/factory/` — fabrique de sprites : modèles Meshy (GLB) rendus en pixel art dans 8 directions avec Blender (`bpy`), calques couleur + profondeur, atlas serrés ; prise à deux mains (`deux_mains.py`) et coups des trois styles d'armes (`coups.py`). Lancée par `tools/fabriquer_heros.sh` et `tools/fabriquer_monstres.sh`.
- `tools/decor_essai.py` — reconstruit `assets/decor/` à partir des images sources.
- `assets/` — palette, décor nettoyé, décors peints du combat (`fonds/` : un par étage ; leur index donne les torches et la couleur sous l'image ; `camp.png` et `camp.json` : le camp), planches du héros (`hero/` : exploration, `hero-combat/` : combat ; armes à deux mains : `hero-epee2/`, `hero-hache2/`, `hero-combat-epee2/`, `hero-combat-hache2/`), icônes du sac (`icones/`), planches des monstres (`monstres/<id>/` : combat en direction 1, `exploration/` : idle et walk en 8 directions).
- `docs/superpowers/` — conception (spec), plan, prompts de génération et concept art de référence.

Options de test, dans l'adresse (`essai/#graine=11&etage=1&auto`) : `graine=N` (partie reproductible), `etage=0|1|2`, `tenue=casque_1,plastron_1,…` (pièces données et portées), `pv=N`, `auto` ou `auto=mal` (gestes joués), `sans-monstre`, `combat=ghoul,skeleton` (combat isolé ; avec `etage=N`, sur le décor de cet étage), `lent=N` (transitions ralenties), `flammes=N`, `fond=test`, `debug` (échelle et mémoire des textures en bas de l'écran). Avec `graine`, `etage`, `tenue`, `pv`, `combat` ou `flammes`, une partie neuve commence droit sur l'étage, sans lire ni écrire la sauvegarde ; `camp` en plus (`#camp&graine=11`) passe par le camp, avec elle.

## Lancer et vérifier

```bash
python3 -m http.server                     # puis ouvrir http://localhost:8000/essai/
node --test essai/*.test.js essai/*/*.test.js
pip install -r tools/requirements.txt      # bpy 5.3.1, pillow, numpy, scipy, pytest, playwright
cd tools && python -m pytest tests -q      # tests des outils
EQUILIBRE=1 node --test essai/combat/equilibre.test.js   # descentes simulées des trois styles (quelques minutes)
```

Vérification dans un vrai navigateur (≈ 20 min, captures dans `/tmp/essai-captures`) :

```bash
python3 essai/verifier.py [--three CHEMIN/three.module.js] [--captures DOSSIER] [--seulement check_loot]
```

- Il faut Python avec `playwright` (le paquet suffit, pas `playwright install`) et Google Chrome dans `/usr/bin/google-chrome` : c'est ce Chrome-là qui est piloté, sans carte graphique (SwiftShader).
- La page charge Three.js 0.170.0 depuis jsDelivr. Si ce CDN n'est pas joignable, en donner une copie avec `--three` : `npm pack three@0.170.0 && tar xzf three-0.170.0.tgz`, puis `--three package/build/three.module.js`.
- `--seulement` prend le nom d'une fonction `check_…` de la partie, du lancement ou des incidents ; `--combat-only` et `--partie-only` sautent le reste.

## Refaire les images

Les images et modèles sources (ChatGPT, Meshy) ne sont pas versionnés : il faut les remettre dans `incoming/` (ignoré par git), sous ces noms.

- `incoming/decor/` : `arche_grille`, `banniere_rouge`, `coffre`, `mur_arriere_coin`, `mur_arriere_droit`, `mur_arriere_droit_b`, `mur_arriere_droit_c`, `mur_avant_ruine`, `pilier`, `sol_dalles_a`, `sol_dalles_b`, `squelette_sol`, `tonneau`, `torche_murale` (`.png`).
- `incoming/fonds/` : `crypte`, `geoles`, `trone` (`.png`, 1024 × 1536), décors du combat des étages 1 à 3, et `camp`, l'image du camp. Il en manque un : celui déjà livré reste, et sans lui le jeu montre la crypte.
- `incoming/meshy/` : `heros_corps` (animations), `heros_torse_nu` (corps rendu), `casque_1`, `casque_2`, `plastron_1`, `plastron_2`, `epee_1`, `bouclier_1` (`.glb`).
- `incoming/meshy-plus/` : `hood_helmet` (devient `casque_capuche`), `plastron_templier`, `epee_longue`, `hache_bucheron`, `hache_double` (`.glb`).
- `incoming/crypte/` (modèles de La Crypte) : `hero.glb` (animations de combat ; celles de `king.glb` et `jailer.glb` servent aussi à la double hache) ; pour `ghoul`, `skeleton`, `jailer` et `king`, le `.glb` et ses textures `_base.jpg`, `_mr.jpg`, `_normal.jpg`.

Tout refaire, dans cet ordre (plusieurs heures : le rendu du héros est long) :

```bash
cd tools
python decor_essai.py                      # assets/decor/, index refait de zéro
python -m pixel.decor_niveau               # pièces provisoires de l'étage, ajoutées à cet index
sh fabriquer_heros.sh                      # assets/hero/ : exploration, 8 directions
sh fabriquer_heros.sh combat               # assets/hero-combat/ : animations de combat, 1 direction
sh fabriquer_heros.sh combat-epee2         # assets/hero-combat-epee2/ : épée longue à deux mains (de même combat-hache2)
sh fabriquer_heros.sh exploration-epee2    # assets/hero-epee2/ : attente et marche (de même exploration-hache2)
sh fabriquer_monstres.sh                   # assets/monstres/ : combat et exploration ([ghoul skeleton jailer king] pour une partie)
python -m pixel.fond_combat                # assets/fonds/, décors peints du combat
python -m pixel.fond_camp                  # assets/fonds/camp.*, image du camp
python -m pixel.icones_sac                 # assets/icones/, découpées dans assets/hero/
```

Le combat est rendu à 4°, à hauteur des yeux (`vue` dans `corps.json` : élévation et direction réelle de la caméra), l'exploration à 30°. À l'écran, un pixel du combat est environ deux fois plus gros qu'un pixel de l'étage (6 pixels d'un iPhone 15 contre 3 : `combatViewport`, dans `essai/combat/camera.js`). `corps.json` des trois tenues de combat donne aussi `coups` : pour chaque geste, le clip et ses instants (début `w`, armé `r`, impact `h`, fin `e`, en secondes). `sh fabriquer_monstres.sh combat` ne refait que les planches de combat des monstres. Un rendu long peut être coupé : `REPRISE=/tmp/images sh fabriquer_heros.sh combat-epee2` garde les images dans ce dossier, et la même commande ne refait ensuite que celles qui manquent ou dont la pose, le calage ou la vue ont changé (vider le dossier si une texture change). Les bras de la garde, de la parade et du coup vers le haut au bouclier sont écrits dans `factory/coups_bouclier.py`.

Une seule pièce du héros : `SEULS=hache_bucheron sh fabriquer_heros.sh`, puis `SEULS=hache_bucheron sh fabriquer_heros.sh combat` (les deux cibles), puis `icones_sac`. Les autres calques gardent leurs pixels tels quels : si le corps, un calage (`--fit`) ou le squelette (`factory/rig.py`) a changé, ils seraient faux sans qu'aucun message ne le dise ; il faut alors un rendu complet, sans `SEULS`. Une pièce nouvelle demande aussi un rendu complet.
