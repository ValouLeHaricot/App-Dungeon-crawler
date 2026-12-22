"""Textures externes posées à côté du GLB (modèles de La Crypte).

Les GLB des monstres de La Crypte n'embarquent aucune texture : le jeu d'origine charge à part
`<nom>_base.jpg` (couleur, sRGB), `<nom>_mr.jpg` (vert = rugosité, bleu = métal, convention glTF) et
`<nom>_normal.jpg` (normales en espace tangent), sans retournement vertical (`flipY = false` dans
three.js : c'est la convention des UV glTF, que l'import Blender convertit déjà). On les branche ici
sur le matériau des maillages, comme le ferait une texture embarquée.
"""
from __future__ import annotations

from pathlib import Path

import bpy

SUFFIXES = ("base", "mr", "normal")
# Ruling C11 : sous la lumière figée de la fabrique (soleil + ambiance, sans carte d'environnement),
# un métal pur ne reflète que l'ambiance sombre ; La Crypte compensait par envMapIntensity 1,5. Le
# métal du _mr est donc réduit (× METALLIC_SCALE) et la couleur de base éclaircie (× gain) pour
# que les monstres soient aussi lisibles que le chevalier (luminance moyenne à ±20 %).
# Le gain dépend des textures de chaque modèle (`--base-gain`, réglé par monstre dans
# fabriquer_monstres.sh) ; le métal est presque retiré pour tous.
METALLIC_SCALE = 0.1


def external_textures(glb: Path) -> dict:
    """{suffixe: chemin} des fichiers `<nom>_<suffixe>.jpg` présents à côté de `glb`."""
    glb = Path(glb)
    found = {}
    for suffix in SUFFIXES:
        path = glb.with_name(f"{glb.stem}_{suffix}.jpg")
        if path.is_file():
            found[suffix] = path
    return found


def _image_node(nodes, path: Path, colorspace: str):
    node = nodes.new("ShaderNodeTexImage")
    node.image = bpy.data.images.load(str(path), check_existing=True)
    node.image.colorspace_settings.name = colorspace
    return node


def _wire(mat, files: dict, gain: float) -> None:
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    if "base" in files:
        base = _image_node(nodes, files["base"], "sRGB")
        mix = nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        mix.inputs["B"].default_value = (gain, gain, gain, 1.0)
        links.new(base.outputs["Color"], mix.inputs["A"])
        links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    if "mr" in files:
        mr = _image_node(nodes, files["mr"], "Non-Color")
        split = nodes.new("ShaderNodeSeparateColor")
        links.new(mr.outputs["Color"], split.inputs["Color"])
        links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
        metal = nodes.new("ShaderNodeMath")
        metal.operation = "MULTIPLY"
        metal.inputs[1].default_value = METALLIC_SCALE
        links.new(split.outputs["Blue"], metal.inputs[0])
        links.new(metal.outputs[0], bsdf.inputs["Metallic"])
    if "normal" in files:
        normal = _image_node(nodes, files["normal"], "Non-Color")
        nmap = nodes.new("ShaderNodeNormalMap")
        links.new(normal.outputs["Color"], nmap.inputs["Color"])
        links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])


def apply_external_textures(objs, glb: Path, gain: float = 1.0) -> list:
    """Branche les JPG externes de `glb` sur les matériaux (Principled) des maillages `objs` dont la
    couleur de base n'est pas déjà texturée (un maillage sans matériau en reçoit un) ; `gain` multiplie
    la couleur de base (ruling C11). Renvoie les suffixes appliqués (vide si aucun fichier ou
    si les matériaux sont déjà texturés)."""
    files = external_textures(glb)
    if not files:
        return []
    for obj in objs:
        if not any(m is not None for m in obj.data.materials):      # maillage sans matériau
            mat = bpy.data.materials.new(f"{Path(glb).stem} (textures externes)")
            obj.data.materials.clear()
            obj.data.materials.append(mat)
    materials ={m for o in objs for m in o.data.materials if m is not None and m.node_tree is not None}
    todo = []
    for mat in materials:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is not None and not bsdf.inputs["Base Color"].is_linked:
            todo.append(mat)
    for mat in todo:
        _wire(mat, files, gain)
    if not todo:
        return []
    applied = [s for s in SUFFIXES if s in files]
    print(f"{Path(glb).name} : textures externes appliquées ({', '.join(f'{Path(glb).stem}_{s}.jpg' for s in applied)})")
    return applied
