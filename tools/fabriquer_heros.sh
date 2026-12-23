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
# Prise de vue du combat (toutes les cibles « combat ») : caméra à 18° comme les décors peints, tournée à
# k = 4,8 pour que le chevalier regarde ses ennemis ; la direction garde l'étiquette 5 (`vue` dans corps.json).
#
# Styles d'armes à deux mains (factory/coups.py, factory/deux_mains.py) : epee2 (épée longue) et hache2
# (double hache), chacun avec le corps, les casques, les plastrons et son arme seulement.
#   combat-epee2, combat-hache2             assets/hero-combat-<style>/ : garde, coups, défense, 10 images/s ;
#   exploration-epee2, exploration-hache2   assets/hero-<style>/ : attente et marche, 8 directions.
#
# Usage (depuis tools/) : sh fabriquer_heros.sh [animations]
#                        sh fabriquer_heros.sh combat [animations]
#                        sh fabriquer_heros.sh combat-epee2|combat-hache2|exploration-epee2|exploration-hache2
#                        SEULS=epee_longue sh fabriquer_heros.sh [combat]   (refait ces calques seuls ; les
#                          autres sont recadrés sans rendu si la cellule commune change)
#                        REPRISE=/tmp/x sh fabriquer_heros.sh …   (garde les images rendues dans ce dossier, un
#                          par cible : la même commande relancée après une coupure ne refait que le reste)
#                        sh fabriquer_heros.sh monstres [combat] [ghoul skeleton jailer king]
set -e
cd "$(dirname "$0")"
if [ "$1" = monstres ]; then
    shift
    exec sh ./fabriquer_monstres.sh "$@"
fi
M=../incoming/meshy
P=../incoming/meshy-plus
C=../incoming/crypte
ln -sf hood_helmet.glb $P/casque_capuche.glb
ARMURES="$M/casque_1.glb $M/casque_2.glb $P/casque_capuche.glb $M/plastron_1.glb $M/plastron_2.glb $P/plastron_templier.glb"
PIECES="$M/casque_1.glb $M/casque_2.glb $M/plastron_1.glb $M/plastron_2.glb $M/epee_1.glb $M/bouclier_1.glb \
    $P/casque_capuche.glb $P/plastron_templier.glb $P/epee_longue.glb $P/hache_bucheron.glb $P/hache_double.glb"
VUE="--dirs 5 --fps 10 --elevation 18 --vue 4.8"
COMMUNS=idle,run,dodge,parry,block,hit,death
COUPS=tap,left,right,up,down
case $1 in
    combat)
        ANIMS=${2:-idle,attack,slashr,upper,thrust,finish,dodge,parry,block,hit,death,run}
        DEST=../assets/hero-combat
        set -- $VUE --style bouclier --anims-from $C/hero.glb --in-place --keep-root-motion death --shield-hold combat \
            --fit epee_longue=1.25 ;;
    combat-epee2 | exploration-epee2)
        PIECES="$ARMURES $P/epee_longue.glb"
        STYLE="--style epee2 --fit epee_longue=1.25 --source hero=$C/hero.glb --source meshy=$M/heros_corps.glb" ;;
    combat-hache2 | exploration-hache2)
        PIECES="$ARMURES $P/hache_double.glb"
        STYLE="--style hache2 --source hero=$C/hero.glb --source king=$C/king.glb --source jailer=$C/jailer.glb \
            --source meshy=$M/heros_corps.glb" ;;
    *)
        ANIMS=${1:-idle=Idle_11,walk=Walking,attack=Right_Hand_Sword_Slash,hit=Hit_Reaction}
        DEST=../assets/hero
        set -- --anims-from $M/heros_corps.glb --fit epee_longue=1.25 ;;
esac
case $1 in
    combat-*)
        DEST=../assets/hero-$1
        ANIMS=$COMMUNS,$COUPS
        [ "$1" = combat-epee2 ] || ANIMS=$ANIMS,lourd,final
        set -- $VUE $STYLE ;;
    exploration-*)
        DEST=../assets/hero-${1#exploration-}
        ANIMS=idle,walk
        set -- --exploration $STYLE ;;
esac
tmp="$DEST.nouveau"   # le dossier n'est remplacé qu'en cas de succès
rm -rf "$tmp"
[ -z "$SEULS" ] || cp -r "$DEST" "$tmp"
if python3 -m factory --body $M/heros_torse_nu.glb --items $PIECES --anims "$ANIMS" --hero-px 112 \
    --only "$SEULS" ${REPRISE:+--reprise "$REPRISE"} --out "$tmp" "$@"; then
    rm -rf "$DEST.ancien"
    [ -d "$DEST" ] && mv "$DEST" "$DEST.ancien"
    mv "$tmp" "$DEST"
    rm -rf "$DEST.ancien"
else
    rm -rf "$tmp"
    echo "Échec : $DEST laissé tel quel." >&2
    exit 1
fi
