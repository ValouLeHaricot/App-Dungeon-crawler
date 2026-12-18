# Premier essai visuel — prompts à générer

> **Mis à jour le 18/12/2026 (après relecture)** — si tu as déjà commencé à générer, seuls ces points changent :
> - **Héros (`heros_corps`)** : garde le squelette humanoïde proposé par défaut par Meshy (modèle **Mixamo**) et, à l'export, choisis **Download → GLB → Animation : « All Added »** ; sinon Meshy n'exporte que l'animation affichée à l'écran.
> - **Épée (`epee_1`)** : la **lame pointe vers l'avant** (vers le regard du personnage, +Z), plus vers le haut ; la poignée est près du pommeau. Si tu l'as déjà générée lame en haut, régénère-la avec le nouveau prompt.
> - Le décor ChatGPT et les autres pièces Meshy ne changent pas.

Ce document contient tous les prompts pour le premier essai. Tu n'as rien d'autre à faire que **générer et ranger les fichiers** : le nettoyage et l'assemblage sont faits par les outils.

Les prompts sont en anglais (c'est ce que comprennent le mieux les générateurs) : copie chaque bloc **tel quel**.

## Où ranger les fichiers

- Images du décor (ChatGPT) → `incoming/decor/<nom>.png`
- Modèles 3D (Meshy) → `incoming/meshy/<nom>.glb`

Le nom du fichier est le titre de chaque prompt, exactement, en minuscules, avec l'extension indiquée.

## Partie 1 — Décor 2D avec ChatGPT (12 images)

**Pour chaque image :**

0. Génère **`sol_dalles_a` en premier**. Ensuite, pour **chaque mur, l'arche et le pilier**, joins son résultat **en plus** du concept art, comme référence d'échelle.
1. Ouvre une **nouvelle conversation** (pour que les générations ne se contaminent pas).
2. **Joins le concept art** `docs/superpowers/specs/ref/concept-chevalier-torches.png` au message, puis colle le prompt.
3. Vérifie : un seul objet, **fond uni magenta** (#FF00FF, aucun autre élément dans le fond), pas d'ombre sur le sol, lumière chaude venant de la gauche, même vue que le concept. Si ce n'est pas le cas, redemande en ajoutant une phrase (ex. « the background must be one flat magenta color »).
4. Si l'image paraît lissée ou floue, ou si les pixels sont irréguliers (tailles différentes, dégradés), **relance la génération**.
5. Télécharge en **PNG** (pas JPEG) et enregistre sous le nom indiqué. Ne retouche rien : ne redimensionne pas, ne recadre pas.

Le magenta peut être légèrement irrégulier, ce n'est pas grave ; le nettoyage s'en occupe. Ce qui compte : l'objet seul, bien centré, entier.

### Décor 1/12 — `sol_dalles_a.png`

```text
One isolated floor patch of the dungeon, a single isometric diamond-shaped slab of 2x2 worn brown and grey flagstones with cracks, dust and subtle dark dirt, top face plus a thin visible stone edge on the two front sides. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 2/12 — `sol_dalles_b.png`

```text
One isolated floor patch of the dungeon, a single isometric diamond-shaped slab of 2x2 irregular flagstones, more weathered than a plain tile, with a few small dark red blood stains and small stone debris, top face plus a thin visible stone edge on the two front sides. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 3/12 — `mur_arriere_droit.png`

```text
One isolated straight dungeon wall segment running along the back-right edge of a room (its visible face looks toward the lower left), thick brown and grey stone blocks with mortar lines, a stone cap on top, one floor tile wide, standing on a thin stone base slab exactly one floor tile wide. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 4/12 — `mur_arriere_coin.png`

```text
One isolated dungeon wall corner piece for the back corner of a room: two thick stone wall sections meeting at a right angle with a chunky square corner pillar of larger stone blocks, both inner faces visible toward the camera, brown and grey stone, stone cap on top. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 5/12 — `mur_avant_ruine.png`

```text
One isolated ruined low front wall segment of a dungeon, broken crenellated top with irregular crumbled stone blocks of different heights, dark grey and brown stone, rubble at the base, one floor tile wide. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 6/12 — `arche_grille.png`

```text
One isolated dungeon wall segment with a large round stone arch in the middle closed by a rusty iron portcullis grille with vertical and horizontal bars, thick stone pillars on both sides, standing on a thin stone base slab exactly one floor tile wide, brown and grey stone blocks, dark passage visible behind the bars, small cobwebs in the upper corners. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 7/12 — `pilier.png`

```text
One isolated square stone pillar of a dungeon: a thick column of stacked brown and grey stone blocks with a wider base block and a wider capital block on top, worn and chipped edges, a few cracks. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 8/12 — `torche_murale.png`

```text
One isolated wall-mounted torch on a small iron bracket, as attached to the side of a stone wall (include only a small patch of stone wall behind it), burning orange flame with a few bright yellow pixels, the stone just behind the flame lit warm orange. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 9/12 — `banniere_rouge.png`

```text
One isolated hanging cloth banner on a dark wooden rod with two small iron rings, dark red cloth with a pale beige cross emblem in the center, ragged torn zigzag lower edge, slightly faded and worn. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 10/12 — `coffre.png`

```text
One isolated closed treasure chest, brown wooden planks with iron bands and corner plates, curved lid, a small gold lock plate on the front, worn and scratched, like the chest in the concept art. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 11/12 — `tonneau.png`

```text
One isolated wooden barrel standing upright, dark brown staves with two iron hoops, slightly bulging, worn and stained, closed flat lid visible on top. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

### Décor 12/12 — `squelette_sol.png`

```text
One isolated human skeleton lying on its back on the ground, pale grey-beige bones with dark gaps, skull turned slightly toward the camera, arms and legs loosely spread, a few scattered bones nearby, drawn as it would lie flat on the floor in the isometric view. Isometric 2:1 dungeon pixel art, chunky detailed pixels on a clean uniform pixel grid (every pixel the same size, no anti-aliasing, no blur, no smooth gradients), same camera angle and viewpoint as the attached concept art (about 30 degrees elevation, seen from the front), same art style, colors and mood as the attached concept art: dark medieval dungeon, brown and grey stone blocks, warm orange torchlight coming from the left, deep dark shadows, muted earthy palette, red only for banners and small accents. Single isolated object, centered, fully visible and not cropped, on a flat uniform pure magenta background (#FF00FF) with nothing else in the background, no floor around it, no cast shadow on the ground, no glow, halo or light bleeding into the background (flames and edges keep hard pixel edges against the magenta), no text, no border, no watermark.
```

## Partie 2 — Héros et équipement 3D avec Meshy (7 modèles)

**Pour chaque modèle :**

1. Dans Meshy, utilise **Text to 3D** (ou **Image to 3D** si tu préfères partir d'une image : joins alors le concept art et colle le prompt). Colle le prompt tel quel, laisse la texture activée. Les prompts Meshy sont volontairement courts (limite de 600 caractères) ; si Meshy propose aussi un champ de prompt de texture, tu peux y mettre les détails de couleur et de matière (800 caractères maximum).
2. Prends la meilleure des variantes proposées, puis lis la ligne « À vérifier avant l'export ».
3. Exporte en **GLB** et enregistre sous le nom indiqué.

**Important :**

- Seul le **corps du héros** passe par le rig automatique de Meshy (rig humanoïde ; garde le modèle de squelette proposé par défaut, **Mixamo**). Il doit être exporté avec les 4 animations `idle`, `walk`, `attack`, `hit` **dans un seul GLB** : **Download → GLB → Animation : « All Added »** (sinon Meshy n'exporte que l'animation en cours). Les noms d'animation de Meshy (ex. « Walking », « Idle_03 ») n'ont pas besoin d'être renommés : note simplement lesquelles tu as choisies pour idle, walk, attack et hit. Choisis une marche **sur place** (« in place ») si Meshy le propose.
- Les **pièces d'équipement** s'exportent **seules, sans rig, sans animation**. Elles doivent être à la bonne taille pour ce corps : si une pièce sort très grande ou très petite par rapport au corps, régénère-la plutôt que de la redimensionner (l'outil recale l'échelle, mais pas les proportions).

### Meshy 1/7 — `heros_corps.glb`

```text
Medieval knight character base body, stylized heroic game proportions, about 6.5 heads tall, broad shoulders, strict symmetrical T-pose facing forward, arms straight out horizontally, palms down, legs slightly apart. Wears only a padded off-white and brown quilted gambeson, dark leather belt, brown leather boots, fingerless gloves. Bare head, short dark hair, no beard. No armor, helmet, weapon, shield or cape. Hand-painted warm muted palette, matte, single clean mesh, no base.
```

**À vérifier avant l'export :** T-pose bien symétrique, bras horizontaux, mains vides, un seul maillage propre. Ensuite : Rigging → rig humanoïde automatique de Meshy (squelette par défaut **Mixamo**, ne le change pas), puis ajoute les animations idle, walk (sur place), attack, hit (une par une), puis **Download → GLB → Animation : « All Added »** pour avoir les 4 animations dans le même fichier. Dis-moi quel nom Meshy donne à chacune (ex. idle = « Idle_03 »).

### Meshy 2/7 — `casque_1.glb`

```text
Medieval full great helm, closed bucket-shaped knight helmet, polished worn steel, flat slightly rounded top, horizontal eye slit, vertical breathing holes on the right side, rivets, small dark red cloth tuft on top. Helmet only, floating alone, no head, no body, no stand. About one head tall, sized for a stylized heroic human 6.5 heads tall, eye slit facing forward. Hand-painted, matte warm grey steel, single mesh.
```

**À vérifier avant l'export :** Casque seul (pas de tête), fente des yeux vers l'avant (+Z), centré sur l'axe vertical, taille un peu plus grande qu'une tête. Ne PAS rigger ; export GLB sans animation.

### Meshy 3/7 — `casque_2.glb`

```text
Medieval open-faced kettle hat helmet, wide flat brim, rounded dome, short nose guard, small rivets, weathered dark grey iron with slight rust, thin leather chin strap. Silhouette clearly different from a closed great helm. Helmet only, floating alone, no head, no body, no stand. About one head tall including the brim, sized for a stylized heroic human 6.5 heads tall. Hand-painted, matte metal, single mesh.
```

**À vérifier avant l'export :** Casque seul, silhouette bien différente du premier (bord large, visage dégagé), nez vers l'avant (+Z), centré sur l'axe vertical. Ne PAS rigger ; export GLB sans animation.

### Meshy 4/7 — `plastron_1.glb`

```text
Medieval knight plate cuirass: polished worn steel breastplate, plate pauldrons, upper-arm guards, short plate skirt, leather belt, dark red cloth tabard with ragged hem over the plate front and back, small pale cross on the chest. Armor only, shaped for an invisible body in T-pose, arms out horizontally, hollow inside, no body, head, hands or legs. Sized for a stylized heroic human 6.5 heads tall, broad shoulders. Hand-painted, matte steel, red cloth, single mesh.
```

**À vérifier avant l'export :** Armure seule en T-pose, épaules au bon écart, intérieur creux (si Meshy sort un bloc plein au lieu d'une coque creuse, régénère au lieu d'exporter), tabard rouge devant et derrière, face vers l'avant (+Z). Ne PAS rigger ; export GLB sans animation.

### Meshy 5/7 — `plastron_2.glb`

```text
Medieval chainmail hauberk: long-sleeved mail shirt reaching mid-thigh, mail coif collar, fine interlocking rings in dull dark grey steel, plain dark brown leather belt. Armor only, shaped for an invisible body in T-pose, arms out horizontally, hollow inside, no body, head, hands or legs. Sized for a stylized heroic human 6.5 heads tall, broad shoulders. Hand-painted, matte cold grey metal, single mesh.
```

**À vérifier avant l'export :** Cotte de mailles seule en T-pose, bras horizontaux, intérieur creux, même échelle que l'autre plastron ; si Meshy sort un bloc plein au lieu d'une coque creuse, régénère au lieu d'exporter, face vers l'avant (+Z). Ne PAS rigger ; export GLB sans animation.

### Meshy 6/7 — `epee_1.glb`

```text
Medieval one-handed longsword, straight double-edged steel blade with central fuller and pointed tip, plain crossguard, leather-wrapped grip, round pommel, slightly worn polished steel. Sword only, floating alone, no hand, no sheath, no stand. Total length about 3 heads, sized for a stylized heroic human 6.5 heads tall. Lying horizontal, blade pointing straight forward, pommel at the back. Hand-painted, matte steel, single mesh.
```

**À vérifier avant l'export :** Épée seule, couchée à l'horizontale, **lame vers l'avant** (+Z, dans le sens du regard du personnage : en T-pose, elle sera perpendiculaire au bras), pommeau vers l'arrière ; la main la tient près du pommeau. Si Meshy la sort lame vers le haut, ce n'est pas grave (l'outil la recouche), mais l'avant est préférable. Ne PAS rigger ; export GLB sans animation.

### Meshy 7/7 — `bouclier_1.glb`

```text
Medieval heater shield, flat top narrowing to a point, dark painted wood with steel rim, dark charcoal grey face with a heraldic rampant lion in worn gold-orange paint, scratches and dents, leather strap on the back. Shield only, floating alone, no arm, no hand, no stand. About 2.5 heads tall and 1.5 wide, sized for a stylized heroic human 6.5 heads tall. Hand-painted, matte, single mesh.
```

**À vérifier avant l'export :** Bouclier seul, face (le lion) vers l'avant (+Z), sangle au dos, poignée au centre de l'axe. Ne PAS rigger ; export GLB sans animation.

## Récapitulatif

Quand tout est généré, tu dois avoir **12 PNG** dans `incoming/decor/` et **7 GLB** dans `incoming/meshy/`. Préviens-moi, je lance la suite.
