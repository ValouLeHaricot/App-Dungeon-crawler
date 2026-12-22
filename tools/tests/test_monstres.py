"""Monstres de La Crypte dans la fabrique (combat, tâche 5) : textures JPG externes posées à côté du
GLB, déplacement intégré (root motion) retiré comme le fait La Crypte, directions choisies à l'emballage."""
import json
import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image

from factory.enplace import strip_root_motion
from factory.pack import pack
from factory.rig import load_body
from factory.textures import apply_external_textures
from tests.fixtures import make_test_character, reset_scene


def _material_images(obj) -> dict:
    """{entrée du BSDF (ou « Normal map »): nom de fichier de l'image qui l'alimente}."""
    found = {}
    for mat in obj.data.materials:
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image is not None:
                for link in node.outputs["Color"].links:
                    target = link.to_node
                    key = "Normal map" if target.type == "NORMAL_MAP" else link.to_socket.name
                    if target.type == "SEPARATE_COLOR":
                        key = "+".join(sorted(l.to_socket.name for o in target.outputs for l in o.links))
                    found[key] = bpy.path.basename(node.image.filepath)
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
    assert images["Normal map"] == f"{glb.stem}_normal.jpg"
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
