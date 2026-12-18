#!/bin/sh
# Planches du héros réel (Meshy) pour les deux densités de la page d'essai (ruling R19) :
#   assets/hero/      « gros pixels » : héros ~56 px de jeu ;
#   assets/hero-fin/  « pixels fins » : héros ~112 px de jeu.
# Animations : ruling R16. Corrections de calage par pièce : aucune nécessaire (règles générales de
# factory/rig.py) ; en ajouter ici sous la forme --fit pièce=échelle[,dx,dy,dz] si besoin.
# Usage (depuis tools/) : sh fabriquer_heros.sh [gros|fin|tout] [animations]
set -e
cd "$(dirname "$0")"
M=../incoming/meshy
QUOI=${1:-tout}
ANIMS=${2:-idle=Idle_11,walk=Walking,attack=Right_Hand_Sword_Slash,hit=Hit_Reaction}
fabrique() {   # $1 dossier, $2 hauteur du héros ; le dossier n'est remplacé qu'en cas de succès
    tmp="$1.nouveau"
    rm -rf "$tmp"
    if python3 -m factory --body $M/heros_torse_nu.glb --anims-from $M/heros_corps.glb \
        --items $M/casque_1.glb $M/casque_2.glb $M/plastron_1.glb $M/plastron_2.glb $M/epee_1.glb $M/bouclier_1.glb \
        --anims "$ANIMS" --hero-px "$2" --out "$tmp"; then
        rm -rf "$1.ancien"
        [ -d "$1" ] && mv "$1" "$1.ancien"
        mv "$tmp" "$1"
        rm -rf "$1.ancien"
    else
        rm -rf "$tmp"
        echo "Échec : $1 laissé tel quel." >&2
        return 1
    fi
}
case $QUOI in
    gros) fabrique ../assets/hero 56 ;;
    fin) fabrique ../assets/hero-fin 112 ;;
    tout) fabrique ../assets/hero 56; fabrique ../assets/hero-fin 112 ;;
esac
