"""Monstres de La Crypte dans la fabrique (combat, tâche 5) : textures JPG externes posées à côté du
GLB, déplacement intégré (root motion) retiré comme le fait La Crypte, directions choisies à l'emballage."""
import json
import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from pathlib import Path

from PIL import Image

from factory.enplace import strip_root_motion
from factory.pack import pack
from factory.rig import load_body
from factory.textures import apply_external_textures
from tests.fixtures import make_test_character, reset_scene


def _material_images(obj) -> dict:
    """{entrées du BSDF atteintes (jointes par +) : nom de fichier de l'image qui les alimente},
    en suivant les nœuds intermédiaires (gain, séparation des canaux, carte de normales)."""
    found = {}

    def reached(socket):
        names = set()
        for link in socket.links:
            node = link.to_node
            if node.type == "BSDF_PRINCIPLED":
                names.add(link.to_socket.name)
            else:
                for out in node.outputs:
                    names |= reached(out)
        return names

    for mat in obj.data.materials:
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image is not None:
                found["+".join(sorted(reached(node.outputs["Color"])))] = bpy.path.basename(node.image.filepath)
    return found


def test_external_jpg_textures_beside_the_glb_are_applied():
    """GLB sans texture (comme ceux de La Crypte) + <nom>_base.jpg, _mr.jpg, _normal.jpg à côté :
    couleur (sRGB), métal (bleu) et rugosité (vert) du _mr, carte de normales (non-couleur)."""
    reset_scene()
    glb = make_test_character()
    for suffix, rgb in (("base", (200, 30, 30)), ("mr", (0, 128, 255)), ("normal", (128, 128, 255))):
        Image.new("RGB", (8, 8), rgb).save(glb.with_name(f"{glb.stem}_{suffix}.jpg"))
    body, _ = load_body(glb)
    applied = apply_external_textures([body], glb)
    assert applied == ["base", "mr", "normal"]
    images = _material_images(body)
    assert images["Base Color"] == f"{glb.stem}_base.jpg"
    assert images["Metallic+Roughness"] == f"{glb.stem}_mr.jpg"
    assert images["Normal"] == f"{glb.stem}_normal.jpg"
    colorspaces = {bpy.path.basename(i.filepath): i.colorspace_settings.name for i in bpy.data.images}
    assert colorspaces[f"{glb.stem}_base.jpg"] == "sRGB"
    assert colorspaces[f"{glb.stem}_mr.jpg"] == colorspaces[f"{glb.stem}_normal.jpg"] == "Non-Color"


def test_without_external_textures_nothing_changes():
    reset_scene()
    glb = make_test_character()
    body, _ = load_body(glb)
    before = [n.type for m in body.data.materials for n in m.node_tree.nodes]
    assert apply_external_textures([body], glb) == []
    assert [n.type for m in body.data.materials for n in m.node_tree.nodes] == before


def _root_motion_action(armature, name: str, start_world, end_world):
    """Action qui déplace l'os racine de `start_world` à `end_world` (décalages monde depuis le repos)."""
    root = next(b for b in armature.pose.bones if b.parent is None)
    to_local = (armature.matrix_world.to_3x3() @ armature.data.bones[root.name].matrix_local.to_3x3()).inverted()
    ad = armature.animation_data or armature.animation_data_create()
    ad.action = bpy.data.actions.new(name)
    for frame, world in ((1, start_world), (11, end_world)):
        root.location = to_local @ Vector(world)
        root.keyframe_insert("location", frame=frame)
    root.location = (0, 0, 0)
    return ad.action, root


def _root_positions(armature, action, root):
    from factory.rig import use_action
    use_action(armature, action)
    out = []
    for f in (1, 6, 11):
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        out.append(np.array(armature.matrix_world @ root.head))
    return np.array(out)


def test_root_motion_is_removed_but_kept_for_falls():
    """Comme La Crypte : translation horizontale de la racine retirée (hauteur gardée) ; pour les
    animations listées (chutes), gardée mais repartant du repos (première image ramenée au repos)."""
    reset_scene()
    _, armature = load_body(make_test_character())
    rest = np.array(armature.matrix_world @ armature.data.bones[0].head_local)
    attack, root = _root_motion_action(armature, "attack", (0, 0, 0), (0.3, -0.8, 0.1))
    death, _ = _root_motion_action(armature, "death", (0.2, 0, 0), (0.2, 0.9, -0.5))
    before = _root_positions(armature, attack, root)
    assert np.linalg.norm(before[-1, :2] - rest[:2]) > 0.8
    drifts = strip_root_motion(armature, [attack, death], keep=("death",))
    assert set(drifts) == {"attack", "death"} and drifts["attack"] > 0.8
    after = _root_positions(armature, attack, root)
    assert np.abs(after[:, :2] - rest[:2]).max() < 1e-4
    assert math.isclose(after[-1, 2] - rest[2], 0.1, abs_tol=1e-4)
    fall = _root_positions(armature, death, root)
    assert np.abs(fall[0] - rest).max() < 1e-4
    assert np.allclose(fall[-1] - rest, (0.0, 0.9, -0.5), atol=1e-4)


def test_pack_keeps_one_entry_per_direction_and_lists_rendered_ones(tmp_path):
    """Rendu limité à k = 1 : 8 entrées de rectangles par animation (indice = direction), vides hors
    de `dirs`, et `dirs` écrit par animation."""
    cw, ch = 6, 5
    layer = tmp_path / "corps"
    (layer / "attack").mkdir(parents=True)
    for i in range(3):
        c = np.zeros((ch, cw, 4), np.uint8)
        c[1:3, 1:3] = (200, 100, 50 + i, 255)
        Image.fromarray(c).save(layer / "attack" / f"1_{i}.png")
        Image.new("L", (cw, ch), 90).save(layer / "attack" / f"1_{i}.depth.png")
    (tmp_path / "rendu.json").write_text(json.dumps({
        "cell": [cw, ch], "anchor": [3, 4], "fps": 12, "directions": 8, "dirs": [1],
        "anims": {"attack": {"frames": 3, "loop": False}}}))
    pack(layer, tmp_path / "a.png", tmp_path / "a.json")
    m = json.loads((tmp_path / "a.json").read_text())
    attack = m["anims"]["attack"]
    assert attack["dirs"] == [1] and len(attack["rects"]) == 8
    assert [len(r) for r in attack["rects"]] == [0, 3, 0, 0, 0, 0, 0, 0]
    assert all(r[2:4] == [2, 2] for r in attack["rects"][1])


def test_cli_renders_a_monster_in_its_combat_direction_only(tmp_path):
    from factory.__main__ import main
    reset_scene()
    body = make_test_character()
    out = tmp_path / "monstre"
    assert main(["--body", str(body), "--anims", "bend", "--hero-px", "24", "--scale", "1.5", "--dirs", "1",
                 "--in-place", "--keep-root-motion", "death", "--out", str(out)]) == 0
    m = json.loads((out / "corps.json").read_text())
    assert m["anims"]["bend"]["dirs"] == [1]
    assert [len(r) > 0 for r in m["anims"]["bend"]["rects"]] == [k == 1 for k in range(8)]
    assert json.loads((out / "index.json").read_text()) == {"calques": ["corps"]}


def test_cli_rejects_bad_directions(tmp_path, capsys):
    from factory.__main__ import main
    reset_scene()
    body = make_test_character()
    assert main(["--body", str(body), "--anims", "bend", "--dirs", "9", "--out", str(tmp_path / "o")]) == 1
    assert "directions" in capsys.readouterr().err


# --- accessoires de La Crypte (ruling C10) ------------------------------------------------------

def _world(obj) -> np.ndarray:
    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps)
    mesh = ev.to_mesh()
    pts = np.array([tuple(ev.matrix_world @ v.co) for v in mesh.vertices])
    ev.to_mesh_clear()
    return pts


def test_weapons_follow_make_weapon_dimensions():
    """Longueurs de makeWeapon (gear.js), poignée à l'origine, lame vers +z : pommeau → pointe."""
    from factory.accessoires import build_weapon
    reset_scene()
    for look, low, high in (("boneSword", -0.159, 1.02), ("greatsword", -0.32, 1.6), ("flail", -0.13, 1.03)):
        z = _world(build_weapon(look, 4 if look == "greatsword" else 1))[:, 2]
        assert abs(z.min() - low) < 0.02 and abs(z.max() - high) < 0.03, (look, z.min(), z.max())


def test_weapon_is_held_rigidly_in_the_right_hand_blade_forward():
    from factory.accessoires import hold_weapon
    from factory.rig import _anchor_region
    reset_scene()
    body, armature = load_body(make_test_character())
    weapon = hold_weapon(body, armature, "boneSword")
    assert [g.name for g in weapon.vertex_groups] == ["RightHand"]
    lo, hi = _anchor_region(body, armature, "hand_r")
    rest = _world(weapon)
    grip = np.array(tuple((lo + hi) / 2))
    tip = rest[rest[:, 1].argmin()]
    # Lame vers l'avant (-y) et le haut, perpendiculaire à l'os de la main (axe x de la fixture).
    blade = (tip - grip) / np.linalg.norm(tip - grip)
    assert blade[1] < -0.6 and blade[2] > 0.4 and abs(blade[0]) < 0.05
    # Rigide : la main tourne, l'arme suit sans se déformer.
    pb = armature.pose.bones["RightHand"]
    pb.rotation_mode = "XYZ"
    pb.rotation_euler = (math.radians(50), 0, 0)
    bpy.context.view_layer.update()
    posed = _world(weapon)
    assert np.abs(posed - rest).max() > 0.2
    i, j = 0, len(rest) - 1
    assert math.isclose(np.linalg.norm(posed[i] - posed[j]), np.linalg.norm(rest[i] - rest[j]), rel_tol=1e-4)


def test_eyes_ride_on_the_head_and_glow_points_track_them():
    from factory.accessoires import add_eyes, glow_points
    reset_scene()
    _, armature = load_body(make_test_character())
    eyes = [(-0.06, 1.7, 0.21), (0.06, 1.7, 0.21)]
    objs = add_eyes(armature, eyes)
    assert len(objs) == 4 and all([g.name for g in o.vertex_groups] == ["Head"] for o in objs)
    pb = armature.pose.bones["Head"]
    pb.rotation_mode = "XYZ"
    pb.rotation_euler = (math.radians(-40), 0, 0)
    bpy.context.view_layer.update()
    centres = np.array([_world(o).mean(axis=0) for o in objs[:2]])
    assert np.allclose(glow_points(armature, eyes), centres, atol=1e-3)
    assert np.abs(centres[0] - (-0.06, -0.21, 1.7)).max() > 0.05      # la tête a bien bougé


def test_root_with_partial_location_curves_is_refused():
    import pytest
    from factory.rig import RigError
    reset_scene()
    _, armature = load_body(make_test_character())
    root = next(b for b in armature.pose.bones if b.parent is None)
    ad = armature.animation_data or armature.animation_data_create()
    ad.action = bpy.data.actions.new("bob")
    root.keyframe_insert("location", index=2, frame=1)
    with pytest.raises(RigError, match="1 courbe"):
        strip_root_motion(armature, [ad.action])


def _props_render(out, weapon=None, eyes=()):
    from factory.render import RenderSpec, render_layers
    reset_scene()
    render_layers(RenderSpec(body=make_test_character(), items=[], anims=["bend"], hero_px=48, dirs=[0, 2, 4],
                             weapon=weapon, eyes=list(eyes), out=out))
    return json.loads((out / "rendu.json").read_text())


def test_weapon_and_glowing_eyes_are_baked_into_the_body_layer(tmp_path):
    """Arme : pixels en plus (calque corps seul) ; yeux : pixels de flamme
    (règle émissive de la page) listés dans `glow`, visibles de face (k = 0), cachés de dos (k = 4)."""
    plain = _props_render(tmp_path / "nu")
    meta = _props_render(tmp_path / "arme", weapon="boneSword", eyes=[(-0.06, 1.7, 0.21), (0.06, 1.7, 0.21)])
    assert meta["layers"] == ["corps"] and plain["cell"] != meta["cell"]

    def opaque(out, k):
        with Image.open(out / "corps" / "bend" / f"{k}_0.png") as im:
            return np.array(im)
    # De profil (k = 2), la lame tendue vers l'avant ajoute nettement des pixels.
    bare, armed = (opaque(d, 2)[..., 3] > 0 for d in (tmp_path / "nu", tmp_path / "arme"))
    assert armed.sum() > bare.sum() + 30
    face = opaque(tmp_path / "arme", 0)
    flame = (face[..., 3] > 0) & (face[..., 0] > 229) & (face[..., 1] > 140)
    assert flame.sum() >= 2
    glow = meta["anims"]["bend"]["glow"]
    assert len(glow[0]) == meta["anims"]["bend"]["frames"] and len(glow[0][0]) == 2
    for x, y in glow[0][0]:
        assert flame[max(y - 1, 0):y + 2, max(x - 1, 0):x + 2].any()
    assert glow[4][0] == [] and glow[1] == []


# --- planches livrées (assets/monstres) ---------------------------------------------------------

ASSETS = Path(__file__).resolve().parents[2] / "assets"


def _idle_frame(folder: Path, k: int) -> np.ndarray:
    m = json.loads((folder / "corps.json").read_text())
    with Image.open(folder / "corps.png") as im:
        atlas = np.array(im)
    x, y, w, h, _, _ = m["anims"]["idle"]["rects"][k][0]
    return atlas[y:y + h, x:x + w]


def _mean_luminance(rgba: np.ndarray) -> float:
    return float((rgba[rgba[..., 3] > 0][:, :3].astype(float) @ [0.2126, 0.7152, 0.0722]).mean())


def test_monsters_read_as_bright_as_the_knight():
    """Ruling C11 : image 0 d'idle, luminance moyenne des pixels opaques à ±20 % de celle du chevalier
    (calque corps, direction de combat k = 5 ; monstres en k = 1)."""
    knight = _mean_luminance(_idle_frame(ASSETS / "hero", 5))
    for monster in ("ghoul", "skeleton", "jailer", "king"):
        mean = _mean_luminance(_idle_frame(ASSETS / "monstres" / monster, 1))
        assert abs(mean - knight) <= 0.2 * knight, (monster, round(mean, 1), round(knight, 1))


def test_delivered_monsters_carry_la_crypte_props():
    index = json.loads((ASSETS / "monstres" / "index.json").read_text())
    assert {m: index[m].get("arme") for m in index} == {
        "ghoul": None, "skeleton": "boneSword", "jailer": "flail", "king": "greatsword"}
    for folder in (ASSETS / "monstres" / "ghoul", ASSETS / "monstres" / "ghoul" / "exploration"):
        m = json.loads((folder / "corps.json").read_text())
        k = 1 if folder.name == "ghoul" else 0
        assert m["anims"]["idle"]["glow"][k][0], folder        # yeux visibles en face
        frame = _idle_frame(folder, k)
        flame = (frame[..., 3] > 0) & (frame[..., 0] > 229) & (frame[..., 1] > 140)
        assert flame[: frame.shape[0] // 4].sum() >= 2          # dans le quart haut : la tête


def _elevation(v) -> float:
    return math.degrees(math.asin(max(-1.0, min(1.0, v[2]))))


def test_weapon_aim_follows_la_crypte_clip_classes():
    """makeWeaponAim (gear.js) : garde (idle) lame vers le haut et l'avant (cible à 51°), port (walk, run)
    vers l'avant et basse, coup (attack…) dans le prolongement du bras ; autres clips (hit) : poignet
    tel quel. Poignet de départ tourné vers le bas (comme une animation faite mains vides)."""
    from factory.accessoires import aim_weapon, blade_direction, hold_weapon
    reset_scene()
    body, armature = load_body(make_test_character())
    weapon = hold_weapon(body, armature, "boneSword")
    hand = armature.pose.bones["RightHand"]
    hand.rotation_mode = "QUATERNION"

    def aimed(clip):
        hand.matrix_basis = Matrix.Rotation(math.radians(150), 4, "X")
        bpy.context.view_layer.update()
        raw = blade_direction(armature, weapon)
        aim_weapon(armature, weapon, clip)
        return raw, blade_direction(armature, weapon)

    raw, idle = aimed("idle")
    assert _elevation(raw) < -20
    # Régime établi de La Crypte : le mixeur rend chaque image le poignet animé (raw), la visée vise
    # 0,8 × cible + 0,2 × raw ; cible de garde = haut 0,8 + avant 0,62 + dehors (+x ici) 0,18 (51°).
    guard = Vector((0.18, -0.62, 0.8)).normalized()
    assert 50 <= _elevation(guard) <= 52
    assert math.degrees(idle.angle((guard * 0.8 + raw * 0.2).normalized())) < 1.0
    assert _elevation(idle) > 30 and idle[1] < -0.4                  # haut et avant (-y)
    _, walk = aimed("walk")
    assert _elevation(walk) < -10 and walk[1] < -0.5                # avant et basse
    _, attack = aimed("attack")
    assert attack[0] > 0.6 and _elevation(attack) > 0               # prolonge le bras (+x), relevée
    raw, hit = aimed("hit")
    assert (hit - raw).length < 1e-6


def test_aimed_wrist_survives_the_render_time_reevaluation():
    """Le rendu réévalue l'animation à l'image courante : la visée posée par `_pose` doit tenir (courbes
    du poignet coupées), et l'image suivante repart de la pose animée."""
    from factory.accessoires import blade_direction, hold_weapon
    from factory.render import _pose
    from factory.rig import use_action
    reset_scene()
    body, armature = load_body(make_test_character(action="idle"))
    weapon = hold_weapon(body, armature, "boneSword")
    hand = armature.pose.bones["RightHand"]
    action = next(a for a in bpy.data.actions if "idle" in a.name)
    use_action(armature, action)
    bpy.context.scene.frame_set(10)
    raw = blade_direction(armature, weapon)
    _pose(armature, 10.0, "walk", [weapon])
    aimed = blade_direction(armature, weapon)
    assert math.degrees(aimed.angle(raw)) > 20
    bpy.context.scene.frame_set(10)                      # ce que fait le rendu
    bpy.context.view_layer.update()
    assert math.degrees(blade_direction(armature, weapon).angle(aimed)) < 0.5
    _pose(armature, 10.0, "hit", [weapon])                # clip sans visée : pose animée rendue
    assert math.degrees(blade_direction(armature, weapon).angle(raw)) < 0.5
    assert hand.name == weapon["os_main"]
