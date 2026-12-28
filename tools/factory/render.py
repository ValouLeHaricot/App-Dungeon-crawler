"""Rendu d'un héros habillé en calques pixel art : une image couleur + une image de profondeur par
calque (corps, chaque pièce d'équipement), animation, direction et image.

Chaque calque est rendu seul (les autres masqués) avec la même caméra : le jeu compose ensuite
n'importe quelle combinaison d'équipement par test de profondeur.

Conventions (partagées avec la page de jeu) :
- caméra orthographique, élévation 30° (`elevation` : 4° en combat), fixe par rapport à l'écran ; c'est elle qui tourne
  autour de l'axe vertical du corps (avec le soleil, qui reste donc toujours à gauche de l'écran).
  Le personnage n'est pas touché ;
- direction k = 0 : le personnage fait face à la caméra (il regarde vers le bas de l'écran).
  L'avant du personnage est -Y Blender, c'est-à-dire +Z glTF (convention glTF/Meshy) ;
  k augmente dans le sens horaire à l'écran, de 360°/directions (45° pour 8) par pas :
  k = 2 regarde vers la gauche de l'écran, k = 4 tourne le dos, k = 6 regarde vers la droite.
  Pour cela la caméra tourne de +45°·k (sens trigonométrique vu de dessus), ce qui équivaut à
  tourner le personnage de -45°·k ; `view` (k fractionnaire) décale la caméra d'une planche à une seule
  direction, dont l'étiquette ne change pas (combat : 4,55 pour 5 et 0,55 pour 1, champ `vue` du JSON) ;
- échelle : la hauteur projetée du corps au repos, vue en k = 0, fait `hero_px - 2` pixels, soit
  `hero_px` avec le contour de 1 pixel en haut et en bas (`round(hero_px × scale)` avec un facteur de
  taille, pour les monstres) ;
- ancre : le point au sol sous le centre du corps (centre de sa boîte englobante au repos, z minimal)
  tombe sur le coin de pixel `anchor` (x vers la droite, y vers le bas), le même pour tous les
  calques, animations, directions et images ;
- profondeur : 8 bits, 0 = fond ; corps dans [1, 251], 251 = point le plus proche de la caméra de la
  sphère englobante du corps au repos, 1 = le plus lointain (valeurs hors sphère écrêtées) ;
  pièces d'équipement décalées de EQUIPMENT_DEPTH_BIAS = 4 niveaux vers la caméra (donc dans
  [5, 255]) pour ne pas être traversées par le corps. La normalisation est la même pour tous les calques, images et directions.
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

import hashlib
import json
import math
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image
from PIL.PngImagePlugin import PngInfo

from factory import coups, coups_bouclier
from factory.accessoires import add_eyes, aim_weapon, glow_points, hold_weapon, hold_wrist, release_wrist
from factory.deux_mains import TwoHands
from factory.enplace import strip_root_motion
from factory.rig import Fit, RigError, _slot_for, attach_equipment, import_actions, import_sources, load_body
from factory.rig import use_action as _use_action
from factory.textures import apply_external_textures
from pixel.palette import darkest, load_palette, quantize

BODY_LAYER = "corps"
ELEVATION_DEG = 30.0
# Recalé en tâche 8 sur les vrais modèles Meshy (textures sombres) : soleil plus fort et moins orangé,
# ambiance plus présente, pour que l'acier reste gris et lisible au lieu de virer au brun-orange.
SUN_COLOR = "#FFE6CC"
AMBIENT_COLOR = "#403630"
SUN_STRENGTH = 6.0
AMBIENT_STRENGTH = 2.0
# Direction de la lumière du soleil dans le repère de la caméra (droite, haut, vers la caméra) :
# elle vient de la gauche, d'un peu au-dessus et de devant.
SUN_TRAVEL = (1.0, -0.6, -0.7)
COLOR_SAMPLES = 32
FILTER_WIDTH = 0.01
OUTLINE_PX = 1
MARGIN_PX = 1                      # marge transparente au-delà du contour
DEPTH_BODY_RANGE = (1, 251)          # + EQUIPMENT_DEPTH_BIAS = 255 au plus
# 4 niveaux (~3,5 cm pour un héros de 1,9 m) : avec 2, les surfaces d'armure à peine décollées du corps
# (dessus du heaume Meshy) perdaient le test de profondeur.
EQUIPMENT_DEPTH_BIAS = 4
# Animations jouées en boucle (noms logiques) ; toutes les autres (attack, hit…) se terminent sur leur pose finale.
LOOP_ANIMS = {"idle", "walk"}
# Dérive horizontale des hanches (fraction de la hauteur du corps) au-delà de laquelle une boucle est
# jugée « avec déplacement » (root motion) : le personnage partirait puis sauterait à chaque tour.
ROOT_DRIFT_WARN = 0.1
PREVIEW_ZOOM = 4
OUTLINE_DEPTH_DROP = 2


@dataclass(kw_only=True)
class RenderSpec:
    """Ce qu'il faut rendre. Champs nommés obligatoires : body, items, anims, out.

    `anims` : noms logiques (idle, walk, attack, hit…), utilisés partout en sortie ; `actions` associe
    à un nom logique le nom de l'action Blender/Meshy à prendre (ex. {"idle": "Idle_03"}) ; sans
    association, l'action est cherchée par nom (voir `find_action`). `fits` : corrections de calage
    par nom de pièce (`factory.rig.Fit`). `anims_from` : GLB au même squelette dont les actions sont
    ajoutées à celles du corps (ruling R31).

    `scale` : facteur de taille (monstres : facteurs de La Crypte) ; la hauteur au repos visée est
    `round(hero_px × scale)` pixels. `dirs` : directions rendues (toutes par défaut). `in_place` :
    translation horizontale de la racine retirée des animations (`factory.enplace`), sauf pour celles
    de `keep_root_motion`, ramenées pour partir du repos. Des JPG `<corps>_base|_mr|_normal.jpg`
    posés à côté du GLB du corps sont appliqués s'il n'a pas de texture (`factory.textures`), leur
    couleur de base multipliée par `base_gain`. `weapon` (+ `weapon_level`) et `eyes` (points de
    repos glTF sur l'os Head) : accessoires de La Crypte (`factory.accessoires`), cuits dans le corps ;
    les yeux visibles sont listés par image dans `rendu.json` (`glow`, points émissifs). `shield_hold` :
    tenue du bouclier (`factory.rig.SHIELD_HOLDS`), « combat » pour l'atlas de combat du chevalier.
    `only` : seuls calques à rendre (tous si vide) ; le cadrage compte toujours toutes les pièces.

    `elevation` : hauteur de la caméra (degrés) ; `view` : k réel de la seule direction rendue. `style` :
    style d'arme (`factory.coups`) dont les instants vont dans `coups` ; à deux mains, les clips sont ceux
    de `coups.build_combat` (ou `build_exploration` si `exploration`), faits avec les GLB `sources`
    ({nom: glb}), et `anims` les choisit par leur nom.
    """
    body: Path
    items: list[Path]
    anims: list[str]
    actions: dict = field(default_factory=dict)
    fits: dict = field(default_factory=dict)
    anims_from: Path | None = None
    fps: int = 12
    hero_px: int = 56
    scale: float = 1.0
    directions: int = 8
    dirs: list[int] | None = None
    in_place: bool = False
    keep_root_motion: tuple = ()
    base_gain: float = 1.0
    weapon: str | None = None
    weapon_level: int = 1
    eyes: list = field(default_factory=list)
    shield_hold: str = "locomotion"
    only: list = field(default_factory=list)
    elevation: float = ELEVATION_DEG
    view: float | None = None
    style: str | None = None
    exploration: bool = False
    sources: dict = field(default_factory=dict)
    out: Path

    def rendered_dirs(self) -> list:
        """Directions rendues, triées ; ValueError hors de [0, directions[."""
        dirs = sorted(set(range(self.directions) if self.dirs is None else self.dirs))
        if not dirs or dirs[0] < 0 or dirs[-1] >= self.directions:
            raise ValueError(f"directions demandées {self.dirs} hors de 0..{self.directions - 1}")
        if self.view is not None and len(dirs) != 1:
            raise ValueError("--vue décale la caméra d'une seule direction (--dirs)")
        return dirs

    def camera_k(self, k: int) -> float:
        """Direction réelle de la caméra pour la direction étiquetée `k`."""
        return k if self.view is None else self.view

    def target_px(self) -> int:
        """Hauteur au repos visée, contour compris (pixels de jeu)."""
        return round(self.hero_px * self.scale)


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


def _camera_basis(k: float, directions: int, elevation: float = ELEVATION_DEG) -> tuple:
    """(droite, haut, avant) de la caméra pour la direction k, en coordonnées monde."""
    el = math.radians(elevation)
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
    elevation: float = ELEVATION_DEG


def _screen(points: np.ndarray, anchor: np.ndarray, k: float, directions: int, scale: float,
            elevation: float = ELEVATION_DEG) -> np.ndarray:
    """Coordonnées écran (x vers la droite, y vers le haut) en pixels, relatives à l'ancre."""
    right, up, _ = _camera_basis(k, directions, elevation)
    rel = points - anchor
    return np.stack([rel @ right, rel @ up], axis=1) * scale


# --- scène -------------------------------------------------------------------------------------

def _short(name: str) -> str:
    """Nom d'action comparable : sans préfixe `Armature|`, en minuscules."""
    return name.rsplit("|", 1)[-1].strip().lower()


def _object_actions() -> list:
    """Actions qui animent un objet (pas les clés de forme des maillages)."""
    return [a for a in bpy.data.actions
            if not getattr(a, "slots", None) or any(sl.target_id_type == "OBJECT" for sl in a.slots)]


def find_action(logical: str, wanted: str | None = None) -> bpy.types.Action:
    """Action pour l'animation logique `logical`.

    Avec `wanted` (association `--anims walk=Walking`) : l'action de ce nom, à la casse et au préfixe
    `Armature|` près. Sinon : nom égal à `logical` (casse et préfixe ignorés), puis nom qui le
    contient ; zéro ou plusieurs candidates → RigError qui liste les actions disponibles.
    """
    actions = _object_actions()
    available = ", ".join(a.name for a in actions) or "aucune"
    if wanted:
        exact = [a for a in actions if a.name == wanted] or [a for a in actions if _short(a.name) == _short(wanted)]
        if len(exact) == 1:
            return exact[0]
        raise RigError(f"animation « {logical} » : action « {wanted} » "
                       f"{'ambiguë' if exact else 'introuvable'} ; actions disponibles : {available}")
    key = logical.lower()
    for candidates in ([a for a in actions if _short(a.name) == key], [a for a in actions if key in _short(a.name)]):
        if len(candidates) == 1:
            return candidates[0]
        if len(candidates) > 1:
            raise RigError(
                f"animation « {logical} » ambiguë : {', '.join(a.name for a in candidates)} conviennent ; "
                f"préciser avec --anims {logical}=<nom> (actions disponibles : {available})")
    raise RigError(f"animation « {logical} » introuvable ; préciser avec --anims {logical}=<nom> "
                   f"(actions disponibles : {available})")


def _sample_frames(frame_range, fps: int, loop: bool) -> list:
    """Images de scène (flottantes) à échantillonner, environ `fps` par seconde.

    n = arrondi(durée × fps). Boucle : n images également réparties sur [première clé, dernière clé[
    (la dernière clé répète la première pose ; le pas est le même au raccord). Hors boucle : n + 1
    images de la première à la dernière clé incluses, pour que la pose finale (fin d'attaque, de coup
    reçu) soit rendue.
    """
    scene = bpy.context.scene
    scene_fps = scene.render.fps / scene.render.fps_base
    start, end = frame_range
    duration = max(0.0, (end - start) / scene_fps)
    steps = round(duration * fps)
    if steps == 0:
        return [start]
    if loop:
        return [start + (end - start) * i / steps for i in range(steps)]
    return [start + (end - start) * i / steps for i in range(steps + 1)]


def _hip_bone(armature):
    bones = armature.pose.bones
    return next((b for b in bones if _match_any(b.name, ("hips", "pelvis"))), None) or \
        next(b for b in bones if b.parent is None)


def _match_any(name: str, keywords) -> bool:
    low = name.lower()
    return any(k in low for k in keywords)


def root_drift(armature, action, frames, anim: str | None = None) -> float:
    """Plus grand écart horizontal (m, monde) des hanches par rapport à la première image."""
    _use_action(armature, action, anim)
    hip = _hip_bone(armature)
    positions = []
    for f in frames:
        _set_frame(f)
        positions.append(np.array(armature.matrix_world @ hip.head)[:2])
    return float(max(np.linalg.norm(p - positions[0]) for p in positions))


def root_motion_warnings(armature, frames_by_anim, body_height: float) -> list:
    """Avertissements (français) pour les boucles dont les hanches se déplacent (root motion)."""
    warnings = []
    for name, (action, frames) in frames_by_anim.items():
        if name not in LOOP_ANIMS or len(frames) < 2:
            continue
        drift = root_drift(armature, action, frames, name)
        if drift > ROOT_DRIFT_WARN * body_height:
            warnings.append(
                f"Attention : l'animation « {name} » ({action.name}) déplace les hanches de {drift:.2f} m "
                f"à l'horizontale (déplacement intégré, « root motion ») : le héros avancera puis sautera "
                f"en arrière à chaque boucle. Exporter cette animation « sur place » (in place) dans Meshy.")
    return warnings


def _set_frame(frame: float) -> None:
    whole = math.floor(frame)
    bpy.context.scene.frame_set(int(whole), subframe=frame - whole)
    bpy.context.view_layer.update()


def _weapons(objs) -> list:
    """Armes de La Crypte tenues (accessoires) parmi `objs`."""
    return [o for o in objs if "lame_os" in o]


def _pose(armature, frame: float, anim: str, objs) -> None:
    """Image `frame` de l'animation `anim`, poignet tourné pour viser comme dans La Crypte (armes).
    Le poignet est d'abord rendu à l'animation (remis à zéro : une action qui ne l'anime pas ne cumule
    pas les visées), puis visé et ses courbes coupées : le rendu réévalue l'animation à l'image courante
    et effacerait sinon la visée."""
    weapons = _weapons(objs)
    for weapon in weapons:
        release_wrist(armature, weapon)
    _set_frame(frame)
    for weapon in weapons:
        aim_weapon(armature, weapon, anim)
        hold_wrist(armature, weapon)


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
    scene.render.use_persistent_data = True     # garde la scène compilée d'un rendu au suivant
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
    projected = _screen(rest, anchor, 0, spec.directions, 1.0, spec.elevation)[:, 1]
    span = projected.max() - projected.min()
    if span <= 1e-9:
        raise RigError("corps de hauteur nulle, rendu impossible")
    scale = (spec.target_px() - 2 * OUTLINE_PX) / span

    # Étendue écran de tout ce qui sera rendu (tous calques, images, directions).
    # Sans animation (aperçu) : la pose courante seule.
    extent = np.zeros(4)  # gauche, droite, haut, bas (pixels, valeurs positives)
    for anim, (action, frames) in list(frames_by_anim.items()) or [(None, (None, [None]))]:
        if action is not None:
            _use_action(armature, action, anim)
        for f in frames:
            if f is not None:
                _pose(armature, f, anim, all_objs)
            pts = _world_vertices(all_objs)
            for k in spec.rendered_dirs():
                xy = _screen(pts, anchor, spec.camera_k(k), spec.directions, scale, spec.elevation)
                extent = np.maximum(extent, [-xy[:, 0].min(), xy[:, 0].max(), xy[:, 1].max(), -xy[:, 1].min()])
    pad = OUTLINE_PX + MARGIN_PX
    half_w = math.ceil(max(extent[0], extent[1])) + pad
    top = math.ceil(extent[2]) + pad
    bottom = math.ceil(extent[3]) + pad
    return _Framing(scale, anchor, (half_w, top), (2 * half_w, top + bottom), center, radius,
                    spec.elevation)


def _place_camera(cam, sun, framing: _Framing, k: float, directions: int) -> float:
    """Place caméra et soleil pour la direction k ; renvoie la profondeur vue du point le plus lointain
    de la sphère englobante du corps (là où la profondeur normalisée vaut 0)."""
    right, up, forward = _camera_basis(k, directions, framing.elevation)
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

@dataclass
class _Stage:
    """Scène prête à rendre : calques, caméra, soleil, matériau de profondeur."""
    armature: object
    body_objs: list
    layers: dict
    all_objs: list
    frames_by_anim: dict
    framing: _Framing
    palette: np.ndarray
    ink: tuple
    cam: object
    sun: object
    depth_mat: object
    far_input: object


def _load(spec: RenderSpec):
    """Charge corps et pièces ; renvoie (armature, maillages du corps, calques, tous les objets)."""
    stems = [Path(p).stem for p in spec.items]
    if len(set(stems)) != len(stems) or BODY_LAYER in stems:
        raise ValueError(f"noms de pièces en double ou réservés : {', '.join(stems)}")
    unknown = set(spec.fits) - set(stems)
    if unknown:
        raise ValueError(f"--fit pour une pièce absente : {', '.join(sorted(unknown))}")
    body, armature = load_body(Path(spec.body))
    skinned = [o for o in bpy.context.scene.objects if o.type == "MESH"
               and any(m.type == "ARMATURE" and m.object == armature for m in o.modifiers)]
    apply_external_textures(skinned, Path(spec.body), spec.base_gain)
    two_handed = coups.STYLES.get(spec.style)
    if two_handed:
        import_sources(armature, {name: Path(glb) for name, glb in spec.sources.items()})
        grip = find_action("attack", coups.FIST)
    else:
        if spec.anims_from:
            import_actions(armature, Path(spec.anims_from))
        # Prise de l'épée mesurée sur le poing fermé de l'attaque (R30), si elle est demandée.
        grip = find_action("attack", spec.actions.get("attack")) if "attack" in spec.anims else None
    items = {stem: attach_equipment(body, armature, Path(p), spec.fits.get(stem), grip_action=grip,
                                    shield_hold=spec.shield_hold)
             for stem, p in zip(stems, spec.items)}
    if two_handed:
        _bake_two_handed(spec, armature, two_handed, items, grip)
    elif spec.style == "bouclier":
        coups_bouclier.write_clips(armature, grip or find_action("attack"), spec.fps, spec.anims)
    item_objs = set(items.values())
    # Calque corps : tous les maillages déformés par l'armature (corps, yeux, cheveux…), hors pièces.
    # Les autres objets de la scène (ex. formes d'os « Icosphere » créées par l'import glTF) ne sont pas rendus.
    body_objs = [
        o for o in bpy.context.scene.objects
        if o.type == "MESH" and o not in item_objs
        and any(m.type == "ARMATURE" and m.object == armature for m in o.modifiers)
    ]
    # Accessoires des monstres (C10) : cuits dans le calque du corps, mais hors de `body_objs`
    # (taille et ancre restent celles du corps seul).
    props = [hold_weapon(body, armature, spec.weapon, spec.weapon_level)] if spec.weapon else []
    props += add_eyes(armature, spec.eyes) if spec.eyes else []
    layers = {BODY_LAYER: body_objs + props, **{stem: [obj] for stem, obj in items.items()}}
    all_objs = [o for objs in layers.values() for o in objs]
    for o in bpy.context.scene.objects:
        if o not in all_objs:
            o.hide_render = True
    return armature, body_objs, layers, all_objs


def _bake_two_handed(spec: RenderSpec, armature, style, items: dict, fists) -> None:
    """Clips du style à deux mains écrits dans des actions à leur nom (`spec.anims`)."""
    if style.weapon not in items:
        raise ValueError(f"style « {spec.style} » : arme {style.weapon} absente de --items")
    fps = coups.EXPLORATION_FPS if spec.exploration else coups.COMBAT_FPS
    if spec.fps != fps:
        raise ValueError(f"style « {spec.style} » : clips écrits à {fps} images/s, --fps {spec.fps} demandé")
    hands = TwoHands(armature, items[style.weapon], fists, style.spacing, style.grip_at, style.size)
    clips = (coups.build_exploration if spec.exploration else coups.build_combat)(spec.style, hands)
    unknown = set(spec.anims) - set(clips)
    if unknown:
        raise ValueError(f"style « {spec.style} » : clip(s) inconnu(s) : {', '.join(sorted(unknown))} ; "
                         f"disponibles : {', '.join(clips)}")
    for name in spec.anims:
        # Une boucle se referme sur sa première image, comme les animations d'origine.
        poses = clips[name] + clips[name][:1] if name in coups.LOOPS else clips[name]
        hands.bake(name, poses, fps)


def _resolve_anims(spec: RenderSpec, armature) -> dict:
    """{nom logique: (action, images à échantillonner)}."""
    unknown = set(spec.actions) - set(spec.anims)
    if unknown:
        raise ValueError(f"association d'animation sans animation demandée : {', '.join(sorted(unknown))}")
    frames_by_anim = {}
    for name in spec.anims:
        action = find_action(name, spec.actions.get(name))
        frames_by_anim[name] = (action, _sample_frames(_use_action(armature, action, name), spec.fps,
                                                       name in LOOP_ANIMS))
    if spec.in_place:
        actions = {action.name: (name, action) for name, (action, _) in frames_by_anim.items()}
        keep = [a.name for name, a in actions.values() if name in spec.keep_root_motion]
        removed = strip_root_motion(armature, [a for _, a in actions.values()], keep=keep)
        moved = [f"{actions[a][0]} {d:.2f} m" for a, d in removed.items() if d > 0.01]
        if moved:
            print(f"déplacement intégré retiré (sur place) : {', '.join(moved)}")
    return frames_by_anim


def _stage(spec: RenderSpec, armature, body_objs, layers, all_objs, frames_by_anim) -> _Stage:
    palette = load_palette()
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
    return _Stage(armature, body_objs, layers, all_objs, frames_by_anim, framing, palette, darkest(palette),
                  cam, sun, depth_mat, far_input)


def _render_layer(stage: _Stage, layer: str, tmp: Path) -> tuple:
    """Rend le calque seul (caméra déjà placée) ; renvoie (couleur RGBA, niveaux de profondeur)."""
    objs = stage.layers[layer]
    for o in stage.all_objs:
        o.hide_render = o not in objs
    view_layer = bpy.context.view_layer
    view_layer.material_override = None
    _render_to(tmp / "c.png", "PNG")
    with Image.open(tmp / "c.png") as shot:
        color = np.array(quantize(shot, stage.palette))
    view_layer.material_override = stage.depth_mat
    _render_to(tmp / "d.exr", "OPEN_EXR")
    view_layer.material_override = None
    exr = _read_exr(tmp / "d.exr", stage.framing.size)
    bias = 0 if layer == BODY_LAYER else EQUIPMENT_DEPTH_BIAS
    levels = _depth_levels(exr[..., 0], exr[..., 3] >= 1.0, color[..., 3] > 0, bias)
    return _outline(color, levels, stage.ink)


def _body_height(body_objs) -> float:
    pts = _world_vertices(body_objs)
    return float(pts[:, 2].max() - pts[:, 2].min()) if len(pts) else 0.0


def render_layers(spec: RenderSpec) -> dict:
    """Rend chaque calque seul pour chaque animation, direction et image.

    Écrit `out/<calque>/<anim>/<dir>_<image>.png` (RGBA, palette + contour) et
    `.../<dir>_<image>.depth.png` (niveaux de gris 8 bits), plus `out/rendu.json` (taille de cellule,
    ancre, fps, nombre d'images par animation, conventions de profondeur et de direction).
    Les images déjà présentes dans `out` (`--reprise`) sont gardées si ce qu'elles montrent n'a pas changé.
    Les animations sont nommées par leur nom logique (`spec.anims`). Renvoie `{calque: {anim: nb_images}}`.
    """
    out = Path(spec.out)
    armature, body_objs, layers, all_objs = _load(spec)
    unknown = set(spec.only) - set(layers)
    if unknown:
        raise ValueError(f"--only : calque(s) inconnu(s) : {', '.join(sorted(unknown))}")
    frames_by_anim = _resolve_anims(spec, armature)
    for warning in root_motion_warnings(armature, frames_by_anim, _rest_height(armature, body_objs)):
        print(warning)
    stage = _stage(spec, armature, body_objs, layers, all_objs, frames_by_anim)
    framing = stage.framing
    if spec.only:
        layers = {name: layers[name] for name in layers if name in spec.only}

    counts = {layer: {} for layer in layers}
    glow = {anim: [[] for _ in range(spec.directions)] for anim in frames_by_anim}
    with tempfile.TemporaryDirectory(prefix="rendu_") as tmp:
        tmp = Path(tmp)
        for anim, (action, frames) in frames_by_anim.items():
            _use_action(armature, action, anim)
            for layer in layers:
                (out / layer / anim).mkdir(parents=True, exist_ok=True)
                counts[layer][anim] = len(frames)
            for i, f in enumerate(frames):
                _pose(armature, f, anim, stage.all_objs)
                for k in spec.rendered_dirs():
                    stage.far_input.default_value = _place_camera(stage.cam, stage.sun, framing, spec.camera_k(k),
                                                                    spec.directions)
                    for layer in layers:
                        stem = out / layer / anim / f"{k}_{i}"
                        shape = _shape_print(layers[layer], framing, spec.camera_k(k))
                        done = _saved_layer(stem, framing, shape)
                        color, levels = done or _render_layer(stage, layer, tmp)
                        if layer == BODY_LAYER and spec.eyes:
                            glow[anim][k].append(_visible_glow(spec, stage, color, levels, k))
                        if not done:
                            _save_layer(stem, color, levels, framing, shape)

    meta = {
        "cell": list(framing.size),
        "anchor": list(framing.anchor_px),
        "fps": spec.fps,
        "directions": spec.directions,
        "dirs": spec.rendered_dirs(),
        "anims": {
            anim: {"frames": len(frames), "loop": anim in LOOP_ANIMS, **({"glow": glow[anim]} if spec.eyes else {})}
            for anim, (_, frames) in frames_by_anim.items()
        },
        "actions": {anim: action.name for anim, (action, _) in frames_by_anim.items()},
        "layers": list(layers),
        "hero_px": spec.hero_px,
        "scale": spec.scale,
        "pixels_per_meter": framing.scale,
        "elevation_deg": spec.elevation,
        **({} if spec.view is None else {"vue": {"elevation": spec.elevation, "k": spec.view}}),
        **({} if spec.style is None or spec.exploration else {"coups": coups.COUPS[spec.style]}),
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


SHAPE_STEP = 1e-3        # m : deux poses plus proches que ça donnent la même image


def _shape_print(objs, framing: _Framing, k: float) -> str:
    """Empreinte de ce que montre une image : sommets des objets dans la pose courante, échelle, caméra. Une image
    gardée dont l'empreinte diffère (clip, calage ou tenue retouchés) est refaite. Les textures n'y sont pas."""
    points = np.rint((_world_vertices(objs) - framing.anchor_world) / SHAPE_STEP).astype(np.int32)
    view = f"{framing.scale:.4f} {framing.radius:.4f} {framing.elevation} {k}"
    return hashlib.sha256(points.tobytes() + view.encode()).hexdigest()


def _save_layer(stem: Path, color: np.ndarray, levels: np.ndarray, framing: _Framing, shape: str) -> None:
    """Écrit couleur puis profondeur ; chaque fichier n'a son nom qu'une fois complet (`--reprise`)."""
    note = PngInfo()
    note.add_text("empreinte", shape)
    note.add_text("ancre", "{} {}".format(*framing.anchor_px))
    for suffix, pixels in ((".png", color), (".depth.png", levels.astype(np.uint8))):
        part = stem.with_suffix(suffix + ".partiel")
        Image.fromarray(pixels).save(part, format="PNG", pnginfo=note)
        part.replace(stem.with_suffix(suffix))


def _saved_layer(stem: Path, framing: _Framing, shape: str) -> tuple | None:
    """(couleur, niveaux) déjà écrits (`--reprise`), ramenés à la cellule courante (l'ancre tombe toujours sur un
    pixel entier) ; None s'il en manque ou si l'empreinte a changé."""
    if not stem.with_suffix(".depth.png").is_file() or not stem.with_suffix(".png").is_file():
        return None
    with Image.open(stem.with_suffix(".png")) as im:
        if im.text.get("empreinte") != shape:
            return None
        color, anchor = np.array(im), [int(v) for v in im.text["ancre"].split()]
    with Image.open(stem.with_suffix(".depth.png")) as im:
        levels = np.array(im).astype(int)
    if color.shape[:2] != (framing.size[1], framing.size[0]) or anchor != list(framing.anchor_px):
        color, levels = _moved(color, framing, anchor), _moved(levels, framing, anchor)
        _save_layer(stem, color, levels, framing, shape)
    return color, levels


def _moved(image: np.ndarray, framing: _Framing, anchor) -> np.ndarray:
    """`image`, dont l'ancre est en `anchor`, dans la cellule de `framing`."""
    (w, h), dx, dy = framing.size, framing.anchor_px[0] - anchor[0], framing.anchor_px[1] - anchor[1]
    out = np.zeros((h, w, *image.shape[2:]), image.dtype)
    y, x = (slice(max(0, d), min(n, m + d)) for d, n, m in ((dy, h, image.shape[0]), (dx, w, image.shape[1])))
    out[y, x] = image[y.start - dy:y.stop - dy, x.start - dx:x.stop - dx]
    return out


# Pixel émissif pour la page (essai/main.js) : couleur de flamme, r > 0,9 et g > 0,55. Un œil est vu
# si un tel pixel est à sa profondeur (le halo est à moins de 3 cm devant le cœur).
GLOW_DEPTH_TOLERANCE = 6
def _is_flame(rgb) -> bool:
    return rgb[0] > 0.9 * 255 and rgb[1] > 0.55 * 255


def _visible_glow(spec: RenderSpec, stage: _Stage, color: np.ndarray, levels: np.ndarray, k: int) -> list:
    """Points émissifs visibles de l'image : centre projeté de chaque œil (pixel [x, y] de la cellule)
    si, à 1 pixel au plus, un pixel de flamme a la profondeur de l'œil (à GLOW_DEPTH_TOLERANCE
    niveaux près) ; sinon l'œil est caché (de dos, sous un bras)."""
    f = stage.framing
    points = glow_points(stage.armature, spec.eyes)
    xy = _screen(points, f.anchor_world, spec.camera_k(k), spec.directions, f.scale, f.elevation)
    cam = np.array(stage.cam.matrix_world)
    forward, origin = -cam[:3, 2], cam[:3, 3]
    lo, hi = DEPTH_BODY_RANGE
    seen = []
    for (x, y), p in zip(xy, points):
        t = (stage.far_input.default_value - (p - origin) @ forward) / (2 * f.radius)
        level = lo + t * (hi - lo)
        px, py = int(math.floor(f.anchor_px[0] + x)), int(math.floor(f.anchor_px[1] - y))
        win = (slice(max(py - 1, 0), py + 2), slice(max(px - 1, 0), px + 2))
        c, d = color[win].reshape(-1, 4), levels[win].reshape(-1)
        if any(ci[3] > 0 and _is_flame(ci) and abs(di - level) <= GLOW_DEPTH_TOLERANCE for ci, di in zip(c, d)):
            seen.append([px, py])
    return seen


def _rest_height(armature, body_objs) -> float:
    previous = armature.data.pose_position
    armature.data.pose_position = "REST"
    bpy.context.view_layer.update()
    try:
        return _body_height(body_objs)
    finally:
        armature.data.pose_position = previous
        bpy.context.view_layer.update()


def _composite(base: tuple, layer: tuple) -> tuple:
    """Pose `layer` sur `base` par test de profondeur « >= » (comme la page : le dernier l'emporte)."""
    color, depth = base
    c, d = layer
    win = (c[..., 3] > 0) & (d >= depth)
    return np.where(win[..., None], c, color), np.where(win, d, depth)


def _outfits(layers) -> list:
    """Tenues de l'aperçu : la tenue i porte la i-ème pièce de chaque emplacement (casque_1 et
    plastron_1, puis casque_2 et plastron_2…), pour ne jamais superposer deux casques."""
    by_slot = {}
    for layer in layers:
        if layer != BODY_LAYER:
            by_slot.setdefault(_slot_for(Path(layer)), []).append(layer)
    rows = max((len(v) for v in by_slot.values()), default=0)
    return [[BODY_LAYER] + [v[i] for v in by_slot.values() if i < len(v)] for i in range(max(rows, 1))]


def render_preview(spec: RenderSpec, out_png: Path) -> dict:
    """Aperçu rapide : une ligne par tenue (voir `_outfits`), une image par direction, calques de la
    tenue composés, agrandi ×PREVIEW_ZOOM dans `out_png`. Pose : première image de l'animation
    `idle` si elle est demandée (plus parlante que la T-pose), sinon pose de repos. Résout aussi les
    animations demandées (sans les rendre), signale le déplacement intégré et estime la durée du
    rendu complet.

    Renvoie {"seconds_per_render": moyenne d'un calque × une direction (couleur + profondeur),
    "renders_full": nombre de tels rendus pour le rendu complet, "estimate_s": estimation (s)}.
    """
    armature, body_objs, layers, all_objs = _load(spec)
    frames_by_anim = _resolve_anims(spec, armature) if spec.anims else {}
    for name, (action, frames) in frames_by_anim.items():
        print(f"animation {name} → action « {action.name} », {len(frames)} image(s)"
              f"{' en boucle' if name in LOOP_ANIMS else ''}")
    for warning in root_motion_warnings(armature, frames_by_anim, _rest_height(armature, body_objs)):
        print(warning)
    if "idle" in frames_by_anim:
        action, frames = frames_by_anim["idle"]
        _use_action(armature, action, "idle")
        _pose(armature, frames[0], "idle", all_objs)
        print("pose de l'aperçu : première image de idle")
    else:
        armature.data.pose_position = "REST"
        bpy.context.view_layer.update()
        print("pose de l'aperçu : repos")
    stage = _stage(spec, armature, body_objs, layers, all_objs, {})
    w, h = stage.framing.size
    outfits = _outfits(layers)
    for i, outfit in enumerate(outfits, 1):
        print(f"tenue {i} : {', '.join(outfit)}")
    strip = np.zeros((h * len(outfits), w * spec.directions, 4), dtype=np.uint8)
    times = []
    with tempfile.TemporaryDirectory(prefix="apercu_") as tmp:
        tmp = Path(tmp)
        for k in range(spec.directions):
            stage.far_input.default_value = _place_camera(stage.cam, stage.sun, stage.framing, k, spec.directions)
            rendered = {}
            for layer in layers:
                t0 = time.perf_counter()
                rendered[layer] = _render_layer(stage, layer, tmp)
                times.append(time.perf_counter() - t0)
                print(f"direction {k}, calque {layer} : {times[-1]:.2f} s")
            for row, outfit in enumerate(outfits):
                composed = rendered[outfit[0]]
                for layer in outfit[1:]:
                    composed = _composite(composed, rendered[layer])
                strip[row * h:(row + 1) * h, k * w:(k + 1) * w] = composed[0]
    out_png = Path(out_png)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(strip).resize((strip.shape[1] * PREVIEW_ZOOM, strip.shape[0] * PREVIEW_ZOOM),
                                  Image.NEAREST).save(out_png)
    # La première image de chaque calque compile la scène ; la moyenne des suivantes est plus juste.
    steady = times[len(layers):] or times
    per_render = sum(steady) / len(steady)
    renders = len(layers) * spec.directions * sum(len(f) for _, f in frames_by_anim.values())
    return {"seconds_per_render": per_render, "renders_full": renders, "estimate_s": per_render * renders}
