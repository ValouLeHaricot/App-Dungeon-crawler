#!/bin/sh
# Planches du héros réel (Meshy) pour la page d'essai, pixels fins (ruling R26) : assets/hero/,
# héros ~112 px de jeu. Corps torse nu, animations prises dans heros_corps (même squelette, R31) ;
# association des animations : ruling R16. Corrections de calage par pièce (--fit pièce=échelle[,dx,dy,dz]) :
# epee_longue=1.25, pour se lire plus longue que l'épée rouillée (ruling N5) ; aucune autre nécessaire
# (règles générales de factory/rig.py).
#
# Cible « combat » (combat, tâche 2) : assets/hero-combat/, animations de combat du héros de La Crypte
# (../incoming/crypte/hero.glb, os sans préfixe mixamorig: et repos en A : reciblées par
# factory/rig.py import_actions) sur le même corps et les mêmes pièces, direction de combat k = 5
# seule, 10 images/s comme les monstres (budget mémoire de 120 Mo), sur place comme dans La Crypte
# (déplacement gardé pour death), bouclier en tenue de combat (rulings C15, C16 : tout sur l'avant-bras,
# garde tournée vers l'extérieur pour se voir de dos). L'exploration (assets/hero/) n'est pas chargée en combat.
#
# Pièces du niveau (../incoming/meshy-plus/) : épée longue, haches (tenues au manche, fer vers l'avant :
# HAFTED_PREFIXES de factory/rig.py), plastron templier, et le capuchon `hood_helmet.glb`, rendu sous le
# nom casque_capuche (le nom du calque est celui du fichier et son préfixe donne l'emplacement).
# Usage (depuis tools/) : sh fabriquer_heros.sh [animations]
#                        sh fabriquer_heros.sh combat [animations]
#                        SEULS=epee_longue sh fabriquer_heros.sh [combat]   (refait ces calques seuls, dans
#                          le cadrage commun ; refusé si celui-ci change : rendu complet alors nécessaire)
#                        sh fabriquer_heros.sh monstres [ghoul skeleton jailer king]
set -e
cd "$(dirname "$0")"
if [ "$1" = monstres ]; then
    shift
    exec sh ./fabriquer_monstres.sh "$@"
fi
M=../incoming/meshy
P=../incoming/meshy-plus
ln -sf hood_helmet.glb $P/casque_capuche.glb
if [ "$1" = combat ]; then
    ANIMS=${2:-idle,attack,slashr,upper,thrust,finish,dodge,parry,block,hit,death,run}
    DEST=../assets/hero-combat
    SOURCE=../incoming/crypte/hero.glb
    set -- --dirs 5 --fps 10 --in-place --keep-root-motion death --shield-hold combat
else
    ANIMS=${1:-idle=Idle_11,walk=Walking,attack=Right_Hand_Sword_Slash,hit=Hit_Reaction}
    DEST=../assets/hero
    SOURCE=$M/heros_corps.glb
    set --
fi
tmp="$DEST.nouveau"   # le dossier n'est remplacé qu'en cas de succès
rm -rf "$tmp"
[ -z "$SEULS" ] || cp -r "$DEST" "$tmp"
if python3 -m factory --body $M/heros_torse_nu.glb --anims-from "$SOURCE" \
    --items $M/casque_1.glb $M/casque_2.glb $M/plastron_1.glb $M/plastron_2.glb $M/epee_1.glb $M/bouclier_1.glb \
            $P/casque_capuche.glb $P/plastron_templier.glb $P/epee_longue.glb $P/hache_bucheron.glb \
            $P/hache_double.glb \
    --anims "$ANIMS" --hero-px 112 --fit epee_longue=1.25 --only "$SEULS" --out "$tmp" "$@"; then
    rm -rf "$DEST.ancien"
    [ -d "$DEST" ] && mv "$DEST" "$DEST.ancien"
    mv "$tmp" "$DEST"
    rm -rf "$DEST.ancien"
else
    rm -rf "$tmp"
    echo "Échec : $DEST laissé tel quel." >&2
    exit 1
fi
