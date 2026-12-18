# Premier essai visuel — prompts à générer

Ce document contient tous les prompts pour le premier essai. Tu n'as rien d'autre à faire que **générer et ranger les fichiers** : le nettoyage et l'assemblage sont faits par les outils.

Les prompts sont en anglais (c'est ce que comprennent le mieux les générateurs) : copie chaque bloc **tel quel**.

## Où ranger les fichiers

- Images du décor (ChatGPT) → `incoming/decor/<nom>.png`
- Modèles 3D (Meshy) → `incoming/meshy/<nom>.glb`

Le nom du fichier est le titre de chaque prompt, exactement, en minuscules, avec l'extension indiquée.

## Partie 1 — Décor 2D avec ChatGPT (12 images)

**Pour chaque image :**

1. Ouvre une **nouvelle conversation** (pour que les générations ne se contaminent pas).
2. **Joins le concept art** `docs/superpowers/specs/ref/concept-chevalier-torches.png` au message, puis colle le prompt.
3. Vérifie : un seul objet, **fond uni magenta** (#FF00FF, aucun autre élément dans le fond), pas d'ombre sur le sol, lumière chaude venant de la gauche, même vue que le concept. Si ce n'est pas le cas, redemande en ajoutant une phrase (ex. « the background must be one flat magenta color »).
4. Télécharge en **PNG** (pas JPEG) et enregistre sous le nom indiqué. Ne retouche rien : ne redimensionne pas, ne recadre pas.

Le magenta peut être légèrement irrégulier, ce n'est pas grave ; le nettoyage s'en occupe. Ce qui compte : l'objet seul, bien centré, entier.

### Décor 1/12 — `sol_dalles_a.png`

```text
One isolated floor patch of the dungeon, a single isometric diamond-shaped slab of 2x2 worn brown and grey flagstones with cracks, dust and subtle dark dirt, top face plus a thin visible stone edge on the two front sides. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 2/12 — `sol_dalles_b.png`

```text
One isolated floor patch of the dungeon, a single isometric diamond-shaped slab of 2x2 irregular flagstones, more weathered than a plain tile, with a few small dark red blood stains and small stone debris, top face plus a thin visible stone edge on the two front sides. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 3/12 — `mur_arriere_droit.png`

```text
One isolated straight dungeon wall segment running along the back-right edge of a room (its visible face looks toward the lower left), thick brown and grey stone blocks with mortar lines, a stone cap on top, one floor tile wide, standing on a thin floor edge. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 4/12 — `mur_arriere_coin.png`

```text
One isolated dungeon wall corner piece for the back corner of a room: two thick stone wall sections meeting at a right angle with a chunky square corner pillar of larger stone blocks, both inner faces visible toward the camera, brown and grey stone, stone cap on top. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 5/12 — `mur_avant_ruine.png`

```text
One isolated ruined low front wall segment of a dungeon, broken crenellated top with irregular crumbled stone blocks of different heights, dark grey and brown stone, rubble at the base, one floor tile wide. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 6/12 — `arche_grille.png`

```text
One isolated dungeon wall segment with a large round stone arch in the middle closed by a rusty iron portcullis grille with vertical and horizontal bars, thick stone pillars on both sides, brown and grey stone blocks, dark passage visible behind the bars, small cobwebs in the upper corners. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 7/12 — `pilier.png`

```text
One isolated square stone pillar of a dungeon: a thick column of stacked brown and grey stone blocks with a wider base block and a wider capital block on top, worn and chipped edges, a few cracks. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 8/12 — `torche_murale.png`

```text
One isolated wall-mounted torch on a small iron bracket, as attached to the side of a stone wall (include only a small patch of stone wall behind it), burning orange flame with a few bright yellow pixels, warm glow on the nearby stone. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 9/12 — `banniere_rouge.png`

```text
One isolated hanging cloth banner on a dark wooden rod with two small iron rings, dark red cloth with a pale beige cross emblem in the center, ragged torn zigzag lower edge, slightly faded and worn. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 10/12 — `coffre.png`

```text
One isolated closed treasure chest, brown wooden planks with iron bands and corner plates, curved lid, a small gold lock plate on the front, worn and scratched, like the chest in the concept art. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 11/12 — `tonneau.png`

```text
One isolated wooden barrel standing upright, dark brown staves with two iron hoops, slightly bulging, worn and stained, closed flat lid visible on top. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

### Décor 12/12 — `squelette_sol.png`

```text
One isolated human skeleton lying on its back on the ground, pale grey-beige bones with dark gaps, skull turned slightly toward the camera, arms and legs loosely spread, a few scattered bones nearby, drawn as it would lie flat on the floor in the isometric view. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no text, no border, no watermark.
```

## Partie 2 — Héros et équipement 3D avec Meshy (7 modèles)

**Pour chaque modèle :**

1. Dans Meshy, utilise **Text to 3D** (ou **Image to 3D** si tu préfères partir d'une image : joins alors le concept art et colle le prompt). Colle le prompt tel quel, laisse la texture activée.
2. Prends la meilleure des variantes proposées, puis lis la ligne « À vérifier avant l'export ».
3. Exporte en **GLB** et enregistre sous le nom indiqué.

**Important :**

- Seul le **corps du héros** passe par le rig automatique de Meshy (rig humanoïde). Il doit être exporté avec les 4 animations `idle`, `walk`, `attack`, `hit`.
- Les **pièces d'équipement** s'exportent **seules, sans rig, sans animation**. Elles doivent être à la bonne taille pour ce corps : si une pièce sort très grande ou très petite par rapport au corps, régénère-la plutôt que de la redimensionner (l'outil recale l'échelle, mais pas les proportions).

### Meshy 1/7 — `heros_corps.glb`

```text
A medieval knight character base body, human male, heroic sturdy proportions like a stylized game character (about 6.5 heads tall, broad shoulders, slightly large hands and boots), standing in a strict symmetrical T-pose facing forward, arms straight out horizontally with palms down, legs straight and slightly apart, head looking forward. He wears only a padded gambeson undergarment in dull off-white and brown quilted canvas with long sleeves, a dark leather belt, brown leather boots and fingerless leather gloves; bare head with short dark hair, no beard. No armor, no helmet, no weapon, no shield, no cape, no accessories. Clean stylized hand-painted game character look with a warm muted palette (browns, beige, dark leather), matte materials, single watertight mesh, no base, no ground, no background.
```

**À vérifier avant l'export :** T-pose bien symétrique, bras horizontaux, mains vides, un seul maillage propre. Ensuite : Rigging → rig humanoïde automatique de Meshy, puis les animations idle, walk, attack, hit (une par une), puis export GLB avec les animations.

### Meshy 2/7 — `casque_1.glb`

```text
A medieval full great helm (closed bucket-shaped knight helmet) in polished steel with worn scratches, flat slightly rounded top, a horizontal eye slit and a vertical row of small breathing holes on the right side, a subtle rivet line along the edges, a small dark red cloth tuft accent on top. Game asset of the helmet only, floating alone: no head, no body, no neck, no stand, no background. Sized and positioned for the head of a stylized heroic human character about 6.5 heads tall (helmet about one head tall, slightly larger than a bare head), eye slit facing forward (+Z), centered on the vertical axis. Stylized hand-painted look, matte warm grey steel, single mesh.
```

**À vérifier avant l'export :** Casque seul (pas de tête), fente des yeux vers l'avant, taille un peu plus grande qu'une tête. Ne PAS rigger ; export GLB sans animation.

### Meshy 3/7 — `casque_2.glb`

```text
A medieval open-faced kettle hat helmet (wide-brimmed iron war hat) with a rounded dome, a flat wide brim, a short nose guard, small rivets, weathered dark grey iron with slight rust, and a thin leather chin strap hanging on both sides. Silhouette clearly different from a closed great helm. Game asset of the helmet only, floating alone: no head, no body, no neck, no stand, no background. Sized and positioned for the head of a stylized heroic human character about 6.5 heads tall (helmet about one head tall including the brim), front facing forward (+Z), centered on the vertical axis. Stylized hand-painted look, matte metal in warm grey and brown tones, single mesh.
```

**À vérifier avant l'export :** Casque seul, silhouette bien différente du premier (bord large, visage dégagé), nez vers l'avant. Ne PAS rigger ; export GLB sans animation.

### Meshy 4/7 — `plastron_1.glb`

```text
A medieval knight plate cuirass armor for the torso: polished steel breastplate with segmented plate shoulder pauldrons, upper-arm guards and a short plate skirt hanging at the hips, worn scratched steel, a leather belt at the waist, and a dark red cloth tabard with ragged lower edge worn over the plate at the front and back, with a small pale beige cross emblem on the chest. Game asset of the armor only, shaped as if worn by an invisible body in a T-pose with arms stretched out horizontally, hollow inside: no body, no head, no hands, no legs, no stand, no background. Sized and positioned for a stylized heroic human character about 6.5 heads tall with broad shoulders, front facing forward (+Z). Stylized hand-painted look, matte steel in warm grey tones with red cloth, single mesh.
```

**À vérifier avant l'export :** Armure seule en T-pose, épaules au bon écart, intérieur creux, tabard rouge devant et derrière. Ne PAS rigger ; export GLB sans animation.

### Meshy 5/7 — `plastron_2.glb`

```text
A medieval chainmail hauberk for the torso: a long-sleeved mail shirt reaching mid-thigh with a mail coif collar around the neck, fine interlocking ring texture in dull dark grey steel, a plain dark brown leather belt at the waist. Game asset of the armor only, shaped as if worn by an invisible body in a T-pose with arms stretched out horizontally, hollow inside: no body, no head, no hands, no legs, no stand, no background. Sized and positioned for a stylized heroic human character about 6.5 heads tall with broad shoulders, front facing forward (+Z). Stylized hand-painted look, matte cold grey metal with brown leather, single mesh.
```

**À vérifier avant l'export :** Cotte de mailles seule en T-pose, bras horizontaux, intérieur creux, même échelle que l'autre plastron. Ne PAS rigger ; export GLB sans animation.

### Meshy 6/7 — `epee_1.glb`

```text
A medieval one-handed longsword: straight double-edged steel blade with a central fuller groove and a pointed tip, plain steel crossguard, leather-wrapped grip, round steel pommel, slightly worn polished steel with a warm grey tone. Game asset of the sword only, floating alone: no hand, no sheath, no stand, no background. Sized for a stylized heroic human character about 6.5 heads tall with broad shoulders (total length about 3 heads: blade about 2 heads, grip and guard about 1 head). Held vertically with the blade pointing up (+Y), the center of the grip at the origin, the flat of the blade facing forward (+Z). Stylized hand-painted look, matte steel, single mesh.
```

**À vérifier avant l'export :** Épée seule, lame vers le haut, poignée au centre du modèle (là où la main la tient). Ne PAS rigger ; export GLB sans animation.

### Meshy 7/7 — `bouclier_1.glb`

```text
A medieval heater shield (flat-topped, narrowing to a point at the bottom) in dark painted wood with a steel rim, the face painted dark charcoal grey with a heraldic rampant lion in worn gold-orange paint, small scratches and dents, a leather arm strap and handle on the back. Game asset of the shield only, floating alone: no arm, no hand, no stand, no background. Sized for a stylized heroic human character about 6.5 heads tall with broad shoulders (shield about 2.5 heads tall and 1.5 heads wide). Upright, face with the lion toward the front (+Z), strap side toward the back (-Z), center of the back handle at the origin. Stylized hand-painted look, matte materials, single mesh.
```

**À vérifier avant l'export :** Bouclier seul, face (le lion) vers l'avant, sangle au dos. Ne PAS rigger ; export GLB sans animation.

## Récapitulatif

Quand tout est généré, tu dois avoir **12 PNG** dans `incoming/decor/` et **7 GLB** dans `incoming/meshy/`. Préviens-moi, je lance la suite.
