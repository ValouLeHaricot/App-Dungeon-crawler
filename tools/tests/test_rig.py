import pytest

from factory.rig import (
    GRIP_FROM_POMMEL, HEAD_FIT, HELD_SIZE, TORSO_BAND, TORSO_FIT, Fit, RigError, _anchor_region,
    attach_equipment, load_body, parse_fit,
)
from tests.fixtures import (
    BODY_HEIGHT, _evaluated_world_vertices, _world_bbox, bbox_center, bbox_overlap, make_static_mesh_glb,
    make_test_character, make_test_helmet, make_test_plastron, make_test_shield, make_test_sword,
    max_distance_to_surface, reset_scene, set_frame,
)
from mathutils import Vector  # noqa: E402 - disponible une fois bpy importé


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
    rest = max_distance_to_surface(helmet, body)      # jeu voulu : casque 1,15 × la tête
    assert rest < 0.15
    set_frame(arm, "bend", last=True)
    assert max_distance_to_surface(helmet, body) < rest + 0.03


def test_degenerate_piece_raises():
    body, arm = load_body(make_test_character())
    glb = make_test_helmet(scale=0.0)
    with pytest.raises(RigError, match="recalage impossible|taille nulle"):
        attach_equipment(body, arm, glb)


def _hand_center(body, arm, slot):
    lo, hi = _anchor_region(body, arm, slot)
    return (lo + hi) / 2


def _check_sword_in_hand(sword, hand):
    lo, hi = _world_bbox(sword)
    length = hi.y - lo.y
    assert length == pytest.approx(HELD_SIZE["hand_r"] * BODY_HEIGHT, rel=0.02)
    assert hi.y - lo.y > 3 * max(hi.x - lo.x, hi.z - lo.z)          # couchée sur l'axe avant/arrière
    grip = Vector(((lo.x + hi.x) / 2, hi.y - GRIP_FROM_POMMEL["hand_r"] * length, (lo.z + hi.z) / 2))
    assert (grip - hand).length < 0.01, (tuple(grip), tuple(hand))
    # Lame vers l'avant (-Y) : la garde (sommets les plus écartés en x) est du côté du pommeau (+Y).
    verts, _ = _evaluated_world_vertices(sword)
    cx = (lo.x + hi.x) / 2
    guard = [v for v in verts if abs(v.x - cx) > 0.8 * (hi.x - lo.x) / 2]
    assert guard and all(v.y > (lo.y + hi.y) / 2 for v in guard)


@pytest.mark.parametrize("blade", ["forward", "up"])
def test_sword_grip_lands_on_the_hand_blade_forward(blade):
    """Épée lame vers l'avant ou (ancien prompt) vers le haut, à la mauvaise échelle et ailleurs :
    couchée lame vers l'avant, à la taille cible, point de prise (17 % depuis le pommeau) sur la main."""
    body, arm = load_body(make_test_character())
    sword = attach_equipment(body, arm, make_test_sword(offset=(5, 2, 0), scale=3, blade=blade))
    _check_sword_in_hand(sword, _hand_center(body, arm, "hand_r"))


def test_held_items_are_rigid_on_the_hand_bone():
    """Ruling R14 : épée et bouclier entièrement sur l'os de la main, aucune autre influence."""
    body, arm = load_body(make_test_character())
    for glb, bone in ((make_test_sword(), "RightHand"), (make_test_shield(), "LeftHand")):
        piece = attach_equipment(body, arm, glb)
        assert [g.name for g in piece.vertex_groups] == [bone]
        assert all(len(v.groups) == 1 and v.groups[0].weight == 1.0 for v in piece.data.vertices)


def test_shield_is_centred_on_the_left_hand():
    body, arm = load_body(make_test_character())
    shield = attach_equipment(body, arm, make_test_shield(offset=(-5, 3, 0), scale=0.2))
    assert (bbox_center(shield) - _hand_center(body, arm, "hand_l")).length < 0.01


def test_sword_moves_rigidly_with_the_hand():
    """Pendant `bend` (main pliée de 60°) l'épée garde sa forme : distances entre sommets inchangées,
    et elle a bien bougé avec la main."""
    import bpy
    body, arm = load_body(make_test_character())
    sword = attach_equipment(body, arm, make_test_sword())
    rest, _ = _evaluated_world_vertices(sword)
    set_frame(arm, "bend", last=True)
    posed, _ = _evaluated_world_vertices(sword)
    pairs = [(0, len(rest) - 1), (0, len(rest) // 2), (len(rest) // 3, len(rest) - 1)]
    for i, j in pairs:
        assert (posed[i] - posed[j]).length == pytest.approx((rest[i] - rest[j]).length, abs=1e-4)
    assert max((a - b).length for a, b in zip(rest, posed)) > 0.1
    assert bpy.context.scene  # scène toujours valide


def test_without_armature_the_sword_stays_behind():
    body, arm = load_body(make_test_character())
    sword = attach_equipment(body, arm, make_test_sword())
    rest = bbox_center(sword)
    sword.modifiers.clear()
    set_frame(arm, "bend", last=True)
    assert (bbox_center(sword) - rest).length < 1e-6


def test_helmet_fit_targets_head_region(capsys):
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet(offset=(5, 0, 0), scale=40))
    lo, hi = _anchor_region(body, arm, "head")
    hlo, hhi = _world_bbox(helmet)
    assert max(hhi - hlo) == pytest.approx(HEAD_FIT * max(hi - lo), rel=0.01)
    assert ((hlo + hhi) / 2 - (lo + hi) / 2).length < 1e-3
    out = capsys.readouterr().out
    assert "casque_test (head) : recalé, échelle" in out and "translation (" in out


def test_helmet_already_in_place_is_kept_and_reported(capsys):
    body, arm = load_body(make_test_character())
    attach_equipment(body, arm, make_test_helmet())
    assert "casque_test (head) : gardé tel quel, échelle 1.000" in capsys.readouterr().out


def test_torso_fit_matches_width_not_sleeve_span():
    """Plastron à manches (envergure 2,4 m), 3× trop grand et décalé : c'est la largeur de sa bande
    médiane qui est calée sur celle du torse, pas sa plus grande dimension."""
    body, arm = load_body(make_test_character())
    plastron = attach_equipment(body, arm, make_test_plastron(offset=(4, 0, 0), scale=3))
    lo, hi = _anchor_region(body, arm, "torso")
    verts, _ = _evaluated_world_vertices(plastron)
    plo, phi = _world_bbox(plastron)
    z0, z1 = (plo.z + (phi.z - plo.z) * f for f in TORSO_BAND)
    band = [v.x for v in verts if z0 <= v.z <= z1]
    assert max(band) - min(band) == pytest.approx(TORSO_FIT * (hi.x - lo.x), rel=0.02)
    assert bbox_overlap(plastron, body) > 0


def test_fit_override_scales_and_shifts_after_the_automatic_fit():
    body, arm = load_body(make_test_character())
    auto = attach_equipment(body, arm, make_test_helmet(offset=(5, 0, 0), scale=40))
    alo, ahi = _world_bbox(auto)
    reset_scene()
    body, arm = load_body(make_test_character())
    fixed = attach_equipment(body, arm, make_test_helmet(offset=(5, 0, 0), scale=40),
                             fit=Fit(1.2, (0.0, 0.0, 0.05)))
    flo, fhi = _world_bbox(fixed)
    assert max(fhi - flo) == pytest.approx(1.2 * max(ahi - alo), rel=1e-3)
    shift = (flo + fhi) / 2 - (alo + ahi) / 2
    assert shift.z == pytest.approx(0.05, abs=1e-3) and abs(shift.x) < 1e-3 and abs(shift.y) < 1e-3


def test_parse_fit():
    assert parse_fit("casque_1=1.1") == ("casque_1", Fit(1.1, (0.0, 0.0, 0.0)))
    assert parse_fit("epee_1=0.9,0,-0.02,0.01") == ("epee_1", Fit(0.9, (0.0, -0.02, 0.01)))
    for bad in ("casque_1", "casque_1=", "casque_1=1,2", "casque_1=a", "=1", "casque_1=0"):
        with pytest.raises(ValueError, match="--fit"):
            parse_fit(bad)


def test_mixamo_prefixed_bones_are_recognised_and_hands_skip_fingers():
    """Exports Meshy/Mixamo : os « mixamorig:Head », « mixamorig:RightHand »… et doigts
    « mixamorig:RightHandIndex1 » : tête/torse/jambes reconnus, pièces tenues sur la main, pas un doigt."""
    body, arm = load_body(make_test_character(prefix="mixamorig:", fingers=True))
    assert "mixamorig:RightHandIndex1" in arm.data.bones
    sword = attach_equipment(body, arm, make_test_sword())
    shield = attach_equipment(body, arm, make_test_shield())
    assert [g.name for g in sword.vertex_groups] == ["mixamorig:RightHand"]
    assert [g.name for g in shield.vertex_groups] == ["mixamorig:LeftHand"]
    helmet = attach_equipment(body, arm, make_test_helmet())
    names = {helmet.vertex_groups[g.group].name for v in helmet.data.vertices for g in v.groups if g.weight > 0.05}
    assert {"mixamorig:Head", "mixamorig:Spine"} <= names


def test_dense_piece_is_decimated_before_fitting(monkeypatch, capsys):
    """Ruling R17 : une pièce plus dense que MAX_PIECE_FACES est décimée avant calage et transfert."""
    from factory import rig
    monkeypatch.setattr(rig, "MAX_PIECE_FACES", 60)
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, make_test_helmet())          # 284 triangles une fois importé
    assert 0 < len(helmet.data.polygons) <= 60
    assert bbox_overlap(helmet, body) > 0
    assert "décimé" in capsys.readouterr().out


def test_light_piece_is_not_decimated():
    import bpy
    glb = make_test_helmet()
    bpy.ops.import_scene.gltf(filepath=str(glb))
    imported = sum(len(o.data.polygons) for o in bpy.context.scene.objects if o.type == "MESH")
    reset_scene()
    body, arm = load_body(make_test_character())
    helmet = attach_equipment(body, arm, glb)
    assert len(helmet.data.polygons) == imported
