"""Animations « sur place » : retrait du déplacement intégré (root motion) de l'os racine.

Repris du chargement des personnages de La Crypte (`src/world/character.js`) : le déplacement au sol
est géré par le jeu, donc la translation horizontale des hanches est retirée de chaque animation
(la hauteur est gardée) ; pour les chutes (`death`, `knock` dans La Crypte) elle est gardée, mais
ramenée pour partir de la position de repos (première image au repos).

La translation est réécrite dans les courbes `location` de l'os racine : clés aux instants de l'union
des clés des trois axes, interpolation linéaire (celle de l'import glTF).
"""
from __future__ import annotations

import numpy as np

from factory.rig import RigError


def _root(armature):
    """Os racine animé : celui dont le nom contient hips/pelvis, sinon le premier sans parent (même
    règle que `factory.render._hip_bone`)."""
    bones = armature.pose.bones
    return next((b for b in bones if any(k in b.name.lower() for k in ("hips", "pelvis"))), None) or \
        next(b for b in bones if b.parent is None)


def _location_curves(action, bone_name: str) -> list:
    """Courbes `location` (x, y, z) de l'os dans toutes les couches/créneaux de l'action."""
    path = f'pose.bones["{bone_name}"].location'
    curves = []
    for layer in getattr(action, "layers", []):
        for strip in layer.strips:
            for bag in strip.channelbags:
                curves += [fc for fc in bag.fcurves if fc.data_path == path]
    if not curves and hasattr(action, "fcurves"):
        curves = [fc for fc in action.fcurves if fc.data_path == path]
    return sorted(curves, key=lambda fc: fc.array_index)


def _rewrite(curve, times, values) -> None:
    points = curve.keyframe_points
    points.clear()
    points.add(len(times))
    points.foreach_set("co", np.column_stack([times, values]).ravel())
    for p in points:
        p.interpolation = "LINEAR"
    curve.update()


def strip_root_motion(armature, actions, keep=()) -> dict:
    """Retire la translation horizontale (monde) de l'os racine dans `actions` ; pour les actions dont
    le nom (préfixe `Armature|` ignoré) est dans `keep`, la translation est gardée mais décalée pour
    que la première image soit à l'aplomb du repos. Renvoie {nom d'action: plus grand écart horizontal
    retiré, en m}."""
    root = _root(armature)
    to_world = np.array(armature.matrix_world.to_3x3() @ armature.data.bones[root.name].matrix_local.to_3x3())
    to_local = np.linalg.inv(to_world)
    keep = {k.lower() for k in keep}
    removed = {}  # action sans courbe de position de la racine : ignorée ; 1 ou 2 courbes : RigError
    for action in actions:
        curves = _location_curves(action, root.name)
        if not curves:
            continue                      # racine non déplacée : rien à retirer
        if len(curves) != 3:
            raise RigError(f"action « {action.name} » : {len(curves)} courbe(s) de position sur l'os racine "
                           f"« {root.name} » au lieu de 3, déplacement intégré impossible à retirer")
        times = np.unique(np.concatenate([[p.co[0] for p in c.keyframe_points] for c in curves]))
        local = np.array([[c.evaluate(t) for c in curves] for t in times])
        world = local @ to_world.T
        target = world.copy()
        if action.name.lower() in keep or action.name.rsplit("|", 1)[-1].lower() in keep:
            target[:, :2] -= world[0, :2]
        else:
            target[:, :2] = 0.0
        removed[action.name] = float(np.linalg.norm(world[:, :2] - target[:, :2], axis=1).max())
        new_local = target @ to_local.T
        for i, curve in enumerate(curves):
            _rewrite(curve, times, new_local[:, i])
    return removed

