import pytest

from factory.rig import RigError, attach_equipment, load_body
from tests.fixtures import (
    bbox_center, bbox_overlap, make_static_mesh_glb, make_test_character, make_test_helmet,
    make_test_shield, make_test_sword, max_distance_to_surface, reset_scene, set_frame,
)


@pytest.fixture(autouse=True)
def empty_scene():
    reset_scene()
    yield


def test_missing_armature_lists_bones():
    with pytest.raises(RigError, match="aucune armature"):
        load_body(make_static_mesh_glb())


def test_unrecognised_bones_list_what_was_found(tmp_path):
    import bpy
    arm_data = bpy.data.armatures.new("A")
    arm = bpy.data.objects.new("A", arm_data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for i, name in enumerate(("Alpha", "Beta")):
        b = arm_data.edit_bones.new(name)
        b.head, b.tail = (0, 0, i), (0, 0, i + 1)
    bpy.ops.object.mode_set(mode="OBJECT")
    mesh = bpy.data.objects.new("M", bpy.data.meshes.new("M"))
    mesh.data.from_pydata([(0, 0, 0), (1, 0, 0), (0, 1, 0)], [], [(0, 1, 2)])
    bpy.context.scene.collection.objects.link(mesh)
    path = tmp_path / "bizarre.glb"
    for o in bpy.context.scene.objects:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True)
    with pytest.raises(RigError, match=r"os trouvés : .*Alpha.*Beta"):
        load_body(path)


def test_unknown_equipment_prefix_is_rejected(tmp_path):
    body, arm = load_body(make_test_character())
    glb = make_test_helmet()
    renamed = tmp_path / "chapeau.glb"
    renamed.write_bytes(glb.read_bytes())
    with pytest.raises(RigError, match="emplacement d'équipement inconnu"):
        attach_equipment(body, arm, renamed)


def test_equipment_follows_bend():
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet())
    set_frame(arm, "bend", last=True)
    assert max_distance_to_surface(helmet, body) < 0.03      # mètres


def test_weights_are_copied_not_a_single_bone():
    """Le casque traverse la zone de fondu torse/tête : certains sommets doivent avoir 2 influences ou plus."""
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet())
    blended = [v for v in helmet.data.vertices if len([g for g in v.groups if g.weight > 0.05]) >= 2]
    assert blended
    assert {helmet.vertex_groups[g.group].name for v in blended for g in v.groups} >= {"Spine", "Head"}


def test_rigid_attachment_to_head_would_fail_the_follow_check():
    """Garde-fou : un casque 100 % sur l'os Head s'écarte du corps plié, contrairement aux poids recopiés."""
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet())
    for g in list(helmet.vertex_groups):
        helmet.vertex_groups.remove(g)
    helmet.vertex_groups.new(name="Head").add(list(range(len(helmet.data.vertices))), 1.0, "REPLACE")
    set_frame(arm, "bend", last=True)
    assert max_distance_to_surface(helmet, body) > 0.03


def test_without_weights_the_helmet_stays_behind():
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet())
    helmet.modifiers.clear()
    set_frame(arm, "bend", last=True)
    assert max_distance_to_surface(helmet, body) > 0.1


def test_misplaced_piece_is_realigned():
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet(offset=(5, 0, 0), scale=40))
    assert bbox_overlap(helmet, body) > 0
    set_frame(arm, "bend", last=True)
    assert max_distance_to_surface(helmet, body) < 0.1


def test_degenerate_piece_raises():
    body, arm = load_body(make_test_character())
    glb = make_test_helmet(scale=0.0)
    with pytest.raises(RigError, match="recalage impossible|taille nulle"):
        attach_equipment(body, arm, glb)


def test_sword_anchors_to_right_hand_and_shield_to_left():
    body, arm = load_body(make_test_character())
    sword = attach_equipment(body, arm, make_test_sword(offset=(5, 0, 0), scale=3))
    shield = attach_equipment(body, arm, make_test_shield(offset=(-5, 3, 0), scale=0.2))
    for piece, sign in ((sword, 1), (shield, -1)):
        c = bbox_center(piece)
        assert sign * c.x > 0.9 and abs(c.y) < 0.05 and abs(c.z - 1.3) < 0.05, (piece.name, tuple(c))


def test_sword_follows_hand_bend():
    body, arm = load_body(make_test_character())
    sword = attach_equipment(body, arm, make_test_sword())
    set_frame(arm, "bend", last=True)
    assert max_distance_to_surface(sword, body) < 0.03


def test_rigid_sword_would_fail_the_hand_follow_check():
    body, arm = load_body(make_test_character())
    sword = attach_equipment(body, arm, make_test_sword())
    sword.modifiers.clear()
    set_frame(arm, "bend", last=True)
    assert max_distance_to_surface(sword, body) > 0.1
