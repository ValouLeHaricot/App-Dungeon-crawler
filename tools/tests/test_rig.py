import math

import pytest

from factory.rig import (
    BLADE_MIN, BLADE_TARGET, GRIP_FROM_POMMEL, HEAD_FIT, _slot_for, HELD_SIZE, HELM_ABOVE, TORSO_BAND, TORSO_FIT, Fit, RigError, _anchor_region,
    attach_equipment, load_body, parse_fit,
)
from tests.fixtures import (
    BODY_HEIGHT, _evaluated_world_vertices, _world_bbox, bbox_center, bbox_overlap, make_static_mesh_glb,
    make_test_axe, make_test_character, make_test_helmet, make_test_plastron, make_test_shield, make_test_sword,
    max_distance_to_surface, reset_scene, set_frame,
)
from mathutils import Matrix, Vector  # noqa: E402 - disponible une fois bpy importé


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
    """Ruling R14 : épée entièrement sur l'os de la main, bouclier (sanglé) sur l'avant-bras, aucune
    autre influence."""
    body, arm = load_body(make_test_character())
    for glb, bone in ((make_test_sword(), "RightHand"), (make_test_shield(), "LeftArm")):
        piece = attach_equipment(body, arm, glb)
        assert [g.name for g in piece.vertex_groups] == [bone]
        assert all(len(v.groups) == 1 and v.groups[0].weight == 1.0 for v in piece.data.vertices)


def test_shield_is_strapped_on_the_forearm_facing_out():
    """Bouclier ailleurs et à la mauvaise échelle : pointe vers la main le long de l'avant-bras, face
    (umbo) tournée vers le haut en T-pose et inclinée vers l'avant (-Y), décollée du bras, à la taille."""
    import math
    from factory.rig import FORWARD, SHIELD_ALONG, SHIELD_TILT_DEG
    body, arm = load_body(make_test_character())
    shield = attach_equipment(body, arm, make_test_shield(offset=(-5, 3, 0), scale=0.2))
    elbow = arm.matrix_world @ arm.data.bones["LeftArm"].head_local
    wrist = arm.matrix_world @ arm.data.bones["LeftHand"].head_local
    along = (wrist - elbow).normalized()
    verts, _ = _evaluated_world_vertices(shield)
    lo, hi = _world_bbox(shield)
    tilt = math.radians(SHIELD_TILT_DEG)
    face = (Vector((0, 0, 1)) * math.cos(tilt) + FORWARD * math.sin(tilt)).normalized()
    # Longueur (disque + pointe, 0,72 m au départ) le long du bras = HELD_SIZE × hauteur du corps.
    extent = max(v.dot(along) for v in verts) - min(v.dot(along) for v in verts)
    assert extent == pytest.approx(HELD_SIZE["hand_l"] * BODY_HEIGHT, rel=0.02)
    # La pointe (sommets les plus loin le long du bras) est du côté de la main.
    mid = (min(v.dot(along) for v in verts) + max(v.dot(along) for v in verts)) / 2
    tip = max(verts, key=lambda v: v.dot(along))
    assert tip.dot(along) > mid
    # L'umbo (sommets les plus avancés selon la face) est devant le centre du disque.
    center = (lo + hi) / 2
    boss = max(verts, key=lambda v: (v - center).dot(face))
    assert (boss - center).dot(face) > 0.02
    # Centre du disque à SHIELD_ALONG du coude au poignet, décollé du bras du côté de la face.
    on_arm = elbow + (wrist - elbow) * SHIELD_ALONG
    assert (center - on_arm).dot(face) > 0.03
    assert abs((center - on_arm).dot(along)) < 0.12


def _boss_vertices(glb) -> list:
    """Indices des sommets du bout de l'umbo (y ≤ SHIELD_BOSS_Y + 1 cm) du bouclier de test, lus sur le
    GLB importé seul (même ordre de sommets que la pièce calée : pas de décimation à cette taille)."""
    import bpy
    from factory.rig import _import_piece
    from tests.fixtures import SHIELD_BOSS_Y
    raw = _import_piece(glb)
    tip = [v.index for v in raw.data.vertices if v.co.y <= SHIELD_BOSS_Y + 0.01]
    bpy.data.objects.remove(raw, do_unlink=True)
    return tip


def _shield_face(shield, boss):
    """Normale de la face du bouclier, pose évaluée : plus petit axe de sa forme, orienté vers l'umbo."""
    import numpy as np
    verts, _ = _evaluated_world_vertices(shield)
    pts = np.array(verts)
    centre = pts.mean(axis=0)
    normal = np.linalg.svd(pts - centre, full_matrices=False)[2][2]
    return Vector(normal if (pts[boss].mean(axis=0) - centre) @ normal > 0 else -normal)


def _shield_target():
    """Face voulue pour le bouclier gauche du personnage de test : vers l'extérieur (-X), inclinée de
    SHIELD_TILT_DEG vers l'avant."""
    from factory.rig import FORWARD, SHIELD_TILT_DEG
    tilt = math.radians(SHIELD_TILT_DEG)
    return (Vector((-1, 0, 0)) * math.cos(tilt) + FORWARD * math.sin(tilt)).normalized()


def test_shield_faces_out_over_each_action_whatever_the_arm_twist():
    """Task 8e : le bras baissé du héros Meshy n'a pas la même torsion en marche et au repos (≈ 60°
    d'écart), et la face du bouclier calée en T-pose partait vers l'avant ou rentrait dans le corps.
    À chaque action, la face est réorientée (roulis autour de l'avant-bras) vers l'extérieur inclinée
    vers l'avant, sur toutes les images, y compris en repassant d'une action à l'autre."""
    import bpy
    from factory.rig import use_action
    body, arm = load_body(make_test_character(arm_actions=("marche", "garde")))
    glb = make_test_shield()
    boss = _boss_vertices(glb)
    shield = attach_equipment(body, arm, glb)
    target = _shield_target()
    for name in ("marche", "garde", "marche"):
        action = next(a for a in bpy.data.actions if a.name.startswith(name))
        f0, f1 = use_action(arm, action)
        for f in (f0, (f0 + f1) / 2, f1):
            bpy.context.scene.frame_set(int(f), subframe=f - int(f))
            angle = math.degrees(_shield_face(shield, boss).angle(target))
            assert angle < 15, f"{name}, image {f} : face à {angle:.0f}° de la direction voulue"


def test_shield_stays_rigid_and_mostly_with_the_upper_arm_when_the_elbow_bends():
    """Task 8e : en marche le coude du héros plie jusqu'à ≈ 60° ; tout sur l'avant-bras, le bouclier
    se couchait vers l'avant comme une planche. Il suit désormais le bras pour SHIELD_FOREARM_SHARE
    de la rotation de l'avant-bras seulement, et reste rigide (aucune distance entre sommets ne
    change)."""
    import bpy
    import numpy as np
    from factory.rig import SHIELD_FOREARM_SHARE, use_action
    body, arm = load_body(make_test_character(forearm=True, arm_actions=("coude",)))
    shield = attach_equipment(body, arm, make_test_shield())
    action = next(a for a in bpy.data.actions if a.name.startswith("coude"))
    f0, f1 = use_action(arm, action)
    bpy.context.scene.frame_set(int(f0))
    straight = np.array(_evaluated_world_vertices(shield)[0])
    bpy.context.scene.frame_set(int(f1))
    bent = np.array(_evaluated_world_vertices(shield)[0])
    rng = np.random.default_rng(0)
    i, j = rng.integers(0, len(straight), (2, 400))
    d0 = np.linalg.norm(straight[i] - straight[j], axis=1)
    d1 = np.linalg.norm(bent[i] - bent[j], axis=1)
    assert np.abs(d1 - d0).max() < 2e-3, "bouclier déformé"
    # Rotation rigide entre les deux poses (Kabsch) : une part de celle de l'avant-bras (60°).
    a, b = straight - straight.mean(axis=0), bent - bent.mean(axis=0)
    u, _, vt = np.linalg.svd(a.T @ b)
    r = (u @ vt).T
    angle = math.degrees(math.acos(max(-1.0, min(1.0, (np.trace(r) - 1) / 2))))
    assert angle == pytest.approx(SHIELD_FOREARM_SHARE * 60, abs=4)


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
    # Englobe la tête sur chaque axe avec la marge HEAD_FIT, exactement sur l'axe le plus juste.
    ratios = [(hhi[i] - hlo[i]) / (hi[i] - lo[i]) for i in range(3)]
    assert min(ratios) == pytest.approx(HEAD_FIT, rel=0.01)
    centre, head_centre = (hlo + hhi) / 2, (lo + hi) / 2
    assert abs(centre.x - head_centre.x) < 1e-3 and abs(centre.y - head_centre.y) < 1e-3
    # Sommet du casque juste au-dessus de celui de la tête (il descend sur la nuque).
    assert hhi.z == pytest.approx(hi.z + HELM_ABOVE * (hhi.z - hlo.z), abs=1e-3)
    out = capsys.readouterr().out
    assert "casque_test (head) : recalé, échelle" in out and "translation (" in out


def test_helmet_already_in_place_is_kept_and_reported(capsys):
    body, arm = load_body(make_test_character())
    attach_equipment(body, arm, make_test_helmet())
    assert "casque_test (head) : gardé tel quel, échelle 1.000" in capsys.readouterr().out


def test_torso_fit_matches_width_not_sleeve_span(monkeypatch):
    """Plastron à manches (envergure 2,4 m), 3× trop grand et décalé : c'est la largeur de sa bande
    médiane qui est calée sur celle du torse, pas sa plus grande dimension. (Recentrage des manches
    neutralisé : il les fait descendre dans la bande mesurée ; testé à part.)"""
    from factory import rig
    monkeypatch.setattr(rig, "_align_sleeves", lambda *args: [])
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
    # Le sommet suit la règle HELM_ABOVE pour la nouvelle taille, puis le décalage --fit s'ajoute.
    expected_top = ahi.z + HELM_ABOVE * ((fhi.z - flo.z) - (ahi.z - alo.z)) + 0.05
    assert fhi.z == pytest.approx(expected_top, abs=1e-3)
    shift = (flo + fhi) / 2 - (alo + ahi) / 2
    assert abs(shift.x) < 1e-3 and abs(shift.y) < 1e-3


def test_parse_fit():
    assert parse_fit("casque_1=1.1") == ("casque_1", Fit(1.1, (0.0, 0.0, 0.0)))
    assert parse_fit("epee_1=0.9,0,-0.02,0.01") == ("epee_1", Fit(0.9, (0.0, -0.02, 0.01)))
    for bad in ("casque_1", "casque_1=", "casque_1=1,2", "casque_1=a", "=1", "casque_1=0"):
        with pytest.raises(ValueError, match="--fit"):
            parse_fit(bad)


def test_mixamo_prefixed_bones_are_recognised_and_hands_skip_fingers():
    """Exports Meshy/Mixamo : os « mixamorig:Head », « mixamorig:RightHand »… et doigts
    « mixamorig:RightHandIndex1 » : tête/torse/jambes reconnus, épée sur la main (pas un doigt),
    bouclier sur l'avant-bras (parent de la main)."""
    body, arm = load_body(make_test_character(prefix="mixamorig:", fingers=True))
    assert "mixamorig:RightHandIndex1" in arm.data.bones
    sword = attach_equipment(body, arm, make_test_sword())
    shield = attach_equipment(body, arm, make_test_shield())
    assert [g.name for g in sword.vertex_groups] == ["mixamorig:RightHand"]
    assert [g.name for g in shield.vertex_groups] == ["mixamorig:LeftArm"]    # parent de LeftHand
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


def _arm_line(arm, side: str):
    """(épaule, direction, longueur) de l'axe du bras, pose courante (monde)."""
    import bpy
    bpy.context.view_layer.update()
    upper, hand = arm.pose.bones[f"{side}Arm"], arm.pose.bones[f"{side}Hand"]
    start, end = arm.matrix_world @ upper.head, arm.matrix_world @ hand.head
    return start, (end - start).normalized(), (end - start).length


def _sleeve_spread(plastron, arm, side: str, indices) -> float:
    """Écart (max − min) des distances à l'axe du bras des sommets de manche donnés : ≈ 0 pour une
    manche centrée sur le bras (tube), ≈ 2 × décalage sinon."""
    verts, _ = _evaluated_world_vertices(plastron)
    start, d, _ = _arm_line(arm, side)
    dist = [((verts[i] - start) - d * (verts[i] - start).dot(d)).length for i in indices]
    return max(dist) - min(dist)


def test_sleeves_are_realigned_on_the_arm_bones_and_follow_them():
    """Ruling R30 (« le placement des armures ne suit pas les bras ») : manches 2 cm trop bas et
    inclinées de 12° vers l'avant (cas des plastrons Meshy) → recentrées sur l'axe du bras au repos, et
    toujours centrées quand le bras se lève (action wave)."""
    body, arm = load_body(make_test_character(action="wave"))
    plastron = attach_equipment(body, arm, make_test_plastron(sleeve_drop=0.02, sleeve_forward_deg=12))
    start, d, _ = _arm_line(arm, "Right")
    verts, _ = _evaluated_world_vertices(plastron)
    sleeve = [i for i, v in enumerate(verts) if 0.15 < (v - start).dot(d) < 0.8]
    assert len(sleeve) > 20
    assert _sleeve_spread(plastron, arm, "Right", sleeve) < 0.02
    set_frame(arm, "wave", last=True)
    assert _sleeve_spread(plastron, arm, "Right", sleeve) < 0.03


def test_breastplate_smaller_than_the_body_is_pushed_outside_it():
    """Corps plus large que la coque du plastron (héros torse nu, ruling R31) : la peau ne doit pas
    traverser l'armure. Plastron réduit à 60 % par --fit : tronc r ≈ 0,17 dans un corps r 0,2 →
    chaque sommet du tronc est repoussé hors du corps."""
    body, arm = load_body(make_test_character())
    plastron = attach_equipment(body, arm, make_test_plastron(), Fit(0.6))
    verts, _ = _evaluated_world_vertices(plastron)
    trunk = [v for v in verts if 0.8 < v.z < 1.2 and abs(v.x) < 0.25]
    assert len(trunk) > 20
    assert min(math.hypot(v.x, v.y) for v in trunk) >= 0.2


def test_large_breastplate_faces_do_not_let_the_body_through():
    """Grandes faces planes (tronc à 6 facettes, flèche ≈ 2,5 cm) : repousser les seuls sommets
    laisserait le corps traverser le milieu des faces ; les grandes arêtes sont d'abord subdivisées."""
    body, arm = load_body(make_test_character())
    plastron = attach_equipment(body, arm, make_test_plastron(trunk_segments=6), Fit(0.6))
    verts, polys = _evaluated_world_vertices(plastron)
    # Faces latérales du tronc (pas les couvercles horizontaux du cylindre).
    sides = [p for p in polys if max(verts[i].z for i in p) - min(verts[i].z for i in p) > 0.01]
    centres = [sum((verts[i] for i in p), Vector()) / len(p) for p in sides]
    trunk = [c for c in centres if 0.8 < c.z < 1.2 and abs(c.x) < 0.25]
    assert len(trunk) >= 6
    assert min(math.hypot(c.x, c.y) for c in trunk) >= 0.2 - 0.003


def _fist(arm, side="Right"):
    """(centre du poing, axe auriculaire → index) : centroïde des articulations de chaque doigt (têtes
    des 3 phalanges + bout), pose courante, monde."""
    import bpy
    bpy.context.view_layer.update()
    centres = {}
    for finger in ("Index", "Pinky"):
        bones = [arm.pose.bones[f"{side}Hand{finger}{n}"] for n in (1, 2, 3)]
        joints = [b.head for b in bones] + [bones[-1].tail]
        centres[finger] = arm.matrix_world @ (sum(joints, Vector()) / len(joints))
    return (centres["Index"] + centres["Pinky"]) / 2, (centres["Index"] - centres["Pinky"]).normalized()


def test_sword_handle_sits_in_the_fist_blade_out_of_the_thumb_side():
    """R30 (« l'épée est mal orientée dans la main ») : le repère de prise vient des os de la main,
    poing fermé (pose la plus repliée de l'action d'attaque) : la poignée (17 % depuis le pommeau) au
    centre du poing, la lame dans l'axe des doigts repliés, sortant côté index/pouce."""
    import bpy
    body, arm = load_body(make_test_character(fist=True))
    sword = attach_equipment(body, arm, make_test_sword(offset=(5, 2, 0), scale=3),
                             grip_action=bpy.data.actions["grip"])
    set_frame(arm, "grip", last=True)
    fist, axis = _fist(arm)
    verts, _ = _evaluated_world_vertices(sword)
    t = [(v - fist).dot(axis) for v in verts]
    off_axis = max(((v - fist) - axis * (v - fist).dot(axis)).length for v in verts)
    length = max(t) - min(t)
    assert off_axis < 0.15 * length                       # épée couchée sur l'axe du poing
    assert max(t) > 3 * -min(t)                           # lame côté index, pommeau dépasse peu
    assert -min(t) == pytest.approx(GRIP_FROM_POMMEL["hand_r"] * length, abs=0.01)


def test_axes_and_long_sword_take_the_weapon_slot():
    """Les haches et l'épée longue occupent l'emplacement de l'arme (main droite) ; le capuchon et le
    plastron templier, ceux du casque et du plastron."""
    from pathlib import Path
    for name in ("hache_bucheron.glb", "hache_double.glb", "epee_longue.glb"):
        assert _slot_for(Path(name)) == "hand_r"
    assert _slot_for(Path("casque_capuche.glb")) == "head"
    assert _slot_for(Path("plastron_templier.glb")) == "torso"


def test_axe_is_held_by_the_haft_head_out_edge_toward_the_knuckles():
    """Hache (niveau, tâche 1) : son bout large est le fer, pas une garde. Tenue au manche (17 % depuis
    le bout du manche) au centre du poing, fer au bout opposé côté index, tranchant tourné vers les
    jointures (y de l'os de la main : +X ici), comme le tranchant d'une épée."""
    import bpy
    body, arm = load_body(make_test_character(fist=True))
    axe = attach_equipment(body, arm, make_test_axe(offset=(5, 2, 0), scale=3),
                           grip_action=bpy.data.actions["grip"])
    set_frame(arm, "grip", last=True)
    fist, axis = _fist(arm)
    verts, _ = _evaluated_world_vertices(axe)
    t = [(v - fist).dot(axis) for v in verts]
    length = max(t) - min(t)
    assert max(t) > 3 * -min(t)                           # fer côté index, le manche dépasse peu
    assert -min(t) == pytest.approx(GRIP_FROM_POMMEL["hand_r"] * length, abs=0.01)
    # Manche dans le poing : sommets du manche (près du poing) sur l'axe du poing.
    haft = [v for v, tv in zip(verts, t) if tv < 0.5 * max(t)]
    assert max(((v - fist) - axis * (v - fist).dot(axis)).length for v in haft) < 0.03 * length
    # Tranchant : le sommet le plus loin de l'axe est au bout (fer), du côté des jointures (+X).
    edge = max(verts, key=lambda v: ((v - fist) - axis * (v - fist).dot(axis)).length)
    off = (edge - fist) - axis * (edge - fist).dot(axis)
    assert (edge - fist).dot(axis) > 0.75 * max(t)
    assert off.normalized().x > 0.9, tuple(off)


def _blade_thickness(sword) -> list:
    """Épaisseurs (x, z) de la lame couchée sur y, par tranches entre la garde et la pointe."""
    lo, hi = _world_bbox(sword)
    length = hi.y - lo.y
    verts, _ = _evaluated_world_vertices(sword)
    out = []
    for i in range(7):
        cut = [v for v in verts if lo.y + 0.1 * i * length - 1e-6 <= v.y <= lo.y + 0.1 * (i + 1) * length + 1e-6]
        out += [max(v[a] for v in cut) - min(v[a] for v in cut) for a in (0, 2)]
    return out


def test_blade_thinner_than_a_pixel_is_thickened_in_section_only():
    """Une lame sous le pixel (épée longue Meshy : 0,45 px sur la tranche) passait entre les centres
    des pixels et se cassait en morceaux : section portée à BLADE_TARGET, longueur et prise inchangées ; une lame normale
    n'est pas touchée."""
    body, arm = load_body(make_test_character())
    thin = attach_equipment(body, arm, make_test_sword(blade_radius=0.004, guard_radius=0.004))
    assert min(_blade_thickness(thin)) >= 0.98 * BLADE_TARGET * BODY_HEIGHT
    assert max(_blade_thickness(thin)) <= 1.05 * BLADE_TARGET * BODY_HEIGHT
    _check_sword_in_hand(thin, _hand_center(body, arm, "hand_r"))
    lo, hi = _world_bbox(thin)
    verts, _ = _evaluated_world_vertices(thin)
    for end in (lo.x, hi.x):                                  # bras de la garde, eux aussi
        tip = [v for v in verts if abs(v.x - end) < 0.01]
        for a in (1, 2):
            assert max(v[a] for v in tip) - min(v[a] for v in tip) >= 0.98 * BLADE_TARGET * BODY_HEIGHT
    normal = attach_equipment(body, arm, make_test_sword())
    assert max(_blade_thickness(normal)) == pytest.approx(0.06 * HELD_SIZE["hand_r"] * BODY_HEIGHT, rel=0.02)
    assert BLADE_MIN < BLADE_TARGET


# --- animations de combat de La Crypte (combat, tâche 2) ---------------------------------------

def _bone_directions(arm, names, frames) -> list:
    """Direction monde (tête → queue) de chaque os de `names`, à chaque image de `frames`."""
    import bpy
    out = []
    for f in frames:
        bpy.context.scene.frame_set(int(f), subframe=f - int(f))
        for n in names:
            pb = arm.pose.bones[n]
            out.append((arm.matrix_world @ pb.tail - arm.matrix_world @ pb.head).normalized())
    return out


def test_import_actions_matches_bones_without_prefix():
    """Le héros de La Crypte nomme ses os `Spine`, `RightArm`… ; le corps Meshy `mixamorig:Spine`…
    L'action importée fait bouger les os du corps (préfixe et casse ignorés)."""
    import bpy
    from factory.rig import import_actions, use_action
    source = make_test_character(action="wave")
    body, arm = load_body(make_test_character(prefix="mixamorig:"))
    assert import_actions(arm, source) == ["wave"]
    hand = arm.pose.bones["mixamorig:RightHand"]
    bpy.context.view_layer.update()
    rest = arm.matrix_world @ hand.tail
    f0, f1 = use_action(arm, next(a for a in bpy.data.actions if a.name == "wave"))
    bpy.context.scene.frame_set(int(f1))
    assert (arm.matrix_world @ hand.tail - rest).length > 0.5


def test_import_actions_retargets_a_skeleton_with_another_rest_pose():
    """Repos différents (La Crypte en A, bras baissés ; Meshy en T) : rejouer les rotations relatives
    au repos laisserait les bras du corps à l'horizontale. Chaque os du corps prend la direction monde
    de son homologue dans l'animation source, à chaque image."""
    import bpy
    from factory.rig import import_actions, use_action
    source = make_test_character(action="wave", arm_drop_deg=60)
    names = ["Spine", "Head", "RightArm", "RightHand", "LeftArm", "LeftHand"]
    _, src = load_body(source)
    f0, f1 = use_action(src, next(a for a in bpy.data.actions if a.name == "wave"))
    frames = (f0, (f0 + f1) / 2, f1)
    wanted = _bone_directions(src, names, frames)
    reset_scene()
    body, arm = load_body(make_test_character(prefix="mixamorig:"))
    import_actions(arm, source)
    use_action(arm, next(a for a in bpy.data.actions if a.name == "wave"))
    got = _bone_directions(arm, ["mixamorig:" + n for n in names], frames)
    for i, (w, g) in enumerate(zip(wanted, got)):
        assert math.degrees(w.angle(g)) < 2, f"{names[i % len(names)]}, image {frames[i // len(names)]}"
    assert wanted[names.index("RightArm")].z < -0.8      # bras baissé (60°) dès la première image


def test_retargeted_actions_close_the_fingers_the_source_does_not_have():
    """La Crypte n'a pas d'os de doigts : sans eux, les mains du corps Meshy resteraient ouvertes et
    l'épée flotterait. Les doigts du corps prennent la pose de son poing le plus fermé (parmi ses
    propres actions) pendant les actions importées."""
    import bpy
    from factory.rig import import_actions, use_action
    from tests.fixtures import CURL_DEG
    body, arm = load_body(make_test_character(prefix="mixamorig:", fist=True))
    import_actions(arm, make_test_character(action="wave", arm_drop_deg=30))
    hand, tip = arm.pose.bones["mixamorig:RightHand"], arm.pose.bones["mixamorig:RightHandIndex3"]
    open_length = (tip.bone.tail_local - hand.bone.head_local).length
    use_action(arm, next(a for a in bpy.data.actions if a.name == "wave"))
    for f in (1, 5, 10):
        bpy.context.scene.frame_set(f)
        curled = (tip.tail - hand.head).length
        assert curled < open_length - 0.03, f"image {f} : doigts ouverts"
        finger = arm.pose.bones["mixamorig:RightHandIndex1"]
        bend = finger.matrix_basis.to_quaternion().angle
        assert math.degrees(bend) == pytest.approx(CURL_DEG, abs=1)


def _curves(action) -> dict:
    return {(fc.data_path, fc.array_index): [tuple(k.co) for k in fc.keyframe_points]
            for layer in action.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves}


def test_actions_of_the_same_skeleton_are_kept_as_they_are():
    """Même squelette (R31, heros_corps → heros_torse_nu) : les courbes de l'action sont gardées
    telles quelles (ni rééchantillonnées ni recalculées)."""
    import bpy
    from factory.rig import import_actions
    source = make_test_character(action="wave")
    load_body(source)
    original = _curves(next(a for a in bpy.data.actions if a.name == "wave"))
    reset_scene()
    body, arm = load_body(make_test_character())
    import_actions(arm, source)
    assert _curves(next(a for a in bpy.data.actions if a.name == "wave")) == original


def test_rest_angle_ignores_the_quaternion_sign():
    """q et -q sont la même rotation : `rotation_difference(...).angle` donne alors ~358° pour deux
    os presque identiques (cas réel heros_corps → heros_torse_nu : LeftForeArm 358,3°)."""
    from mathutils import Quaternion
    from factory.rig import _rest_angle_deg
    a = Quaternion((1, 0, 0, 0))
    b = -Quaternion((0, 0, 1), math.radians(2))
    assert _rest_angle_deg(a, b) == pytest.approx(2, abs=1e-3)


def test_same_bone_names_keep_the_curves_even_with_a_slightly_different_rest():
    """R31 : mêmes noms d'os (heros_corps → heros_torse_nu), repos à quelques degrés près (doigts
    ~26° sur les vrais fichiers) : les courbes sont gardées, pas reciblées (pas de poing imposé)."""
    import bpy
    from factory.rig import import_actions
    source = make_test_character(action="wave", arm_drop_deg=4)
    load_body(source)
    original = _curves(next(a for a in bpy.data.actions if a.name == "wave"))
    reset_scene()
    body, arm = load_body(make_test_character())
    import_actions(arm, source)
    assert _curves(next(a for a in bpy.data.actions if a.name == "wave")) == original


def _tip_vertices(glb) -> list:
    """Indices des sommets du bout de la pointe du bouclier de test (z ≤ -0,4 sur le GLB seul)."""
    import bpy
    from factory.rig import _import_piece
    raw = _import_piece(glb)
    tip = [v.index for v in raw.data.vertices if v.co.z <= -0.4]
    bpy.data.objects.remove(raw, do_unlink=True)
    return tip


def _forearm_weight(shield, bone="LeftForeArm") -> float:
    """Poids du bouclier qui suit l'avant-bras : sur l'os lui-même, ou sur un os enfant (roulis, tenue
    de combat)."""
    arm = shield.parent
    total = 0.0
    for g in shield.data.vertices[0].groups:
        b = arm.data.bones.get(shield.vertex_groups[g.group].name)
        if b is not None and (b.name == bone or (b.parent is not None and b.parent.name == bone)):
            total += g.weight
    return total


@pytest.mark.parametrize("anim, hold", [("parry", "locomotion"), ("block", "locomotion"), ("parry", "combat"),
                                        ("block", "combat"), ("idle", "combat")])
def test_shield_guard_is_on_the_forearm_facing_forward_turned_outward(anim, hold):
    """Revue (combat, tâche 2) : en parade et en blocage, le bouclier à 30 % de l'avant-bras et tourné
    vers l'extérieur restait derrière (axe à 70° de l'avant-bras). En garde (parry, block ; idle aussi
    en tenue de combat, C15) il est tout entier sur l'avant-bras, pointe vers la main, face vers l'avant
    du torse (qui suit sa rotation) tournée de SHIELD_GUARD_OUT_DEG (levée, en combat : SHIELD_RAISED_OUT_DEG) vers l'extérieur, pour se voir à
    côté du corps de dos (C16) ; repasser en marche rend la tenue de la locomotion."""
    import bpy
    import numpy as np
    from factory.rig import FORWARD, SHIELD_FOREARM_SHARE, SHIELD_GUARD_OUT_DEG, SHIELD_RAISED_OUT_DEG, use_action
    body, arm = load_body(make_test_character(forearm=True, arm_actions=("parade", "marche")))
    glb = make_test_shield()
    boss, tip = _boss_vertices(glb), _tip_vertices(glb)
    shield = attach_equipment(body, arm, glb, shield_hold=hold)
    parade = next(a for a in bpy.data.actions if a.name.startswith("parade"))
    f0, f1 = use_action(arm, parade, anim)
    raised = hold == "combat" and anim in ("parry", "block")      # garde levée du combat, vue de trois quarts
    out = math.radians(SHIELD_RAISED_OUT_DEG if raised else SHIELD_GUARD_OUT_DEG)
    guard = FORWARD * math.cos(out) + Vector((-1, 0, 0)) * math.sin(out)   # bras gauche du test : -X
    for f, turn in ((f0, 0.0), (f1, 40.0)):
        bpy.context.scene.frame_set(int(f))
        wanted = Matrix.Rotation(math.radians(turn), 3, "Z") @ guard
        face = _shield_face(shield, boss)
        assert math.degrees(face.angle(wanted)) < 8, f"image {f} : face loin de la garde"
        pts = np.array(_evaluated_world_vertices(shield)[0])
        forearm = arm.pose.bones["LeftForeArm"]
        along = (forearm.tail - forearm.head).normalized()
        long_axis = Vector(pts[tip].mean(axis=0) - pts.mean(axis=0)).normalized()
        assert math.degrees(long_axis.angle(along)) < 10, f"image {f} : pointe hors de l'axe de l'avant-bras"
    assert _forearm_weight(shield) == pytest.approx(1.0)
    use_action(arm, next(a for a in bpy.data.actions if a.name.startswith("marche")), "walk")
    assert _forearm_weight(shield) == pytest.approx(1.0 if hold == "combat" else SHIELD_FOREARM_SHARE)


@pytest.mark.parametrize("anim", ["idle", "attack", "run"])
def test_combat_hold_puts_the_shield_on_the_forearm_for_every_action(anim):
    """Ruling C15 : dans l'atlas de combat, le bouclier est à 100 % sur l'avant-bras quelle que soit
    l'action (sinon il se couchait en collier sur les épaules en attack et slashr) ; la tenue par
    défaut (exploration) reste à SHIELD_FOREARM_SHARE pour ces mêmes noms."""
    import bpy
    from factory.rig import SHIELD_FOREARM_SHARE, use_action
    weights = {}
    for hold in ("locomotion", "combat"):
        reset_scene()
        body, arm = load_body(make_test_character(forearm=True, arm_actions=("marche",)))
        shield = attach_equipment(body, arm, make_test_shield(), shield_hold=hold)
        use_action(arm, next(a for a in bpy.data.actions if a.name.startswith("marche")), anim)
        weights[hold] = _forearm_weight(shield)
    assert weights == pytest.approx({"locomotion": SHIELD_FOREARM_SHARE, "combat": 1.0})


def test_unknown_shield_hold_is_rejected():
    body, arm = load_body(make_test_character(forearm=True))
    with pytest.raises(ValueError, match="tenue du bouclier"):
        attach_equipment(body, arm, make_test_shield(), shield_hold="parade")


def test_numbered_spine_bones_are_paired_by_depth_not_by_number():
    """La Crypte numérote sa colonne depuis le haut (Hips → Spine02 → Spine01 → Spine → épaules),
    Mixamo depuis le bas (Hips → Spine → Spine1 → Spine2 → épaules) : les os d'une même famille sont
    appariés dans l'ordre de la hiérarchie ; les autres par nom (préfixe, casse, zéros ignorés)."""
    from factory.rig import match_bones
    crypte = {"Hips": 0, "Spine02": 1, "Spine01": 2, "Spine": 3, "neck": 4, "LeftArm": 6, "headfront": 6}
    mixamo = {"mixamorig:Hips": 0, "mixamorig:Spine": 1, "mixamorig:Spine1": 2, "mixamorig:Spine2": 3,
              "mixamorig:Neck": 4, "mixamorig:LeftArm": 6, "mixamorig:LeftHandIndex1": 8}
    assert match_bones(crypte, mixamo) == {
        "Hips": "mixamorig:Hips", "Spine02": "mixamorig:Spine", "Spine01": "mixamorig:Spine1",
        "Spine": "mixamorig:Spine2", "neck": "mixamorig:Neck", "LeftArm": "mixamorig:LeftArm"}


def test_combat_hold_rolls_the_shield_at_every_frame():
    """Revue (C15) : en thrust, l'avant-bras tendu tourne sur lui-même et un roulis unique par action
    laissait le bouclier de chant, en planche. En tenue de combat, le roulis est visé à chaque image
    (comme makeShieldAim de La Crypte) : la face reste sur la visée au début, au milieu et à la fin
    d'une action où le bras tourne de 110° ; le bouclier reste rigide."""
    import bpy
    import numpy as np
    from factory.rig import FORWARD, SHIELD_HOLDS, use_action
    body, arm = load_body(make_test_character(arm_actions=("vrille",)))
    glb = make_test_shield()
    boss = _boss_vertices(glb)
    shield = attach_equipment(body, arm, glb, shield_hold="combat")
    out = math.radians(SHIELD_HOLDS["combat"]["*"].outward_deg)
    wanted = FORWARD * math.cos(out) + Vector((-1, 0, 0)) * math.sin(out)
    f0, f1 = use_action(arm, next(a for a in bpy.data.actions if a.name.startswith("vrille")), "run")
    shapes = []
    for f in (f0, (f0 + f1) / 2, f1):
        bpy.context.scene.frame_set(int(f), subframe=f - int(f))
        face = _shield_face(shield, boss)
        target = wanted - _arm_down_axis(arm) * wanted.dot(_arm_down_axis(arm))
        assert math.degrees(face.angle(target.normalized())) < 6, f"image {f}"
        shapes.append(np.array(_evaluated_world_vertices(shield)[0]))
    d = [np.linalg.norm(x[:50] - x[50:100], axis=1) for x in shapes]
    assert np.abs(d[0] - d[2]).max() < 2e-3, "bouclier déformé"


def _arm_down_axis(arm):
    pb = arm.pose.bones["LeftArm"]
    return (pb.tail - pb.head).normalized()
