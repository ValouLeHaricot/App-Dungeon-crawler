# App Dungeon Crawler — essai pixel art

Dungeon crawler dark fantasy pour mobile, en pixel art vu en biais façon Diablo, écran vertical, jouable d'une main (joystick au pouce).

## Contenu

- `essai/` — page d'essai Three.js : étage de donjon généré (`essai/niveau/` : générateur, rendu, brouillard), héros équipable (casques, plastrons, épée, bouclier), joystick flottant, caméra qui suit le héros. Tests : `node --test essai/*.test.js essai/*/*.test.js` ; vérification visuelle : `python3 essai/verifier.py`.
- `tools/pixel/` — palette 32 couleurs tirée du concept art, nettoyage des images de décor ChatGPT (`decor_clean`), allongement des murs (`wall_stretch`), pièces provisoires de l'étage (`decor_niveau` : escalier, arche ouverte, mur nu, bout de mur, coffre ouvert).
- `tools/factory/` — fabrique de sprites : modèles Meshy (GLB) rendus en pixel art dans 8 directions avec Blender (`bpy`), calques couleur + profondeur, atlas serrés. `tools/fabriquer_heros.sh` refait le héros ; `tools/fabriquer_heros.sh monstres` (ou `tools/fabriquer_monstres.sh`) refait les 4 monstres de La Crypte (`assets/monstres/`, GLB et JPG dans `incoming/crypte/`).
- `tools/decor_essai.py` — reconstruit `assets/decor/` à partir des images sources ; relancer ensuite `python -m pixel.decor_niveau`.
- `assets/` — palette, décor nettoyé, planches du héros, planches des monstres (`monstres/<id>/` : combat en direction 1, `exploration/` : idle et walk en 8 directions).
- `docs/superpowers/` — conception (spec), plan, prompts de génération et concept art de référence.

Les images et modèles sources (ChatGPT, Meshy) ne sont pas versionnés (`incoming/`, ignoré).

## Lancer les outils

```bash
pip install -r tools/requirements.txt      # bpy 5.3.1, pillow, numpy, pytest
cd tools && python -m pytest tests -q      # tests des outils
python3 -m http.server                     # puis ouvrir http://localhost:8000/essai/
```
