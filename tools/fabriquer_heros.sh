#!/bin/sh
# Planches du héros réel (Meshy) pour la page d'essai, pixels fins (ruling R26) : assets/hero/,
# héros ~112 px de jeu. Corps torse nu, animations prises dans heros_corps (même squelette, R31) ;
# association des animations : ruling R16. Corrections de calage par pièce : aucune nécessaire (règles
# générales de factory/rig.py) ; en ajouter ici sous la forme --fit pièce=échelle[,dx,dy,dz] si besoin.
# Usage (depuis tools/) : sh fabriquer_heros.sh [animations]
#                        sh fabriquer_heros.sh monstres [ghoul skeleton jailer king]
set -e
cd "$(dirname "$0")"
if [ "$1" = monstres ]; then
    shift
    exec sh ./fabriquer_monstres.sh "$@"
fi
M=../incoming/meshy
ANIMS=${1:-idle=Idle_11,walk=Walking,attack=Right_Hand_Sword_Slash,hit=Hit_Reaction}
DEST=../assets/hero
tmp="$DEST.nouveau"   # le dossier n'est remplacé qu'en cas de succès
rm -rf "$tmp"
if python3 -m factory --body $M/heros_torse_nu.glb --anims-from $M/heros_corps.glb \
    --items $M/casque_1.glb $M/casque_2.glb $M/plastron_1.glb $M/plastron_2.glb $M/epee_1.glb $M/bouclier_1.glb \
    --anims "$ANIMS" --hero-px 112 --out "$tmp"; then
    rm -rf "$DEST.ancien"
    [ -d "$DEST" ] && mv "$DEST" "$DEST.ancien"
    mv "$tmp" "$DEST"
    rm -rf "$DEST.ancien"
else
    rm -rf "$tmp"
    echo "Échec : $DEST laissé tel quel." >&2
    exit 1
fi
