# App Dungeon Crawler — essai pixel art

Dungeon crawler dark fantasy pour mobile, en pixel art vu en biais façon Diablo, écran vertical, jouable d'une main (joystick au pouce).

## Contenu

- `essai/` — page d'essai Three.js : une partie de 3 étages générés (`essai/niveau/` : générateur, rendu, brouillard, règles de la partie dans `partie.js`, monstres, combats, coffres et escalier dans `aventure.js`, butin dans `butin.js`, sac dans `sac.js`, haut d'écran dans `hud.js`), héros équipable (casques, plastrons, armes, bouclier), joystick flottant, caméra qui suit le héros. Tests : `node --test essai/*.test.js essai/*/*.test.js` ; vérification visuelle : `python3 essai/verifier.py`.
- `tools/pixel/` — palette 32 couleurs tirée du concept art, nettoyage des images de décor ChatGPT (`decor_clean`), allongement des murs (`wall_stretch`), pièces provisoires de l'étage (`decor_niveau` : escalier, arche ouverte, mur nu, bout de mur, coffre ouvert), icônes du sac découpées dans les planches du héros (`icones_sac`, à relancer après `fabriquer_heros.sh`).
- `tools/factory/` — fabrique de sprites : modèles Meshy (GLB) rendus en pixel art dans 8 directions avec Blender (`bpy`), calques couleur + profondeur, atlas serrés. `tools/fabriquer_heros.sh` refait le héros ; `tools/fabriquer_heros.sh monstres` (ou `tools/fabriquer_monstres.sh`) refait les 4 monstres de La Crypte (`assets/monstres/`, GLB et JPG dans `incoming/crypte/`).
- `tools/decor_essai.py` — reconstruit `assets/decor/` à partir des images sources ; relancer ensuite `python -m pixel.decor_niveau`.
- `assets/` — palette, décor nettoyé, planches du héros, icônes du sac (`icones/`), planches des monstres (`monstres/<id>/` : combat en direction 1, `exploration/` : idle et walk en 8 directions).
- `docs/superpowers/` — conception (spec), plan, prompts de génération et concept art de référence.

Les images et modèles sources (ChatGPT, Meshy) ne sont pas versionnés (`incoming/`, ignoré).

Options de test, dans l'adresse (`essai/#graine=11&etage=1&auto`) : `graine=N` (partie reproductible), `etage=0|1|2`, `tenue=casque_1,plastron_1,…` (pièces données et portées), `pv=N`, `auto` ou `auto=mal` (gestes joués), `sans-monstre`, `combat=ghoul,skeleton` (combat isolé), `lent=N` (transitions ralenties), `flammes=N`, `fond=test`, `debug` (échelle et mémoire des textures en bas de l'écran).

## Lancer les outils

```bash
pip install -r tools/requirements.txt      # bpy 5.3.1, pillow, numpy, pytest
cd tools && python -m pytest tests -q      # tests des outils
python3 -m http.server                     # puis ouvrir http://localhost:8000/essai/
```
