# Premier essai visuel (fabrique de sprites + nettoyage du décor) — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** obtenir, sur l'iPhone de l'auteur, une scène d'essai où un héros Meshy rendu en pixel art (avec équipement interchangeable) marche sur quelques pièces de décor ChatGPT nettoyées, dans l'ambiance du concept art, pour valider le rendu avant toute production en masse.

**Architecture :** deux outils Python hors jeu (`tools/pixel` pour la palette et le nettoyage d'images 2D, `tools/factory` pour le rendu des modèles 3D en calques pixel art via `bpy`), qui produisent des planches de sprites + JSON. Une page d'essai Three.js autonome (`essai/`) les affiche ; chaque pièce du personnage est un calque couleur + profondeur, composé par test de profondeur pour que toutes les combinaisons d'équipement s'empilent correctement sans les rendre une à une.

**Tech Stack :** Python 3.13, `bpy==5.3.1` (Blender en module), Pillow, NumPy, pytest ; page web en modules ES, Three.js 0.170.0 depuis cdnjs/jsdelivr, `node:test` pour la logique pure.

**Spec :** `docs/superpowers/specs/2026-12-18-pixel-art-une-main-design.md`

**Découpage du spec en plans :** ce plan est le **1/4**. Suivront : (2) génération de carte et rendu isométrique par morceaux avec lumière et murs translucides ; (3) intégration au jeu v2 : déplacement au toucher, ennemis qui patrouillent, combat sur place, interface au pouce ; ce plan-là nécessite le dépôt v2 ; (4) production du premier périmètre de contenu. Ce plan-ci ne touche pas au code v2.

## Global Constraints

- Style de référence : `docs/superpowers/specs/ref/concept-chevalier-torches.png` (tons chauds, pierre brune/grise, lumière orangée, rouge réservé aux bannières/sang/accents).
- Palette unique pour tout le jeu : **32 couleurs**, extraite du concept, stockée dans `assets/palette.json`. Aucun pixel hors palette dans un asset final (alpha 0 ou 255 uniquement).
- Héros : environ **56 pixels de jeu** de haut ; fenêtre de jeu d'environ **170 × 370 pixels de jeu**, agrandie d'un facteur **entier** à l'écran.
- Vue isométrique 2:1 : caméra orthographique, élévation **30°**, **8 directions** (azimut 45° × k), éclairage figé chaud.
- Contour de **1 pixel** de la couleur la plus sombre de la palette autour de chaque calque.
- Les pièces d'équipement suivent la déformation du corps (poids recopiés), jamais attachées rigidement à un seul os.
- L'auteur ne fait que générer dans ChatGPT/Meshy ; tout assemblage et nettoyage est fait par l'outillage.

## Review Focus

1. **Squelette Meshy inattendu** (noms d'os différents, pas d'armature) : la fabrique doit s'arrêter avec un message listant les os trouvés, pas rendre une image fausse. → test dans la tâche 4.
2. **Image ChatGPT « sale »** (taille de pixel non entière ~3,5, compression JPEG, fond non transparent) : le nettoyage doit rendre une image 100 % palette, fond retiré ; si la taille de pixel n'est pas détectable, il refuse l'image avec un message. → tests dans la tâche 3.
3. **Pièce d'équipement à une autre échelle/origine que le corps** (fréquent avec Meshy) : recalage automatique sur le corps, ou erreur si les volumes ne se recouvrent pas. → test dans la tâche 4.
4. **L'armure traverse le corps pendant une animation** : le corps ne doit pas apparaître à travers l'armure ; biais de profondeur des pièces vers la caméra. → test dans la tâche 5.
5. **Écran iPhone (devicePixelRatio 3, encoche)** : agrandissement entier, pas de flou, rien sous l'encoche. → test dans la tâche 7.

---

### Task 1 : Prompts du premier essai

**Files :**
- Create : `docs/superpowers/prompts/2026-12-18-premier-essai.md`

**Interfaces :**
- Produces : liste des fichiers attendus de l'auteur, rangés dans `incoming/decor/*.png` et `incoming/meshy/*.glb`, avec les noms exacts ci-dessous.

- [ ] **Step 1 : Rédiger les prompts ChatGPT du décor** (en anglais pour le générateur, consignes en français pour l'auteur). Chaque prompt impose : pixel art isométrique 2:1, vue identique au concept joint, objet seul, centré, **fond uni magenta #FF00FF**, aucune ombre portée au sol, même lumière chaude venant de la gauche. Pièces et noms de fichier : `sol_dalles_a`, `sol_dalles_b`, `mur_arriere_droit`, `mur_arriere_coin`, `mur_avant_ruine`, `arche_grille`, `pilier`, `torche_murale`, `banniere_rouge`, `coffre`, `tonneau`, `squelette_sol`. Consigne : joindre le concept art à chaque génération.
- [ ] **Step 2 : Rédiger les prompts Meshy** : `heros_corps` (chevalier en sous-vêtement matelassé, posture en T, proportions du concept), `casque_1`, `casque_2`, `plastron_1`, `plastron_2`, `epee_1`, `bouclier_1` ; consigne d'utiliser le rig auto de Meshy sur `heros_corps` et d'exporter les animations `idle`, `walk`, `attack`, `hit` en GLB ; pièces d'équipement exportées seules, sans rig.
- [ ] **Step 3 : Vérifier** que chaque nom de fichier apparaît une seule fois et que la liste couvre : 2 sols, 3 murs, 1 arche, 1 pilier, 5 objets, 1 corps, 6 pièces.
- [ ] **Step 4 : Commit**

```bash
git add docs/superpowers/prompts/2026-12-18-premier-essai.md
git commit -m "docs: prompts du premier essai visuel"
```

L'envoyer à l'auteur dès ce commit, pour qu'il génère en parallèle des tâches 2 à 7.

---

### Task 2 : Outillage Python et palette

**Files :**
- Create : `tools/requirements.txt` (`bpy==5.3.1`, `pillow`, `numpy`, `pytest`)
- Create : `tools/pixel/__init__.py`, `tools/pixel/palette.py`
- Create : `assets/palette.json`
- Test : `tools/tests/test_palette.py`

**Interfaces :**
- Produces :
  - `extract_palette(path: Path, n: int = 32) -> list[tuple[int, int, int]]` — couleurs triées de la plus sombre à la plus claire (luminance).
  - `load_palette(path: Path = ASSETS / "palette.json") -> np.ndarray` (forme `(32, 3)`, `uint8`).
  - `quantize(img: Image.Image, palette: np.ndarray) -> Image.Image` — RGBA ; alpha seuillé à 128 → 0/255 ; chaque pixel opaque remplacé par la couleur de palette la plus proche (distance en espace OKLab).
  - `darkest(palette) -> tuple[int,int,int]` = `palette[0]`.

- [ ] **Step 1 : Tests**

```python
def test_extract_palette_size_and_order():
    pal = extract_palette(CONCEPT, 32)
    assert len(pal) == 32
    lum = [0.2126*r + 0.7152*g + 0.0722*b for r, g, b in pal]
    assert lum == sorted(lum)

def test_quantize_only_palette_colors_and_binary_alpha():
    pal = load_palette()
    img = Image.open(CONCEPT).convert("RGBA").resize((64, 64))
    out = np.array(quantize(img, pal))
    assert set(np.unique(out[..., 3])) <= {0, 255}
    opaque = out[out[..., 3] == 255][:, :3]
    assert all(tuple(c) in {tuple(p) for p in pal} for c in np.unique(opaque, axis=0))
```

- [ ] **Step 2 : Lancer** `cd tools && python -m pytest tests/test_palette.py -v` → FAIL (module absent).
- [ ] **Step 3 : Implémenter** `palette.py` (k-means NumPy sur un sous-échantillon de 50 000 pixels, graine fixe 0 pour un résultat reproductible), puis générer `assets/palette.json` depuis le concept (`python -m pixel.palette --concept ... --out ../assets/palette.json`).
- [ ] **Step 4 : Lancer** les tests → PASS.
- [ ] **Step 5 : Commit** `git add tools assets/palette.json && git commit -m "outils: palette 32 couleurs du concept"`

---

### Task 3 : Nettoyage des images de décor

**Files :**
- Create : `tools/pixel/decor_clean.py`
- Test : `tools/tests/test_decor_clean.py`

**Interfaces :**
- Consumes : `load_palette`, `quantize` (tâche 2).
- Produces :
  - `detect_pixel_size(img: Image.Image) -> float` — taille moyenne d'un « pixel d'art » en pixels image ; lève `PixelGridError` si la confiance est insuffisante.
  - `clean_decor(src: Path, out: Path, palette: np.ndarray) -> DecorMeta` ; `DecorMeta = dataclass(width: int, height: int, anchor_x: int, anchor_y: int)` — l'ancre est le pixel bas-centre du losange de sol de la pièce.
  - CLI : `python -m pixel.decor_clean incoming/decor/*.png --out assets/decor/` → écrit `<nom>.png` + `assets/decor/index.json` (`{nom: DecorMeta}`).

- [ ] **Step 1 : Tests** (images synthétiques fabriquées dans le test : un petit motif 40×30 en couleurs de palette, agrandi d'un facteur **3,5** en plus proche voisin, posé sur fond magenta, puis enregistré en JPEG qualité 80) :

```python
def test_detects_non_integer_pixel_size():
    assert abs(detect_pixel_size(make_dirty(scale=3.5)) - 3.5) < 0.25

def test_clean_recovers_art_size_palette_and_transparency(tmp_path):
    meta = clean_decor(save(make_dirty(scale=3.5)), tmp_path/"o.png", load_palette())
    out = np.array(Image.open(tmp_path/"o.png"))
    assert (meta.width, meta.height) == (40, 30)          # après détourage
    assert out[0, 0, 3] == 0                               # fond magenta retiré
    assert only_palette_colors(out)

def test_rejects_image_without_pixel_grid():
    with pytest.raises(PixelGridError):
        detect_pixel_size(Image.effect_noise((300, 300), 80).convert("RGBA"))
```

- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter.** Détection : autocorrélation des différences horizontales et verticales de luminance ; la période dominante entre 2 et 8 donne la taille ; refus si le pic est inférieur à 1,5 × la médiane. Réduction : pour chaque cellule de la grille, couleur la plus fréquente (pas la moyenne). Fond : pixels proches de #FF00FF (distance < 60) → transparents, puis `quantize`, puis détourage au cadre des pixels opaques. Ancre : milieu de la dernière ligne opaque.
- [ ] **Step 4 : Lancer** → PASS.
- [ ] **Step 5 : Commit** `git commit -am "outils: nettoyage des images de décor"` (ajouter les nouveaux fichiers).

---

### Task 4 : Fabrique — chargement du héros et habillage de l'équipement

**Files :**
- Create : `tools/factory/__init__.py`, `tools/factory/rig.py`
- Create : `tools/tests/fixtures.py` (personnage procédural pour les tests)
- Test : `tools/tests/test_rig.py`

**Interfaces :**
- Produces :
  - `load_body(glb: Path) -> tuple[bpy.types.Object, bpy.types.Object]` — (maillage, armature) ; lève `RigError` listant les os trouvés si aucune armature, ou si l'armature n'a pas d'os de tête, de torse et de jambes reconnus (correspondance par mots-clés `head`, `spine|chest`, `leg|thigh`, insensible à la casse).
  - `attach_equipment(body: Object, armature: Object, glb: Path) -> Object` — importe la pièce ; si son volume englobant ne recoupe pas celui du corps, la recale (même origine au sol, même hauteur relative au point d'ancrage déduit de son nom : `casque` → tête, `plastron` → torse, `epee`/`bouclier` → mains) ; si le recalage échoue, lève `RigError` ; puis recopie les poids de déformation du corps (modificateur Data Transfer, groupes de sommets, interpolation sur la face la plus proche), applique-le et ajoute un modificateur Armature.
  - `tools/tests/fixtures.py` : `make_test_character() -> Path` (GLB : corps cylindrique 1,8 m, armature 3 os racine/torse/tête, action `bend` qui plie le torse de 60°) et `make_test_helmet(offset=(0,0,0), scale=1.0) -> Path`.

- [ ] **Step 1 : Tests**

```python
def test_missing_armature_lists_bones():
    with pytest.raises(RigError, match="aucune armature"):
        load_body(make_static_mesh_glb())

def test_equipment_follows_bend():
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet())
    set_frame(arm, "bend", last=True)
    assert max_distance_to_surface(helmet, body) < 0.03      # mètres

def test_misplaced_piece_is_realigned():
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet(offset=(5, 0, 0), scale=40))
    assert bbox_overlap(helmet, body) > 0
```

- [ ] **Step 2 : Lancer** `python -m pytest tests/test_rig.py -v` → FAIL.
- [ ] **Step 3 : Implémenter** `rig.py` comme décrit dans Interfaces (scène vidée à chaque `load_body`).
- [ ] **Step 4 : Lancer** → PASS.
- [ ] **Step 5 : Commit** `git commit -m "fabrique: chargement du rig et habillage de l'équipement"`

---

### Task 5 : Fabrique — rendu des calques couleur + profondeur

**Files :**
- Create : `tools/factory/render.py`
- Test : `tools/tests/test_render.py`

**Interfaces :**
- Consumes : `load_body`, `attach_equipment` (tâche 4), `load_palette`, `quantize`, `darkest` (tâche 2).
- Produces :
  - `RenderSpec = dataclass(body: Path, items: list[Path], anims: list[str], fps: int = 12, hero_px: int = 56, directions: int = 8, out: Path)`
  - `render_layers(spec: RenderSpec) -> dict` — écrit `out/<calque>/<anim>/<dir>_<frame>.png` (couleur RGBA, palette + contour) et `.../<dir>_<frame>.depth.png` (profondeur 8 bits en niveaux de gris, 255 = plus proche de la caméra, normalisée sur la sphère englobante du corps, identique pour tous les calques) ; renvoie `{calque: {anim: nb_images}}` avec `calque` = `corps` ou le nom de fichier de la pièce sans extension.

Décisions fixées : caméra orthographique, élévation 30°, azimut 45° × k ; échelle orthographique telle que la hauteur du corps au repos fasse `hero_px` pixels ; une lampe « soleil » chaude (#FFB066) venant de la gauche + ambiance faible (#3A2A22) ; rendu Eevee sans anticrénelage, à la résolution finale ; chaque calque est rendu seul (les autres masqués), ce qui permet la composition par profondeur en jeu ; contour de 1 pixel `darkest(palette)` ajouté autour des pixels opaques de chaque calque ; profondeur des pièces d'équipement décalée de **+2 niveaux** vers la caméra (biais anti-traversée).

- [ ] **Step 1 : Tests** (avec le personnage de test et le casque de test) :

```python
def test_frame_counts_and_size(tmp_path):
    counts = render_layers(spec(tmp_path, anims=["bend"]))
    assert set(counts) == {"corps", "casque_test"}
    img = Image.open(next((tmp_path/"corps"/"bend").glob("0_*.png")))
    assert abs(opaque_height(img) - 56) <= 2

def test_eight_directions(tmp_path):
    render_layers(spec(tmp_path, anims=["bend"]))
    assert {p.name.split("_")[0] for p in (tmp_path/"corps"/"bend").glob("*.png")} == set(map(str, range(8)))

def test_outline_and_palette(tmp_path):
    render_layers(spec(tmp_path, anims=["bend"]))
    out = np.array(Image.open(first_frame(tmp_path, "corps")))
    assert only_palette_colors(out) and outline_is_darkest(out)

def test_armor_wins_depth_where_overlapping(tmp_path):
    render_layers(spec(tmp_path, anims=["bend"]))
    body_d, helm_d = depth(tmp_path, "corps"), depth(tmp_path, "casque_test")
    both = (alpha(tmp_path, "corps") > 0) & (alpha(tmp_path, "casque_test") > 0)
    assert (helm_d[both] >= body_d[both]).mean() > 0.98
```

- [ ] **Step 2 : Lancer** → FAIL.
- [ ] **Step 3 : Implémenter** `render.py`.
- [ ] **Step 4 : Lancer** → PASS (temps attendu < 60 s pour la fixture).
- [ ] **Step 5 : Commit** `git commit -m "fabrique: rendu des calques couleur et profondeur"`

---

### Task 6 : Fabrique — planches de sprites et ligne de commande

**Files :**
- Create : `tools/factory/pack.py`, `tools/factory/__main__.py`
- Test : `tools/tests/test_pack.py`

**Interfaces :**
- Consumes : `render_layers`, `RenderSpec` (tâche 5).
- Produces :
  - `pack(layer_dir: Path, out_png: Path, out_json: Path) -> None` — une planche par calque : couleur et profondeur côte à côte dans la même image (profondeur dans la moitié droite), cellules de taille identique ; JSON :
    `{"cell": [w, h], "anchor": [ax, ay], "anims": {"walk": {"fps": 12, "frames": 8, "row0": 0}}, "directions": 8}` — ligne = anim × direction, colonne = image ; l'ancre est le point au sol sous les pieds, commun à tous les calques.
  - CLI : `python -m factory --body incoming/meshy/heros_corps.glb --items incoming/meshy/casque_1.glb ... --anims idle,walk,attack,hit --out assets/hero/` → `assets/hero/<calque>.png` + `<calque>.json`.

- [ ] **Step 1 : Tests**

```python
def test_all_layers_share_cell_and_anchor(tmp_path):
    run_cli(tmp_path, fixture=True)
    metas = [json.loads(p.read_text()) for p in tmp_path.glob("*.json")]
    assert len({(tuple(m["cell"]), tuple(m["anchor"])) for m in metas}) == 1

def test_sheet_dimensions_match_json(tmp_path):
    run_cli(tmp_path, fixture=True)
    m = json.loads((tmp_path/"corps.json").read_text()); img = Image.open(tmp_path/"corps.png")
    rows = sum(a["frames"] and 1 for a in m["anims"].values()) * m["directions"]
    cols = max(a["frames"] for a in m["anims"].values())
    assert img.size == (2 * cols * m["cell"][0], rows * m["cell"][1])
```

- [ ] **Step 2 : Lancer** → FAIL. **Step 3 : Implémenter.** **Step 4 : Lancer** → PASS.
- [ ] **Step 5 : Commit** `git commit -m "fabrique: planches de sprites et CLI"`

---

### Task 7 : Page d'essai Three.js

**Files :**
- Create : `essai/index.html`, `essai/main.js`, `essai/iso.js`, `essai/hero.js`
- Test : `essai/iso.test.js`

**Interfaces :**
- Consumes : `assets/hero/*.png|json` (tâche 6), `assets/decor/*.png` + `index.json` (tâche 3), `assets/palette.json`.
- Produces (`iso.js`, fonctions pures) :
  - `TILE = { w: 32, h: 16 }` (pixels de jeu — à recaler à la tâche 8 sur la taille réelle des dalles nettoyées)
  - `gridToScreen(gx, gy) -> {x, y}`, `screenToGrid(x, y) -> {gx, gy}` (arrondi à la case)
  - `directionIndex(dx, dy) -> 0..7` (même convention d'azimut que la fabrique : 0 = face caméra, sens horaire)
  - `integerScale(viewportCssW, viewportCssH, dpr, game = {w: 170, h: 370}) -> int` (plus grand entier tel que la fenêtre de jeu tienne en pixels physiques, minimum 1)
  - `drawOrder(items: {gx, gy, layer}[]) -> items` triés par `gx + gy` puis `layer`.
- `hero.js` : `class HeroLayers { constructor(renderer, sheets); setWorn(names: string[]); play(anim, dir); update(dt); draw(target) }` — dessine les calques portés dans une cible de rendu dédiée avec test de profondeur (fragment shader WebGL2 qui écrit `gl_FragDepth` depuis la moitié « profondeur » de la planche et rejette alpha 0), puis la cible est posée dans la scène comme un seul sprite.

- [ ] **Step 1 : Tests `node:test`**

```js
test('aller-retour grille/écran', () => {
  for (const [gx, gy] of [[0,0],[3,7],[10,2]]) assert.deepEqual(screenToGrid(...Object.values(gridToScreen(gx, gy))), {gx, gy});
});
test('échelle entière iPhone 15 portrait', () => {
  assert.equal(integerScale(393, 852, 3), 6);           // 170*6=1020 ≤ 1179 ; 370*6=2220 ≤ 2556
});
test('directions', () => {
  assert.equal(directionIndex(1, 1), 0); assert.equal(directionIndex(-1, -1), 4);
});
test('ordre de dessin', () => {
  const o = drawOrder([{gx:2,gy:2,layer:0},{gx:0,gy:1,layer:1},{gx:0,gy:1,layer:0}]);
  assert.deepEqual(o.map(i => [i.gx+i.gy, i.layer]), [[1,0],[1,1],[4,0]]);
});
```

- [ ] **Step 2 : Lancer** `node --test essai/` → FAIL. **Step 3 : Implémenter** `iso.js`. **Step 4 :** → PASS.
- [ ] **Step 5 : Implémenter la page** : rendu Three.js dans une cible 170 × 370 en `NearestFilter`, affichée au facteur `integerScale` et centrée, marges `env(safe-area-inset-*)` ; petite salle de démonstration codée en dur (6 × 6 dalles, murs arrière, un mur avant en ruine, arche, 2 torches, bannière, coffre, tonneau, squelette) ; lumière : assombrissement global + halo orangé scintillant autour des torches et du héros ; toucher une dalle = le héros y marche (animation `walk` dans la bonne direction, puis `idle`) ; bandeau bas avec un bouton par pièce d'équipement pour l'équiper/la retirer ; bouton « attaque » qui joue `attack`.
- [ ] **Step 6 : Vérifier avec les assets de test** (fixture de la tâche 6, décor synthétique de la tâche 3) : capture headless Chrome à 393 × 852, dpr 3 ; vérifier : aucune erreur console, rendu net (pas de lissage), le casque reste au-dessus du corps dans les 8 directions, rien sous l'encoche.
- [ ] **Step 7 : Commit** `git commit -m "essai: page de test du rendu pixel art"`

---

### Task 8 : Essai avec les vrais assets et calage sur iPhone

**Files :**
- Modify : `essai/iso.js` (`TILE`), `tools/factory/render.py` (valeur par défaut de `hero_px` si l'auteur la fait changer)

- [ ] **Step 1 :** Lancer le nettoyage sur `incoming/decor/*.png` ; signaler à l'auteur chaque image refusée (`PixelGridError`) avec le prompt à relancer.
- [ ] **Step 2 :** Vérifier d'abord avec `python -m factory ... --preview` (aperçu au repos, temps par rendu, estimation du rendu complet, correspondance des animations ; `--anims idle=<action>,…` si un nom est ambigu, `--fit pièce=échelle[,dx,dy,dz]` si une pièce tombe mal), puis lancer la fabrique sur les GLB Meshy ; en cas de `RigError`, transmettre à l'auteur le message (liste des os) et la consigne d'export à corriger.
- [ ] **Step 3 :** Recaler `TILE` sur la taille réelle des dalles nettoyées ; corriger l'échelle d'une pièce par `--scale nom=facteur` (nettoyage) et sa position par `place` / `mount` dans `assets/decor/index.json` (aucune modification de code) ; relancer `node --test essai/*.test.js` (ou `npm test --prefix essai`) → PASS.
- [ ] **Step 4 :** Créer l'artifact de la page `essai/` avec ses assets (publication depuis fichiers), et envoyer le lien à l'auteur pour l'ouvrir sur son iPhone 15.
- [ ] **Step 5 :** Recueillir son avis sur trois points : taille du héros à l'écran, fidélité au concept (lumière, palette), lisibilité de l'équipement. Ajuster `hero_px` / la fenêtre de jeu si demandé, re-rendre, republier.
- [ ] **Step 6 : Commit** `git commit -am "essai: calage sur les assets réels"`

Fin du plan 1 : validation du rendu par l'auteur, condition pour lancer les plans 2 à 4.
