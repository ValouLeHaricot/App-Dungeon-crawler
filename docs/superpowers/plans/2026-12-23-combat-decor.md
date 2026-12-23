# Combat sur décor peint — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal :** remplacer l'arène isométrique du combat par une image peinte par étage, avec une caméra qui reste en arrière.

**Architecture :** un script `tools/pixel/fond_combat.py` prépare les images (échelle, palette) ; `essai/combat/arene.js` donne le décor de l'étage et les places ; `scene.js` affiche l'image comme un plan unique, non éclairé, sous les acteurs éclairés ; `camera.js` ramène tous les plans au zoom 1, sauf `final` et `scream` (×2).

**Tech Stack :** modules ES, Three.js 0.170, `node:test` ; Python 3.13, Pillow/numpy, pytest ; `essai/verifier.py`.

**Spec :** `docs/superpowers/specs/2026-12-23-combat-decor-design.md`

## Global Constraints
- Palette `assets/palette.json`, sans tramage ; zoom entier à l'arrêt ; GPU < 120 Mo ; aucune texture > 4096 px.
- Vue de jeu 393 × 852 (360 à 440 × 640 à 956 sans bord visible) ; chevalier k = 5, monstres k = 1, échelle 1.
- Règles, gestes, fenêtres, sons, transition et interface inchangés (`moteur.js` n'est pas modifié).
- Textes en français ; aucun seuil du vérifieur relâché.

## Review Focus
1. Écran plus large ou plus haut que l'iPhone 15 : pas de bord de l'image visible, y compris pendant une secousse.
2. Groupe de 3 : chaque monstre reste identifiable et la cible marquée visible.
3. Le roi et le geôlier (×1,3 et ×1,18) : ni coupés, ni sous la barre de vie, épée comprise.
4. Image du décor en échec ou lente : le combat s'ouvre quand même (couleur unie), sans écran noir prolongé.
5. Chiffres, anneau de geste et éclats restent sur les personnages, à zoom 1.

### Task 1 : Décor peint, places et caméra

**Files :** Create `tools/pixel/fond_combat.py`, `tools/tests/test_fond_combat.py`, `assets/fonds/{crypte.png,index.json}` ; Modify `essai/combat/{arene,camera,scene}.js` et leurs tests, `essai/main.js` et `essai/niveau/aventure.js` (étage transmis, préchargement), `essai/verifier.py`, `README.md`.

**Interfaces :** `backdropFor(floorIndex) -> 'crypte'|'geoles'|'trone'`, repli sur `crypte` si absent de `assets/fonds/index.json` = `{ crypte: { file, w, h, top: 10, fill: '#rrggbb', torches: [{x, y}] } }` (pixels du monde) ; `SHOTS` inchangé.

- [ ] **Step 1 : Tests** : le script réduit 1024 × 1536 à 573 × 860, n'emploie que des couleurs de la palette et se rejoue à l'identique ; `backdropFor` et son repli ; `homeOf` donne les pieds de la maquette à ± 6 px à 393 × 852 ; tous les plans au zoom 1 sauf `final` et `scream` au zoom 2 ; en plan large, chevalier et 3 monstres (roi compris) tiennent dans la bande d'action à 360, 393 et 440 px de large ; aucun plan, secousse comprise, ne montre un bord de l'image.
- [ ] **Step 2 :** FAIL. **Step 3 :** implémenter ; retirer le code et les textures d'arène isométrique devenus inutiles. **Step 4 :** PASS ; vérifieur entièrement vert ; captures regardées : 1 goule, groupe de 3, geôlier, roi, coup en cours, coup final, parade, mort. **Step 5 :** commit.
