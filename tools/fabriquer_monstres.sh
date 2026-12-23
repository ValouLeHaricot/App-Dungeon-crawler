#!/bin/sh
# Planches des 4 monstres de La Crypte (combat, tâche 5) : assets/monstres/<id>/.
# Sources : ../incoming/crypte/<id>.glb et ses JPG <id>_base|_mr|_normal.jpg à côté (appliqués d'office).
# Taille : hauteur au repos = 112 px × facteur de taille de La Crypte (goule 1, squelette 1, geôlier 1,18,
# roi 1,3). Animations « sur place » comme dans La Crypte (déplacement retiré sauf death et knock).
# Deux atlas par monstre, pour que le combat ne charge que le sien (budget mémoire, 120 Mo) :
#   <id>/corps.png|json             toutes les animations, direction de combat k = 1 seule, caméra à 18° comme
#                                   les décors peints et tournée à k = 0,75, face au chevalier (`vue`) ;
#   <id>/exploration/corps.png|json idle et walk dans les 8 directions (salle d'exploration),
#                                   couleur seule (sans profondeur : un seul calque, moitié moins de mémoire).
# Accessoires de La Crypte cuits dans le corps (C10) : armes en main droite, yeux luisants de la goule.
# Puis assets/monstres/index.json = { id: { anims, scale, arme? } }.
# Usage (depuis tools/) : sh fabriquer_monstres.sh [combat] [ids…]   (par défaut les 4 ; « combat » : planche de
#                          combat seule, celles d'exploration ne sont pas touchées)
#                        REPRISE=/tmp/x sh fabriquer_monstres.sh combat …   (reprend un rendu interrompu)
set -e
cd "$(dirname "$0")"
C=../incoming/crypte
DEST=../assets/monstres
# Combat à 10 images/s (12 en exploration, comme le héros) : budget de 120 Mo pour le héros équipé
# et goule + squelette + geôlier, armes comprises (à 12 i/s : 119 Mo).
COMBAT_FPS=10
SEUL_COMBAT=
if [ "$1" = combat ]; then
    SEUL_COMBAT=1
    shift
fi

anims_of() {
    case $1 in
        ghoul)    echo idle,walk,run,attack,leap,reap,scream,hit,death,knock ;;
        skeleton) echo idle,walk,run,attack,thrust,spin,hit,death ;;
        jailer)   echo idle,walk,run,attack,charge,slam,scream,hit,death ;;
        king)     echo idle,walk,run,attack,combo,sweep,cast,scream,hit,death ;;
        *) echo "Monstre inconnu : $1" >&2; exit 1 ;;
    esac
}
scale_of() {
    case $1 in ghoul|skeleton) echo 1 ;; jailer) echo 1.18 ;; king) echo 1.3 ;; esac
}
# Ruling C11 : gain de la couleur de base, réglé pour que l'idle ait la luminance moyenne du chevalier
# (±20 %, test_monsters_read_as_bright_as_the_knight).
gain_of() {
    case $1 in ghoul) echo 1.8 ;; skeleton) echo 3.6 ;; jailer) echo 2.5 ;; king) echo 2.6 ;; esac
}
# Ruling C10 : accessoires faits en code dans La Crypte (src/main.js ENEMY_WEAPON, attachEyes).
props_of() {
    case $1 in
        ghoul)    echo "--eyes=-0.041,1.885,0.1;0.047,1.886,0.1" ;;
        skeleton) echo "--weapon=boneSword" ;;
        jailer)   echo "--weapon=flail" ;;
        king)     echo "--weapon=greatsword:4" ;;
    esac
}

fabrique() {  # fabrique <id> <facteur> <animations> <dossier> [options…]
    id=$1 scale=$2 anims=$3 out=$4
    shift 4
    python3 -m factory --body "$C/$id.glb" --anims "$anims" --hero-px 112 --scale "$scale" \
        --base-gain "$(gain_of "$id")" "$(props_of "$id")" \
        --in-place --keep-root-motion death,knock --out "$out" "$@"
}

for id in ${*:-ghoul skeleton jailer king}; do
    anims=$(anims_of "$id")
    scale=$(scale_of "$id")
    tmp="$DEST/$id.nouveau"   # le dossier du monstre n'est remplacé qu'en cas de succès
    rm -rf "$tmp"
    if fabrique "$id" "$scale" "$anims" "$tmp" --dirs 1 --fps "$COMBAT_FPS" --elevation 18 --vue 0.75 \
            ${REPRISE:+--reprise "$REPRISE/$id"} &&
        if [ "$SEUL_COMBAT" ]; then
            cp -r "$DEST/$id/exploration" "$tmp/exploration"
        else
            fabrique "$id" "$scale" idle,walk "$tmp/exploration" &&
                python3 -m factory.pack --sans-profondeur "$tmp/exploration"
        fi; then
        rm -rf "$DEST/$id"
        mv "$tmp" "$DEST/$id"
    else
        rm -rf "$tmp"
        echo "Échec : $DEST/$id laissé tel quel." >&2
        exit 1
    fi
done

python3 - "$DEST" ghoul skeleton jailer king <<'PY'
import json, sys
from pathlib import Path
dest, ids = Path(sys.argv[1]), sys.argv[2:]
scales = {"ghoul": 1, "skeleton": 1, "jailer": 1.18, "king": 1.3}
weapons = {"skeleton": "boneSword", "jailer": "flail", "king": "greatsword"}
index = {i: {"anims": list(json.loads((dest / i / "corps.json").read_text())["anims"]), "scale": scales[i],
             **({"arme": weapons[i]} if i in weapons else {})}
         for i in ids if (dest / i / "corps.json").is_file()}
(dest / "index.json").write_text(json.dumps(index, ensure_ascii=False) + "\n")
print(f"{dest / 'index.json'} : {', '.join(index)}")
PY
