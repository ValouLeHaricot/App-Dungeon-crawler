# Task 2 — Fabrique : animations de combat du chevalier — rapport

Status : DONE_WITH_CONCERNS. Commit `146fb38` sur `combat`.

## Ce qui a été fait

### `tools/factory/rig.py` — `import_actions`
- **Les os se correspondent sans tenir compte du préfixe, de la casse ni des zéros de tête** (`bone_key` : `mixamorig:LeftArm` = `LeftArm`, `Spine01` = `Spine1`).
- **`match_bones`** : une famille d'os numérotés, présente en même nombre des deux côtés, est appariée dans l'ordre de la profondeur. La Crypte numérote la colonne depuis le haut (Hips → Spine02 → Spine01 → Spine), Mixamo depuis le bas (Hips → Spine → Spine1 → Spine2). Un appariement par le nom seul croisait la colonne. Le journal l'affiche : `Spine → mixamorig:Spine2, Spine02 → mixamorig:Spine`.
- **Les poses de repos ne sont pas compatibles** (vérifié sur les vrais fichiers) :
  - La Crypte est en A (bras baissés), Meshy en T.
  - Les orientations des os diffèrent de 130 à 220° sur les bras et les jambes (les rolls ne sont pas les mêmes).
  - L'armature de La Crypte est à l'échelle 0,01 ; hanches à 1,011 m contre 1,091 m.
  - Rejouer les rotations relatives au repos (« rest-pose delta » pur) aurait laissé les bras de Meshy à l'horizontale. J'ai donc mis en place un **reciblage image par image** (`_retarget`).
- **Formule du reciblage** : rotation monde R = Rsrc · Rsrc_repos⁻¹ · C · Rcorps_repos.
  - C est la plus petite rotation qui amène la direction de l'os du corps au repos (tête → queue) sur celle de l'os source au repos.
  - Les hanches se déplacent comme dans la source, mises à l'échelle du rapport des hauteurs de hanches.
  - Les rotations de tous les os sont écrites (quaternions, interpolation linéaire, une clé par image de scène plus la dernière clé). Sinon, un os non animé garderait la pose de l'action précédente.
- **Même repos à 1° près** (cas R31, heros_corps → heros_torse_nu) : les courbes sont gardées telles quelles et seulement renvoyées sur les os du corps. Un test vérifie qu'elles sont identiques.
- **La Crypte n'a pas d'os de doigts** (elle serre le poing en déformant le maillage dans le code). Les os sous les mains du corps prennent donc la pose du poing le plus fermé trouvé dans les actions propres du corps (`_tightest_fist`). Sur le vrai héros : « Spartan_Kick », image 1,4.
  - La prise de l'épée (R30) est mesurée sur ce poing, pendant `attack` de La Crypte.

### Bouclier par action
- `SHIELD_POSES = {parry, block : ShieldPose(1.0, "forward")}`. Les autres actions gardent `SHIELD_LOCOMOTION = (0.3, "outward")`, inchangée : les planches idle/walk d'exploration restent les mêmes.
- `orient_shields(armature, action, anim)` :
  - réécrit les poids des groupes de sommets bras / avant-bras à chaque action (`_set_shield_share`) ;
  - vise en mode « forward » l'avant du torse, qui tourne avec lui à chaque image (os du torse = plus proche ancêtre `spine`/`chest` de l'avant-bras : `mixamorig:Spine2`). En mode « outward », la visée reste fixe dans le monde, comme avant.
- `use_action(armature, action, anim=None)` : le nom logique choisit la tenue, à défaut le nom de l'action. `render.py` le passe partout : cadrage, rendu, aperçu, dérive des hanches.

### Autres fichiers
- `__main__.py` : `--dirs` existait déjà (tâche monstres, 10bfafb) ; rien à changer.
- `tools/fabriquer_heros.sh` : nouvelle cible `combat`.
  - Options : `--anims-from ../incoming/crypte/hero.glb`, animations `idle,attack,slashr,upper,thrust,finish,dodge,parry,block,hit,death,run`, `--dirs 5 --fps 10 --in-place --keep-root-motion death` (comme La Crypte : character.js KEEP_ROOT_MOTION), sortie `assets/hero-combat/`.
  - Le dossier n'est remplacé qu'en cas de succès.
- Rendu fait : `assets/hero-combat/` (7 calques + index.json), commité. `dirs: [5]` pour chaque animation ; `directions` vaut toujours 8 dans le JSON (même convention que les monstres).

## Mémoire (MiB = w·h·4 / 2²⁰), tous côtés ≤ 4096

| Calque | Taille (px) | MiB |
|---|---|---|
| corps | 2864×1269 | 13,9 |
| casque_1 | 974×328 | 1,2 |
| casque_2 | 904×322 | 1,1 |
| plastron_1 | 1366×892 | 4,6 |
| plastron_2 | 2326×656 | 5,8 |
| epee_1 | 884×813 | 2,7 |
| bouclier_1 | 854×534 | 1,7 |

- Tenue la plus lourde (corps + casque_1 + plastron_2 + épée + bouclier) : **25,4 MiB**, sous les 60 Mo du brief.
- Avec goule, squelette et geôlier : **84,0 MiB**. Avec le roi seul : **76,4 MiB**. Les deux sont sous 120.
- Images par animation à 10 i/s : idle 17, attack 16, slashr 33, upper 33, thrust 31, finish 44, dodge 15, parry 19, block 36, hit 17, death 36, run 7.
- Le rendu complet a pris environ 16 min (1 direction).

## Tests (TDD)
- **RED** (`python3 -m pytest -q tests/test_rig.py -k "prefix or retarget or fingers or same_skeleton or parry"`) : 6 échecs attendus.
  - `RigError: aucun os commun avec le corps` pour les tests préfixe, reciblage et doigts.
  - Courbes différentes pour le même squelette (première version du test, réécrite ensuite pour comparer à l'action source chargée seule).
  - `TypeError: use_action() takes 2 positional arguments` pour les deux tests bouclier.
  - `test_numbered_spine_bones_are_paired_by_depth_not_by_number` : RED par `ImportError match_bones`, puis GREEN.
- **GREEN** :
  - `python3 -m pytest -q` (tools/) : **145 passed**, sortie propre.
  - `node --test essai/*.test.js` : **23 pass**.
- Nouveaux tests :
  - `test_rig.py` : `test_import_actions_matches_bones_without_prefix` ; `test_import_actions_retargets_a_skeleton_with_another_rest_pose` (source en A à 60°, directions des 6 os à < 2° sur 3 images) ; `test_retargeted_actions_close_the_fingers_the_source_does_not_have` ; `test_actions_of_the_same_skeleton_are_kept_as_they_are` ; `test_shield_guards_forward_on_the_forearm_in_parry_and_block[parry|block]` (torse tourné de 40° : face à < 8° de l'avant du torse, pointe à < 10° de l'avant-bras, poids 1,0 puis 0,3 en repassant en marche) ; `test_numbered_spine_bones_are_paired_by_depth_not_by_number`.
  - `test_render.py` : `test_render_only_requested_directions` (rendu et CLI `--dirs 5`). **Il est passé du premier coup** : la fonction existait déjà, donc pas de RED observable.
- Fixtures (`tests/fixtures.py`) :
  - `make_test_character(arm_drop_deg=…)` donne une pose de repos en A ;
  - `ARM_ACTIONS` accepte plusieurs os par action (rotations monde composées avec l'ancêtre animé), ce qui ajoute l'action « parade ».
- `test_actions_from_a_different_skeleton_are_refused` : le préfixe `autre:` est devenu `autre_`. Avec la nouvelle règle, `autre:` est justement un préfixe ignoré ; le test garde son but (squelette sans os commun).

## Contrôle visuel (planches dans /tmp/c2/)
Fichiers : `full_slashr_*.png`, `full_guard_*.png`, `z6_pick.png` (slashr ×5), `lo_a.png`, `lo_b.png`.
- **Épée** : dans le poing sur toutes les images de slashr, thrust et finish ; la poignée est dans la main fermée.
- **Armures** : elles suivent (casque, plastron) sur slashr, finish, dodge et death.
- **Parry / block** : le bouclier est devant le torse, sur l'avant-bras, et donc caché par le corps vu en k = 5 (le chevalier tourne le dos à la caméra).
  - Mesures sur les vrais fichiers : axe / avant-bras 0° ; face / avant du torse 25° (parry) et 17° (block). Le relevé de la revue donnait 19° et 21°.
- **slashr** : bouclier visible en armé, face vers l'extérieur, cohérent. Moyennes : axe 47° de l'avant-bras, face 122° de l'avant du torse.
- **death** : bouclier sous le corps à la fin, plausible (axe 60°).
- **dodge** : correct (axe 34°, face 33°).

## Points d'attention
1. **La tenue à 0,3 / extérieur est conçue pour la marche de Meshy.** Avec les coudes très pliés de La Crypte, l'axe du bouclier reste à 28–61° de l'avant-bras en moyenne, sur toutes les actions autres que parry et block.
   - La Crypte elle-même attache le bouclier à 100 % sur LeftForeArm et le réoriente au vol (`makeShieldAim`). Elle range aussi `idle` dans GUARD avec block et parry.
   - Vu de dos en k = 5, c'est peu visible. Mais une tenue « combat » pour idle (et peut-être toutes les actions de La Crypte) mériterait une décision.
   - Difficulté : les clés de `SHIELD_POSES` sont des noms logiques ; « idle » désigne aussi l'idle d'exploration (Idle_11), qui doit rester inchangé. Il faudrait une table propre à la cible combat.
2. **La correction C** est une rotation de direction seule (la torsion vient du repos du corps). C'est juste pour les membres, mais pour les mains, la torsion du poignet dépend du roll de chaque fichier. L'épée tombe bien dans le poing sur les planches.
3. **Déplacement retiré « sur place »** : idle 0,45 m vient d'un décalage constant des hanches dans les clips de La Crypte (0,39 m dès l'image 0), pas d'un défaut du reciblage. Les autres valeurs (hit 1,14 m, thrust 1,33 m, finish 1,31 m) sont des déplacements réels, retirés comme le fait La Crypte.

## Fichiers modifiés
- `tools/factory/rig.py`
- `tools/factory/render.py`
- `tools/fabriquer_heros.sh`
- `tools/tests/fixtures.py`
- `tools/tests/test_rig.py`
- `tools/tests/test_render.py`
- `tools/tests/test_anims.py`
- `assets/hero-combat/*` (nouveau)

---

# Correctifs, tour 1 (rulings C15, C16)

## Ce qui a changé

### C15 — tenue de combat du bouclier
- Nouvelle option `--shield-hold combat`, aussi dans `RenderSpec.shield_hold` et `attach_equipment(shield_hold=…)`. Elle n'est passée que par la cible `fabriquer_heros.sh combat`.
- La valeur par défaut `locomotion` garde la tenue de la tâche 8e (0,3 sur l'avant-bras, face vers l'extérieur). `assets/hero/` n'est ni re-rendu ni modifié : `git diff HEAD -- assets/hero` est vide.
- La table `SHIELD_HOLDS` règle la question de la clé `idle` partagée entre exploration et combat :
  - `locomotion` : parry et block en garde, tout le reste dans la tenue de la locomotion.
  - `combat` : toutes les actions à 100 % sur l'avant-bras, avec trois visées.
- Visées de la tenue de combat (aim `chest` : l'avant du torse, tourné de `outward_deg` vers l'extérieur du bras, et qui suit la rotation du torse) :
  - **Garde** (idle, parry, block) : SHIELD_GUARD_OUT_DEG = 50°.
  - **Frappe** (attack, slashr, upper, thrust, finish) : 12°.
  - **Reste** (run, dodge, hit, death) : 76°.
  - 12° et 76° sont les angles du `makeShieldAim` de La Crypte (gear.js) : n = L(1 − 0,75 g) + F(0,25 + 0,9 g). Frappe : atan(0,25 / 1,15) ; g = 0 : atan(1 / 0,25).
- **Roulis visé à chaque image.** En combat, le bouclier pend d'un os `Bouclier_roulis`, enfant de l'avant-bras et placé sur l'axe coude → poignet du repos. Son roulis φ est calculé à chaque image et écrit dans l'action (`_key_shield_roll`), comme La Crypte qui vise à chaque image.
  - φ est déroulé pour rester continu, et il est gardé quand la visée tombe presque dans l'axe de l'avant-bras.
  - Pourquoi : sans ça, un roulis unique par action laissait le bouclier de chant, en planche, en thrust (images 16 à 20, bras gauche tendu).
  - La tenue de la locomotion garde son roulis unique par action, comme avant.

### C16 — garde lisible en k = 5
Pixels du bouclier mesurés en k = 5. « Visibles » : après le test de profondeur contre le corps, casque_1, plastron_1 et épée. « Hors silhouette » : là où aucun autre calque n'est opaque. Essai à 2 i/s.

| Angle | idle (visibles / hors sil.) | parry | block |
|---|---|---|---|
| 0° | 342 / 320 | 165 / 137 | 79 / 69 |
| 50° | 389 / 383 | 283 / 247 | 125 / 118 |
| 75° | 364 / 358 | 270 / 235 | 120 / 117 |
| 90° | ≈ 350 | ≈ 270 | ≈ 125 |

- J'ai retenu **50°**, le meilleur des angles essayés.
- Atlas final, par image :

| Animation | Visibles (min / moyenne) | Hors silhouette (min / moyenne) |
|---|---|---|
| idle | 366 / 385 | 358 / 381 |
| parry | 273 / 282 | 228 / 259 |
| block | 67 / 111 | 67 / 106 |

- Le bouclier fait environ 450 à 730 px au total.

## Tests
- **RED** (tests écrits avant la mise en place de la tenue de combat, lancés contre l'ancien code avec `git stash push factory/`) : 10 échecs, `TypeError: attach_equipment() got an unexpected keyword argument 'shield_hold'` et `ImportError: SHIELD_GUARD_OUT_DEG`.
- **RED** du roulis par image (os de roulis désactivé) : `test_combat_hold_rolls_the_shield_at_every_frame` donne une face à **55°** de la visée au lieu de < 6°.
- **GREEN** :
  - `cd tools && python -m pytest tests -q -W error` : **153 passed**, aucun saut.
  - `node --test essai/*.test.js essai/*/*.test.js` : **76 pass, 0 fail**.
- Tests nouveaux ou modifiés (`tools/tests/test_rig.py`) :
  - `test_shield_guard_is_on_the_forearm_facing_forward_turned_outward` : couples parry/block × locomotion/combat, plus idle × combat. Face à < 8° de l'avant du torse tourné de 50° vers l'extérieur, alors que le torse tourne de 40° ; pointe dans l'axe de l'avant-bras ; repasser en marche rend 0,3 en locomotion et 1,0 en combat.
  - `test_combat_hold_puts_the_shield_on_the_forearm_for_every_action[idle|attack|run]` : combat 1,0, défaut 0,3.
  - `test_combat_hold_rolls_the_shield_at_every_frame` : nouvelle action de fixture « vrille », bras qui tourne de 110° ; face à < 6° au début, au milieu et à la fin ; bouclier rigide.
  - `test_unknown_shield_hold_is_rejected`.

## Re-rendu de `assets/hero-combat/` (environ 18 min)
- Mémoire, en MiB :

| Calque | Taille (px) | MiB |
|---|---|---|
| corps | 2070×1786 | 14,1 |
| casque_1 | 646×502 | 1,2 |
| casque_2 | 924×322 | 1,1 |
| plastron_1 | 1376×891 | 4,7 |
| plastron_2 | 1462×1062 | 5,9 |
| epee_1 | 938×786 | 2,8 |
| bouclier_1 | 1196×429 | 2,0 |

- Tenue la plus lourde : **26,0 MiB**. Avec les 3 monstres : **84,6**. Avec le roi : **77,0**. Tous les côtés ≤ 4096.
- Le cadre est un peu plus haut qu'avant : le bouclier s'écarte davantage, et l'atlas du corps a été réempaqueté.
- Planches k = 5 composées avec le test de profondeur, dans `/tmp/c2/` : `r3_strikes_*.png` (attack, slashr, thrust), `r3_guard_*.png`, `r3_other_*.png`, `garde_0_vs_50.png` (bouclier teinté en rouge, sans casque).
  - attack et slashr : plus de bouclier couché en collier sur les épaules ; il reste sur l'avant-bras.
  - thrust : bras tendu, bouclier vu de face (disque) au lieu d'une planche.
  - idle : bouclier bien visible à gauche du corps.

## Points d'attention
- **Block reste faible** : 67 à 166 px visibles, environ 15 à 20 % du bouclier. Les bras croisés au-dessus de la tête mettent le bouclier derrière le casque vu de dos, quel que soit l'angle (0 à 90° essayés). Ce n'est corrigeable qu'en changeant la pose, par exemple un décalage du bras, ce qui sort de la règle. Parry est lisible mais petit, derrière la tête.
- La tenue de combat ajoute un os `Bouclier_roulis` à l'armature, avec des clés écrites dans chaque action jouée. Ce n'est le cas que si la tenue est `combat`.
- Les 12° et 76° reprennent la formule de La Crypte, appliquée à l'avant du torse plutôt qu'à l'avant de la racine.

## Fichiers modifiés (ce tour)
- `tools/factory/rig.py`
- `tools/factory/render.py`
- `tools/factory/__main__.py`
- `tools/fabriquer_heros.sh`
- `tools/tests/fixtures.py`
- `tools/tests/test_rig.py`
- `assets/hero-combat/*`
