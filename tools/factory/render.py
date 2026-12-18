"""Rendu d'un héros habillé en calques pixel art : une image couleur + une image de profondeur par
calque (corps, chaque pièce d'équipement), animation, direction et image.

Chaque calque est rendu seul (les autres masqués) avec la même caméra : le jeu compose ensuite
n'importe quelle combinaison d'équipement par test de profondeur.

Conventions (partagées avec la page de jeu) :
- caméra orthographique, élévation 30°, fixe par rapport à l'écran ; c'est elle qui tourne
  autour de l'axe vertical du corps (avec le soleil, qui reste donc toujours à gauche de l'écran).
  Le personnage n'est pas touché ;
- direction k = 0 : le personnage fait face à la caméra (il regarde vers le bas de l'écran).
  L'avant du personnage est -Y Blender, c'est-à-dire +Z glTF (convention glTF/Meshy) ;
  k augmente dans le sens horaire à l'écran, de 360°/directions (45° pour 8) par pas :
  k = 2 regarde vers la gauche de l'écran, k = 4 tourne le dos, k = 6 regarde vers la droite.
  Pour cela la caméra tourne de +45°·k (sens trigonométrique vu de dessus), ce qui équivaut à
  tourner le personnage de -45°·k ;
- échelle : la hauteur projetée du corps au repos, vue en k = 0, fait `hero_px - 2` pixels, soit
  `hero_px` avec le contour de 1 pixel en haut et en bas ;
- ancre : le point au sol sous le centre du corps (centre de sa boîte englobante au repos, z minimal)
  tombe sur le coin de pixel `anchor` (x vers la droite, y vers le bas), le même pour tous les
  calques, animations, directions et images ;
- profondeur : 8 bits, 0 = fond ; corps dans [1, 253], 253 = point le plus proche de la caméra de la
  sphère englobante du corps au repos, 1 = le plus lointain (valeurs hors sphère écrêtées) ;
  pièces d'équipement décalées de +2 niveaux vers la caméra (donc dans [3, 255]) pour ne pas être
  traversées par le corps. La normalisation est la même pour tous les calques, images et directions.
  Un pixel de contour prend la profondeur de son voisin le plus proche moins 2 niveaux ; à égalité,
  le calque dessiné en dernier (l'équipement) doit l'emporter (test de profondeur « >= »).

Moteur : Cycles sur CPU (le module bpy sans GPU ne fait tourner Eevee qu'en rendu logiciel, ~1 min
par image), 32 échantillons (8 laissent un grain visible après quantification), filtre de pixel gaussien de largeur 0,01 (rendu crénelé : chaque
pixel est échantillonné en son centre), sans débruitage. La profondeur est rendue dans une seconde
passe avec un matériau d'émission qui écrit la profondeur normalisée (EXR flottant, relu par bpy),
avec les mêmes échantillons ; un pixel opaque en couleur mais pas entièrement couvert en profondeur
prend la profondeur de ses voisins.
"""
from __future__ import annotations

import json
import math
import tempfile
from dataclasses import dataclass
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image

from factory.rig import RigError, attach_equipment, load_body
from pixel.palette import darkest, load_palette, quantize

BODY_LAYER = "corps"
ELEVATION_DEG = 30.0
SUN_COLOR = "#FFB066"
AMBIENT_COLOR = "#3A2A22"
SUN_STRENGTH = 3.0
AMBIENT_STRENGTH = 1.0
# Direction de la lumière du soleil dans le repère de la caméra (droite, haut, vers la caméra) :
# elle vient de la gauche, d'un peu au-dessus et de devant.
SUN_TRAVEL = (1.0, -0.6, -0.7)
COLOR_SAMPLES = 32
FILTER_WIDTH = 0.01
OUTLINE_PX = 1
MARGIN_PX = 1                      # marge transparente au-delà du contour
DEPTH_BODY_RANGE = (1, 253)
EQUIPMENT_DEPTH_BIAS = 2
# Animations jouées en boucle ; toutes les autres (attack, hit…) se terminent sur leur pose finale.
LOOP_ANIMS = {"idle", "walk"}
OUTLINE_DEPTH_DROP = 2


@dataclass(kw_only=True)
class RenderSpec:
    """Ce qu'il faut rendre. Champs nommés obligatoires : body, items, anims, out."""
    body: Path
    items: list[Path]
    anims: list[str]
    fps: int = 12
    hero_px: int = 56
    directions: int = 8
    out: Path


def _linear(hex_color: str) -> tuple:
    c = np.array([int(hex_color[i:i + 2], 16) for i in (1, 3, 5)]) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return tuple(float(v) for v in lin)


# --- géométrie ---------------------------------------------------------------------------------

def _world_vertices(objs) -> np.ndarray:
    """Sommets monde (n, 3) des maillages évalués (pose courante)."""
    deps = bpy.context.evaluated_depsgraph_get()
    chunks = []
    for obj in objs:
        ev = obj.evaluated_get(deps)
        mesh = ev.to_mesh()
        co = np.empty(len(mesh.vertices) * 3, dtype=np.float64)
        mesh.vertices.foreach_get("co", co)
        ev.to_mesh_clear()
        m = np.array(ev.matrix_world)
        chunks.append(co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3])
    return np.concatenate(chunks) if chunks else np.zeros((0, 3))


def _camera_basis(k: int, directions: int) -> tuple:
    """(droite, haut, avant) de la caméra pour la direction k, en coordonnées monde."""
    el = math.radians(ELEVATION_DEG)
    phi = 2 * math.pi * k / directions
    # k = 0 : caméra côté -Y (devant le personnage), regard vers +Y et vers le bas.
    forward = np.array([-math.sin(phi) * math.cos(el), math.cos(phi) * math.cos(el), -math.sin(el)])
    right = np.array([math.cos(phi), math.sin(phi), 0.0])
    up = np.cross(right, forward)
    return right, up, forward


@dataclass
class _Framing:
    scale: float           # pixels par mètre
    anchor_world: np.ndarray
    anchor_px: tuple       # (ax, ay), coin de pixel
    size: tuple            # (w, h)
    center: np.ndarray     # centre de la sphère englobante du corps au repos
    radius: float


def _screen(points: np.ndarray, anchor: np.ndarray, k: int, directions: int, scale: float) -> np.ndarray:
    """Coordonnées écran (x vers la droite, y vers le haut) en pixels, relatives à l'ancre."""
    right, up, _ = _camera_basis(k, directions)
    rel = points - anchor
    return np.stack([rel @ right, rel @ up], axis=1) * scale


# --- scène -------------------------------------------------------------------------------------

def _find_action(name: str) -> bpy.types.Action:
    actions = list(bpy.data.actions)
    for a in actions:
        if a.name == name:
            return a
    for a in actions:
        if a.name.startswith(name):
            return a
    raise RigError(f"animation « {name} » introuvable ; animations trouvées : "
                   f"{', '.join(a.name for a in actions) or 'aucune'}")


def _use_action(armature, action) -> list:
    """Active l'action sur l'armature ; renvoie les images (scène) à échantillonner."""
    ad = armature.animation_data or armature.animation_data_create()
    for track in ad.nla_tracks:
        track.mute = True
    ad.action = action
    slots = getattr(action, "slots", None)
    if slots and getattr(ad, "action_slot", None) is None:
        ad.action_slot = slots[0]
    return list(action.frame_range)


def _sample_frames(frame_range, fps: int, loop: bool) -> list:
    """Images de scène (flottantes) à échantillonner, environ `fps` par seconde.

    Boucle : n = arrondi(durée × fps) images aux instants i/fps, sans la dernière clé (elle répète
    la première pose). Hors boucle : n = arrondi(durée × fps) + 1 images réparties de la première à
    la dernière clé incluses, pour que la pose finale (fin d'attaque, de coup reçu) soit rendue.
    """
    scene = bpy.context.scene
    scene_fps = scene.render.fps / scene.render.fps_base
    start, end = frame_range
    duration = max(0.0, (end - start) / scene_fps)
    steps = round(duration * fps)
    if steps == 0:
        return [start]
    if loop:
        return [start + i * scene_fps / fps for i in range(steps)]
    return [start + (end - start) * i / steps for i in range(steps + 1)]


def _set_frame(frame: float) -> None:
    whole = math.floor(frame)
    bpy.context.scene.frame_set(int(whole), subframe=frame - whole)
    bpy.context.view_layer.update()


def _setup_render(scene, size) -> None:
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.pixel_filter_type = "GAUSSIAN"   # Cycles ignore la largeur du filtre « BOX » (1 px)
    scene.cycles.filter_width = FILTER_WIDTH
    scene.cycles.max_bounces = 2
    scene.cycles.diffuse_bounces = 1
    scene.cycles.glossy_bounces = 1
    scene.cycles.transmission_bounces = 0
    scene.cycles.volume_bounces = 0
    scene.cycles.transparent_max_bounces = 2
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0


def _setup_world(scene) -> None:
    world = bpy.data.worlds.new("Ambiance")      # Blender 5 : arbre de nœuds créé d'office
    bg = world.node_tree.nodes.get("Background") or world.node_tree.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (*_linear(AMBIENT_COLOR), 1.0)
    bg.inputs["Strength"].default_value = AMBIENT_STRENGTH
    scene.world = world


def _new_object(name, data):
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _depth_material() -> tuple:
    """Matériau d'émission qui écrit t = (lointain - profondeur_vue) / diamètre, soit 1 au point de la
    sphère du corps le plus proche de la caméra et 0 au plus lointain ; renvoie (mat, entrée
    « lointain », entrée « diamètre »)."""
    mat = bpy.data.materials.new("Profondeur")
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    cam = nodes.new("ShaderNodeCameraData")
    sub = nodes.new("ShaderNodeMath")
    sub.operation = "SUBTRACT"
    div = nodes.new("ShaderNodeMath")
    div.operation = "DIVIDE"
    emit = nodes.new("ShaderNodeEmission")
    emit.inputs["Strength"].default_value = 1.0
    out = nodes.new("ShaderNodeOutputMaterial")
    links.new(cam.outputs["View Z Depth"], sub.inputs[1])
    links.new(sub.outputs[0], div.inputs[0])
    links.new(div.outputs[0], emit.inputs["Color"])
    links.new(emit.outputs[0], out.inputs["Surface"])
    return mat, sub.inputs[0], div.inputs[1]


# --- images ------------------------------------------------------------------------------------

def _render_to(path: Path, fmt: str) -> None:
    scene = bpy.context.scene
    settings = scene.render.image_settings
    settings.file_format = fmt
    settings.color_mode = "RGBA"
    settings.color_depth = "32" if fmt == "OPEN_EXR" else "8"
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def _read_exr(path: Path, size) -> np.ndarray:
    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        w, h = size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
    finally:
        bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[::-1]          # bpy : de bas en haut


def _neighbours(mask: np.ndarray) -> list:
    p = np.pad(mask, 1)
    return [p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:]]


def _outline(color: np.ndarray, depth: np.ndarray, ink) -> tuple:
    """Ajoute un contour de 1 pixel (4-connexité) autour des pixels opaques ; la profondeur du
    contour est celle du pixel voisin le plus proche de la caméra, reculée de OUTLINE_DEPTH_DROP
    niveaux : le contour d'un calque ne masque pas la surface d'un autre calque au même endroit,
    mais reste devant ce qui est nettement derrière."""
    solid = color[..., 3] > 0
    ring = ~solid & np.logical_or.reduce(_neighbours(solid))
    color = color.copy()
    color[ring] = (*ink, 255)
    pd = np.pad(np.where(solid, depth, 0), 1)
    near = np.maximum.reduce([pd[:-2, 1:-1], pd[2:, 1:-1], pd[1:-1, :-2], pd[1:-1, 2:]])
    depth = np.where(ring, np.maximum(near - OUTLINE_DEPTH_DROP, 1), depth)
    return color, depth


def _depth_levels(t: np.ndarray, covered: np.ndarray, solid: np.ndarray, bias: int) -> np.ndarray:
    """Niveaux 8 bits des pixels `solid` (opaques en couleur). `t` (0 loin … 1 proche) n'est fiable que
    là où la passe de profondeur couvre entièrement le pixel (`covered`) ; ailleurs le pixel prend le
    niveau du voisin couvert le plus proche de la caméra (dilatations successives)."""
    lo, hi = DEPTH_BODY_RANGE
    levels = np.where(covered, lo + np.rint(np.clip(t, 0.0, 1.0) * (hi - lo)).astype(int) + bias, 0)
    known = covered.copy()
    while (solid & ~known).any():
        pad = np.pad(np.where(known, levels, 0), 1)
        near = np.maximum.reduce([pad[:-2, 1:-1], pad[2:, 1:-1], pad[1:-1, :-2], pad[1:-1, 2:]])
        grow = solid & ~known & (near > 0)
        if not grow.any():
            levels = np.where(solid & ~known, lo + bias, levels)     # îlot sans aucune profondeur
            break
        levels = np.where(grow, near, levels)
        known |= grow
    return np.where(solid, levels, 0)


# --- calage ------------------------------------------------------------------------------------

def _framing(spec: RenderSpec, armature, body_objs, all_objs, frames_by_anim) -> _Framing:
    previous = armature.data.pose_position
    armature.data.pose_position = "REST"
    bpy.context.view_layer.update()
    rest = _world_vertices(body_objs)
    armature.data.pose_position = previous
    bpy.context.view_layer.update()
    if not len(rest):
        raise RigError("corps sans sommets, rendu impossible")
    lo, hi = rest.min(axis=0), rest.max(axis=0)
    center = (lo + hi) / 2
    radius = float(np.linalg.norm(hi - lo) / 2)
    anchor = np.array([center[0], center[1], lo[2]])
    projected = _screen(rest, anchor, 0, spec.directions, 1.0)[:, 1]
    span = projected.max() - projected.min()
    if span <= 1e-9:
        raise RigError("corps de hauteur nulle, rendu impossible")
    scale = (spec.hero_px - 2 * OUTLINE_PX) / span

    # Étendue écran de tout ce qui sera rendu (tous calques, images, directions).
    extent = np.zeros(4)  # gauche, droite, haut, bas (pixels, valeurs positives)
    for action, frames in frames_by_anim.values():
        _use_action(armature, action)
        for f in frames:
            _set_frame(f)
            pts = _world_vertices(all_objs)
            for k in range(spec.directions):
                xy = _screen(pts, anchor, k, spec.directions, scale)
                extent = np.maximum(extent, [-xy[:, 0].min(), xy[:, 0].max(), xy[:, 1].max(), -xy[:, 1].min()])
    pad = OUTLINE_PX + MARGIN_PX
    half_w = math.ceil(max(extent[0], extent[1])) + pad
    top = math.ceil(extent[2]) + pad
    bottom = math.ceil(extent[3]) + pad
    return _Framing(scale, anchor, (half_w, top), (2 * half_w, top + bottom), center, radius)


def _place_camera(cam, sun, framing: _Framing, k: int, directions: int) -> float:
    """Place caméra et soleil pour la direction k ; renvoie la profondeur vue du point le plus lointain
    de la sphère englobante du corps (là où la profondeur normalisée vaut 0)."""
    right, up, forward = _camera_basis(k, directions)
    w, h = framing.size
    ax, ay = framing.anchor_px
    # Le centre de l'image (w/2, h/2) vise ce point : l'ancre tombe alors sur le pixel (ax, ay).
    target = framing.anchor_world + up * (ay - h / 2) / framing.scale - right * (ax - w / 2) / framing.scale
    distance = 10 * framing.radius + 1
    position = target - forward * distance
    basis = np.column_stack([right, up, -forward])
    m = Matrix.Identity(4)
    for i in range(3):
        for j in range(3):
            m[i][j] = basis[i, j]
        m[i][3] = position[i]
    cam.matrix_world = m
    travel = np.column_stack([right, up, -forward]) @ np.array(SUN_TRAVEL)
    sun.rotation_euler = Vector(-travel).to_track_quat("Z", "Y").to_euler()
    return float((framing.center - position) @ forward + framing.radius)


# --- point d'entrée ----------------------------------------------------------------------------

def render_layers(spec: RenderSpec) -> dict:
    """Rend chaque calque seul pour chaque animation, direction et image.

    Écrit `out/<calque>/<anim>/<dir>_<image>.png` (RGBA, palette + contour) et
    `.../<dir>_<image>.depth.png` (niveaux de gris 8 bits), plus `out/rendu.json` (taille de cellule,
    ancre, fps, nombre d'images par animation, conventions de profondeur et de direction).
    Renvoie `{calque: {anim: nb_images}}`.
    """
    out = Path(spec.out)
    stems = [Path(p).stem for p in spec.items]
    if len(set(stems)) != len(stems) or BODY_LAYER in stems:
        raise ValueError(f"noms de pièces en double ou réservés : {', '.join(stems)}")
    palette = load_palette()
    ink = darkest(palette)

    body, armature = load_body(Path(spec.body))
    items = {stem: attach_equipment(body, armature, Path(p)) for stem, p in zip(stems, spec.items)}
    item_objs = set(items.values())
    # Calque corps : tous les maillages déformés par l'armature (corps, yeux, cheveux…), hors pièces.
    # Les autres objets de la scène (ex. formes d'os « Icosphere » créées par l'import glTF) ne sont pas rendus.
    body_objs = [
        o for o in bpy.context.scene.objects
        if o.type == "MESH" and o not in item_objs
        and any(m.type == "ARMATURE" and m.object == armature for m in o.modifiers)
    ]
    layers = {BODY_LAYER: body_objs, **{stem: [obj] for stem, obj in items.items()}}
    all_objs = [o for objs in layers.values() for o in objs]
    for o in bpy.context.scene.objects:
        if o not in all_objs:
            o.hide_render = True

    frames_by_anim = {}
    for name in spec.anims:
        action = _find_action(name)
        frames_by_anim[name] = (action, _sample_frames(_use_action(armature, action), spec.fps, name in LOOP_ANIMS))
    framing = _framing(spec, armature, body_objs, all_objs, frames_by_anim)

    scene = bpy.context.scene
    _setup_render(scene, framing.size)
    scene.cycles.samples = COLOR_SAMPLES
    _setup_world(scene)
    cam_data = bpy.data.cameras.new("Camera")
    cam_data.type = "ORTHO"
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.ortho_scale = framing.size[0] / framing.scale
    cam_data.clip_start = 0.01
    cam_data.clip_end = 20 * framing.radius + 2
    cam = _new_object("Camera", cam_data)
    scene.camera = cam
    sun_data = bpy.data.lights.new("Soleil", "SUN")
    sun_data.color = _linear(SUN_COLOR)
    sun_data.energy = SUN_STRENGTH
    sun_data.angle = 0.0
    sun = _new_object("Soleil", sun_data)
    depth_mat, far_input, diameter_input = _depth_material()
    diameter_input.default_value = 2 * framing.radius
    view_layer = bpy.context.view_layer

    counts = {layer: {} for layer in layers}
    with tempfile.TemporaryDirectory(prefix="rendu_") as tmp:
        tmp = Path(tmp)
        for anim, (action, frames) in frames_by_anim.items():
            _use_action(armature, action)
            for layer in layers:
                (out / layer / anim).mkdir(parents=True, exist_ok=True)
                counts[layer][anim] = len(frames)
            for i, f in enumerate(frames):
                _set_frame(f)
                for k in range(spec.directions):
                    far_input.default_value = _place_camera(cam, sun, framing, k, spec.directions)
                    for layer, objs in layers.items():
                        for o in all_objs:
                            o.hide_render = o not in objs
                        view_layer.material_override = None
                        _render_to(tmp / "c.png", "PNG")
                        with Image.open(tmp / "c.png") as shot:
                            color = np.array(quantize(shot, palette))
                        view_layer.material_override = depth_mat
                        _render_to(tmp / "d.exr", "OPEN_EXR")
                        exr = _read_exr(tmp / "d.exr", framing.size)
                        bias = 0 if layer == BODY_LAYER else EQUIPMENT_DEPTH_BIAS
                        levels = _depth_levels(exr[..., 0], exr[..., 3] >= 1.0, color[..., 3] > 0, bias)
                        color, levels = _outline(color, levels, ink)
                        stem = out / layer / anim / f"{k}_{i}"
                        Image.fromarray(color, "RGBA").save(stem.with_suffix(".png"))
                        Image.fromarray(levels.astype(np.uint8), "L").save(stem.with_suffix(".depth.png"))
        view_layer.material_override = None

    meta = {
        "cell": list(framing.size),
        "anchor": list(framing.anchor_px),
        "fps": spec.fps,
        "directions": spec.directions,
        "anims": {
            anim: {"frames": len(frames), "loop": anim in LOOP_ANIMS}
            for anim, (_, frames) in frames_by_anim.items()
        },
        "layers": list(layers),
        "hero_px": spec.hero_px,
        "pixels_per_meter": framing.scale,
        "elevation_deg": ELEVATION_DEG,
        "direction": "k=0 face caméra (bas de l'écran), sens horaire à l'écran, 360/directions degrés par pas",
        "depth": {
            "background": 0,
            "body_range": list(DEPTH_BODY_RANGE),
            "equipment_bias": EQUIPMENT_DEPTH_BIAS,
            "closer_is_higher": True,
            "sphere_radius_m": framing.radius,
        },
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / "rendu.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
    return counts
