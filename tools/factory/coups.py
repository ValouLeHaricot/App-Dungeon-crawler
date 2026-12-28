"""Coups des trois styles d'armes : images (corps et arme) des styles à deux mains, instants de tous.

`COUPS[style][geste]` = {clip, w, r, h, e} : secondes dans le clip (début, armé, impact, fin), au sens de
`MOVES` de essai/combat/moteur.js ; copié dans `corps.json`. Les gestes sont ceux du joueur (tap, left,
right, up, down), plus `final` (coup final) et `lourd` (tournoiement de la double hache).

Clips à deux mains : 10 images/s, chacun part de la garde et y revient (`_joined`). Soit une animation
d'origine dont les bras sont résolus (`_clip`), soit un mouvement écrit (`_written`) sur une garde : des
`Key` pour le corps et l'arme, des `Step` pour les pieds, qui restent plantés entre deux pas.
Clips communs aux trois styles (idle run dodge parry block hit death) : même axe des temps que ceux du
bouclier, où le moteur part à des instants fixes (parade 0,45 s, esquive 0,3 s, touché 0,1 s, mort
0,25 s) ; seule leur fin, jamais jouée, est coupée.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, fields, replace

import bpy
from mathutils import Matrix, Vector

from factory.deux_mains import Pose, TwoHands
from factory.enplace import strip_root_motion
from factory.rig import use_action

COMBAT_FPS = 10
FIST = "hero:attack"        # action aux poings fermés
LOOPS = {"idle", "walk", "run"}
EXPLORATION_FPS = 12


@dataclass(frozen=True)
class Style:
    """Arme d'un style à deux mains, prise (voir `TwoHands`) et GLB dont viennent les animations."""
    weapon: str
    spacing: float
    grip_at: float | None = None
    size: float = 1.0
    sources: tuple = ("hero", "meshy")


STYLES = {
    "epee2": Style("epee_longue", 0.115),
    "hache2": Style("hache_double", 0.33, grip_at=0.45, size=1.28, sources=("hero", "king", "jailer", "meshy")),
}


def _timing(clip, w, r, h, e) -> dict:
    return {"clip": clip, "w": w, "r": r, "h": h, "e": e}


COUPS = {
    # Instants pris sur les planches : à `h`, l'arme est tendue vers l'ennemi, pieds au sol (ceux de La Crypte visaient sa
    # caméra à elle ; vu d'ici, le coup portait avant la fente, ou en plein saut).
    "bouclier": {
        "tap": _timing("thrust", 1.1, 1.35, 1.62, 1.85),
        "left": _timing("attack", 0.18, 0.4, 0.6, 0.8),
        "right": _timing("slashr", 0.92, 1.12, 1.4, 1.62),
        "up": _timing("upper", 0.72, 0.96, 1.12, 1.28),
        "down": _timing("finish", 0.55, 0.95, 1.22, 1.4),
        "final": _timing("finish", 0.2, 0.9, 1.22, 1.75),
    },
    "epee2": {
        "tap": _timing("tap", 0.0, 0.4, 0.7, 0.9),
        "left": _timing("left", 0.0, 0.4, 0.7, 0.9),
        "right": _timing("right", 0.0, 0.4, 0.7, 0.9),
        "up": _timing("up", 0.0, 0.4, 0.7, 0.9),
        "down": _timing("down", 0.0, 0.5, 0.9, 1.2),
        "final": _timing("down", 0.0, 0.5, 0.9, 1.7),
    },
    "hache2": {
        "tap": _timing("tap", 0.0, 0.3, 0.6, 0.8),
        "left": _timing("left", 0.0, 0.4, 0.7, 0.9),
        "right": _timing("right", 0.0, 0.4, 0.7, 0.9),
        "up": _timing("up", 0.0, 0.4, 0.7, 0.9),
        "down": _timing("down", 0.0, 0.5, 0.9, 1.1),
        "lourd": _timing("lourd", 0.0, 0.3, 0.9, 1.1),
        "final": _timing("final", 0.0, 0.5, 0.72, 1.6),
    },
}


@dataclass(frozen=True)
class Key:
    """Clé d'un mouvement écrit, à l'image `at`. Angles en degrés, longueurs en mètres.

    `yaw` : corps entier (+ vers sa gauche) ; `twist`, `lean` : buste (+ gauche, + penché en avant) ;
    `hips` : déplacement (avant, gauche, haut) dans les axes de la garde ; `grip` : poing droit depuis le
    haut du buste (droite, avant, haut), tourné avec lui ; `aim` : direction de l'arme par rapport au
    buste (azimut, + gauche ; élévation, au-delà de ±90 elle passe derrière par en haut ou en bas)."""
    at: float
    grip: tuple
    aim: tuple
    yaw: float = 0.0
    twist: float = 0.0
    lean: float = 0.0
    hips: tuple = (0.0, 0.0, 0.0)
    roll: float = 0.0


@dataclass(frozen=True)
class Step:
    """Pas d'un pied entre les images `start` et `end`, vers (avant, gauche) de sa place de garde, elle-même
    tournée de `around`° autour des hanches ; `turn` : lacet du pied à l'arrivée (+ `around`)."""
    side: str
    start: float
    end: float
    to: tuple = (0.0, 0.0)
    turn: float = 0.0
    around: float = 0.0
    lift: float = 0.07


def _lerp(a, b, u):
    return tuple(_lerp(x, y, u) for x, y in zip(a, b)) if isinstance(a, tuple) else a + (b - a) * u


def _key_at(keys, frame) -> Key:
    for a, b in zip(keys, keys[1:]):
        if frame <= b.at:
            u = max(0.0, (frame - a.at) / (b.at - a.at))
            return Key(**{f.name: _lerp(getattr(a, f.name), getattr(b, f.name), u) for f in fields(Key)})
    return keys[-1]


def _direction(azimuth, elevation) -> Vector:
    """0 = vers l'ennemi (-Y), azimut + vers la gauche du chevalier."""
    a, e = math.radians(azimuth), math.radians(elevation)
    return Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))


def _about(point, angle, axis) -> Matrix:
    return Matrix.Translation(point) @ Matrix.Rotation(math.radians(angle), 4, axis) @ Matrix.Translation(-point)


def _sample(hands: TwoHands, source: str, at: list, keep_root=False) -> list:
    """Matrices monde des os de l'action `source` aux fractions `at` de sa durée ; déplacement intégré
    retiré (`keep_root` : gardé, pour une chute)."""
    action = bpy.data.actions[source]
    if "sur_place" not in action:
        strip_root_motion(hands.armature, [action], keep=[source] if keep_root else ())
        action["sur_place"] = True
    first, last = use_action(hands.armature, action, source)
    out = []
    for u in at:
        frame = first + (last - first) * min(max(u, 0.0), 1.0)
        bpy.context.scene.frame_set(math.floor(frame), subframe=frame - math.floor(frame))
        bpy.context.view_layer.update()
        out.append(hands.current())
    return out


def _spread(count: int, start: float, stop: float) -> list:
    return [start + (stop - start) * i / (count - 1) for i in range(count)]


def _loop(source: str, fps: float) -> list:
    """Fractions d'une boucle à `fps` images/s, sans répéter la première image."""
    count = max(1, round(_duration(source) * fps))
    return [i / count for i in range(count)]


def _real_time(source: str, seconds: float) -> list:
    """Fractions pour jouer `source` à sa vitesse, de 0 à `seconds`, à COMBAT_FPS."""
    return [i / COMBAT_FPS / _duration(source) for i in range(round(seconds * COMBAT_FPS) + 1)]


def _duration(source: str) -> float:
    scene, (first, last) = bpy.context.scene, bpy.data.actions[source].frame_range
    return (last - first) * scene.render.fps_base / scene.render.fps


def _lean(hands, bones, lean, twist=0.0) -> dict:
    root = hands.name("Spine")
    at = bones[root].translation.copy()
    return hands.turned(bones, root, _about(at, twist, "Z") @ _about(at, lean, "X"))


def _clip(hands, bodies, aims=None, leans=None, veer=None) -> list:
    """Poses résolues d'une animation d'origine. `aims` : [(image, (azimut, élévation))], direction
    imposée à l'arme (monde) ; `leans` : [(image, degrés)], buste penché en avant (ou redressé) ; `veer` : [(image,
    degrés)], arme tournée depuis sa direction d'origine (+ vers la gauche du chevalier)."""
    out = []
    for i, bones in enumerate(bodies):
        if leans:
            bones = _lean(hands, bones, _track(leans, i))
        haft = _direction(*_track(aims, i)) if aims else None
        pose = hands.solve(Pose(bones, haft=haft))
        if veer and (angle := _track(veer, i)):
            turn = Matrix.Rotation(math.radians(angle), 3, "Z")
            pose = hands.solve(Pose(bones, haft=turn @ pose.haft, roll=pose.roll))
        out.append(pose)
    return out


def _track(keys, frame):
    for (a, x), (b, y) in zip(keys, keys[1:]):
        if frame <= b:
            return _lerp(x, y, max(0.0, (frame - a) / (b - a)))
    return keys[-1][1]


def _written(hands, body, keys, count, steps=None) -> list:
    """Poses résolues d'un mouvement écrit : `body` = une image, ou une par image du mouvement. `steps` :
    pas des pieds (liste, vide = pieds plantés) ; None = jambes du corps telles quelles."""
    bodies = body if isinstance(body, list) else [body] * count
    hip = hands.name("Hips")
    guard = bodies[0]
    out = []
    for i in range(count):
        key, bones = _key_at(keys, i), dict(bodies[i])
        bones = _lean(hands, bones, key.lean, key.twist)
        centre = bones[hip].translation.copy()
        forward, left, up = key.hips
        shift = Matrix.Translation((left, -forward, up)) @ _about(centre, key.yaw, "Z")
        bones = hands.forward({n: shift @ m for n, m in bones.items()})
        if steps is not None:
            for side in ("Right", "Left"):
                ankle, turn, pitch = _foot(hands, guard, side, [s for s in steps if s.side == side], i, key.yaw)
                hands.plant(bones, side, ankle, turn, pitch)
        bust = Matrix.Rotation(math.radians(key.yaw + key.twist), 3, "Z")
        right, ahead, height = key.grip
        out.append(hands.solve(Pose(
            bones, grip=bones[hands.chest].translation + bust @ Vector((-right, -ahead, height)),
            haft=bust @ _direction(*key.aim), roll=key.roll)))
    return out


PIVOT = 50.0    # ° : au-delà de cet écart au corps, le pied planté pivote sur place


def _foot(hands, guard, side, steps, frame, yaw) -> tuple:
    """(cheville, lacet, bascule) du pied à l'image `frame`."""
    ankle, base = hands.ankle(guard, side)
    hip = guard[hands.name("Hips")].translation

    def place(step):
        if step is None:
            return ankle, base
        at = ankle + Vector((step.to[1], -step.to[0], 0.0))
        turned = _about(Vector((hip.x, hip.y, 0.0)), step.around, "Z") @ at
        return turned, base + step.turn + step.around

    done = None
    for step in sorted(steps, key=lambda s: s.start):
        if frame <= step.start:
            break
        if frame < step.end:
            u = (frame - step.start) / (step.end - step.start)
            (a, ta), (b, tb) = place(done), place(step)
            at = a.lerp(b, u) + Vector((0, 0, step.lift * math.sin(math.pi * u)))
            return at, ta + (tb - ta) * u, 25 * math.sin(math.pi * u)
        done = step
    at, turn = place(done)
    off = yaw - (turn - base)
    return at, turn + math.copysign(max(abs(off) - PIVOT, 0.0), off), 0.0


def _joined(hands, poses, guard, enter: int, leave: int) -> list:
    """Raccorde un coup à la garde : fondu sur les `enter` premières et `leave` dernières images ; la
    première et la dernière sont la garde même."""
    last, out = len(poses) - 1, []
    for i, pose in enumerate(poses):
        u = min(1.0, i / enter if enter else 1.0, (last - i) / leave if leave else 1.0)
        out.append(hands.solve(hands.blend(guard, pose, u)) if 0 < u < 1 else hands.blend(guard, pose, u))
    return out


def _guard_key(hands, guard: Pose) -> Key:
    """Clé écrite équivalente à la prise d'une pose résolue."""
    d = guard.grip - guard.bones[hands.chest].translation
    a = guard.haft
    return Key(0, grip=(-d.x, -d.y, d.z), roll=guard.roll,
               aim=(math.degrees(math.atan2(a.x, -a.y)), math.degrees(math.asin(a.z))))


def _mirrored(keys, guard: Key) -> list:
    """Coup en miroir (gauche ↔ droite) pour le corps et l'arme ; la prise reste main droite en haut,
    les clés de garde (première et dernière) ne changent pas."""
    def flip(k):
        right, ahead, up = k.grip
        return replace(k, yaw=-k.yaw, twist=-k.twist, grip=(-right, ahead, up), aim=(-k.aim[0], k.aim[1]),
                       hips=(k.hips[0], -k.hips[1], k.hips[2]), roll=-k.roll)
    return [k if k.grip == guard.grip else flip(k) for k in keys]


# --- épée longue --------------------------------------------------------------------------------

SWORD_GUARD = Key(0, grip=(0.02, 0.30, -0.16), aim=(8, 48), twist=-12)


def _sword(hands: TwoHands) -> dict:
    idle = _sample(hands, "hero:idle", _loop("hero:idle", COMBAT_FPS))
    breath = replace(SWORD_GUARD, at=8.5, grip=(0.02, 0.30, -0.145), aim=(8, 51))
    G = lambda at: replace(SWORD_GUARD, at=at)  # noqa: E731
    guards = _written(hands, idle, [G(0), breath, G(17)], 17)
    guard, body = guards[0], idle[0]
    out = {"idle": guards}

    out["left"] = _joined(hands, _written(hands, _sample(hands, "hero:attack", _spread(12, 0.2, 0.85)), [
        Key(0, (0.02, 0.32, -0.12), (8, 50)),
        Key(2, (0.16, 0.20, 0.16), (-120, 62)),
        Key(4, (0.18, 0.20, 0.20), (-140, 48)),
        Key(6, (0.14, 0.40, 0.08), (-65, 20)),
        Key(7, (0.06, 0.46, -0.04), (-22, 0)),
        Key(8, (-0.04, 0.42, -0.12), (12, -30)),
        Key(9, (-0.16, 0.30, -0.14), (75, -20)),
        Key(10, (-0.06, 0.30, 0.04), (30, 78)),
        Key(11, (0.02, 0.32, -0.12), (8, 50)),
    ], 12), guard, 2, 2)

    out["right"] = _joined(hands, _written(hands, body, [
        G(0),
        Key(3, (-0.10, 0.26, 0.02), (95, 35), twist=40, hips=(-0.05, 0.02, -0.02)),
        Key(4, (-0.12, 0.24, 0.04), (118, 28), twist=48, hips=(-0.06, 0.02, -0.03)),
        Key(6, (0.0, 0.40, 0.0), (45, 6), twist=14, lean=6, hips=(0.10, 0.0, -0.05)),
        Key(7, (0.08, 0.40, -0.02), (-12, -4), twist=-18, lean=9, hips=(0.17, 0.0, -0.07)),
        Key(8, (0.14, 0.32, -0.04), (-50, -8), twist=-40, lean=8, hips=(0.18, 0.0, -0.06)),
        Key(9, (0.16, 0.26, -0.05), (-62, -4), twist=-50, lean=6, hips=(0.15, 0.0, -0.05)),
        G(12),
    ], 13, [Step("Right", 4, 7, (0.32, -0.02)), Step("Right", 9, 12)]), guard, 1, 2)

    thrust = _sample(hands, "hero:thrust", [0.36, 0.38, 0.40, 0.42, 0.444, 0.458, 0.472, 0.486, 0.53, 0.62,
                                            0.70, 0.78])
    out["tap"] = _joined(hands, _clip(hands, thrust, aims=[
        (0, (0, 45)), (4, (-34, 14)), (7, (-16, 3)), (9, (-16, 3)), (11, (5, 45))]), guard, 3, 3)

    out["up"] = _joined(hands, _written(hands, body, [
        G(0),
        Key(2, (0.18, 0.26, -0.24), (0, -50), twist=-20, lean=10, hips=(-0.02, -0.02, -0.08)),
        Key(3, (0.24, 0.14, -0.28), (30, -104), twist=-30, lean=14, hips=(-0.04, -0.03, -0.12)),
        Key(4, (0.25, 0.10, -0.26), (30, -118), twist=-36, lean=16, hips=(-0.05, -0.03, -0.14)),
        Key(6, (0.08, 0.34, -0.26), (-12, -50), twist=-10, lean=10, hips=(0.08, 0.0, -0.10)),
        Key(7, (0.04, 0.44, -0.04), (-28, 6), twist=5, lean=2, hips=(0.14, 0.0, -0.02)),
        Key(8, (0.0, 0.38, 0.20), (2, 58), twist=12, lean=-6, hips=(0.15, 0.0, 0.0)),
        Key(9, (-0.02, 0.30, 0.28), (6, 84), twist=14, lean=-8, hips=(0.13, 0.0, 0.0)),
        G(12),
    ], 13, [Step("Right", 4, 7, (0.30, 0.0)), Step("Right", 9, 12)]), guard, 1, 2)

    finish = _sample(hands, "hero:finish", _spread(19, 0.12, 0.52))
    out["down"] = _joined(hands, _clip(hands, finish, aims=[
        (0, (10, 50)), (3.2, (20, 80)), (5.8, (170, 55)), (6.6, (170, 75)), (8, (-20, 25)), (9, (-44, -12)),
        (15.3, (-44, -14)), (18, (0, 20))]), guard, 2, 3)

    out.update(_commons(hands, guard, SWORD_COMMONS))
    return out


@dataclass(frozen=True)
class Commons:
    """Ce qui change d'un style à l'autre dans les clips communs : garde haute (`block`), parade
    (`parry`), direction de l'arme quand il est touché (`hit`), et port de l'arme en course et en esquive (`carry` ;
    None : comme en garde)."""
    block: Key
    parry: Key
    hit: list
    carry: Key | None = None


SWORD_COMMONS = Commons(block=Key(0, (0.10, 0.32, -0.02), (-62, 38)), parry=Key(0, (0.0, 0.38, 0.20), (-78, 8)),
                        hit=[(0, (8, 48)), (4, (40, 70)), (7, (35, 60)), (12, (8, 48))])


def _carried(hands, bodies, guard: Pose) -> list:
    """Arme portée comme en garde, solidaire du torse de chaque image."""
    out = []
    for bones in bodies:
        turn = bones[hands.chest] @ guard.bones[hands.chest].inverted()
        out.append(hands.solve(Pose(bones, grip=turn @ guard.grip, hand=turn.to_3x3() @ guard.hand, roll=guard.roll)))
    return out


def _lowered(hands, bodies, share: float) -> list:
    """Même mouvement, sauts ramenés à `share` de leur hauteur (le pied le plus bas mesure le saut)."""
    def ground(bones):
        return min(hands.ankle(bones, side)[0].z for side in ("Right", "Left"))
    rest = min(ground(b) for b in bodies)
    return [{n: Matrix.Translation((0, 0, -(1 - share) * (ground(b) - rest))) @ m for n, m in b.items()} for b in bodies]


def _commons(hands, guard, style: Commons) -> dict:
    held = guard if style.carry is None else _written(hands, guard.source, [style.carry], 1)[0]
    out = {"run": _carried(hands, _sample(hands, "hero:run", _loop("hero:run", COMBAT_FPS)), held)}
    dodge = _sample(hands, "hero:dodge", _real_time("hero:dodge", 1.4))
    out["dodge"] = _joined(hands, _carried(hands, dodge, held), guard, 1, 3)
    # Parade : le moteur y entre à 0,45 s, déjà au contact ; l'arme recule sous le choc puis revient.
    parry = _sample(hands, "hero:parry", _real_time("hero:parry", 1.3))
    shock = replace(style.parry, at=7, grip=(style.parry.grip[0], style.parry.grip[1] - 0.07, style.parry.grip[2] - 0.03))
    out["parry"] = _joined(hands, _written(hands, parry, [
        replace(style.block, at=0), replace(style.parry, at=4), replace(style.parry, at=5), shock,
        replace(style.parry, at=9), replace(style.block, at=13)], 14), guard, 3, 4)
    # Garde haute tenue : aller-retour sur la première seconde (ensuite, l'animation encaisse un coup).
    there = _real_time("hero:block", 1.0)
    block = _sample(hands, "hero:block", there + there[-2::-1])
    sway = replace(style.block, at=10, grip=(style.block.grip[0], style.block.grip[1], style.block.grip[2] + 0.02))
    out["block"] = _joined(hands, _written(hands, block, [style.block, sway, replace(style.block, at=20)], 21),
                           guard, 3, 0)
    hit = _sample(hands, "hero:hit", _real_time("hero:hit", 1.2))
    out["hit"] = _joined(hands, _clip(hands, hit, aims=style.hit), guard, 2, 4)
    # Mort : la main gauche lâche le manche, l'arme tombe avec la main droite.
    death = _sample(hands, "hero:death", _real_time("hero:death", 3.1), keep_root=True)
    fall = [hands.solve(Pose(bones, left_free=min(1.0, max(0.0, (i - 4) / 5)))) for i, bones in enumerate(death)]
    out["death"] = _joined(hands, fall, guard, 4, 0)
    return out


# La caméra est derrière le chevalier, un peu à sa gauche : une arme tendue vers 25° d'azimut (corps et buste compris)
# s'éloigne d'elle et se cache derrière lui. À l'impact, chaque coup la montre donc vers la droite, au-dessous de −20°.

# --- double hache -------------------------------------------------------------------------------

AXE_COMMONS = Commons(block=Key(0, (0.16, 0.30, 0.0), (-66, 26)), parry=Key(0, (0.17, 0.38, 0.14), (-80, 10)),
                      hit=[(0, (-10, 62)), (4, (-25, 72)), (7, (-20, 66)), (12, (-10, 62))],
                      carry=Key(0, (0.20, 0.22, -0.02), (-70, 72)))


def _axe(hands: TwoHands) -> dict:
    idle = _sample(hands, "king:idle", _loop("king:idle", COMBAT_FPS))
    guards = _clip(hands, idle)
    guard, body = guards[0], idle[0]
    base = _guard_key(hands, guard)
    G = lambda at: replace(base, at=at)  # noqa: E731
    out = {"idle": guards}

    def wide(end, impact_roll):
        return [
            G(0),
            Key(3, (0.16, 0.24, -0.02), (-40, 22), yaw=-12, twist=-40, lean=4, roll=40, hips=(-0.05, -0.03, -0.03)),
            Key(4, (0.18, 0.22, 0.0), (-42, 18), yaw=-18, twist=-50, lean=4, roll=40, hips=(-0.07, -0.03, -0.04)),
            Key(6, (0.08, 0.38, -0.05), (-30, 2), yaw=-4, twist=-14, lean=10, roll=40, hips=(0.08, 0.0, -0.06)),
            Key(7, (0.02, 0.42, -0.06), (-48, -4), yaw=8, twist=8, lean=12, roll=impact_roll, hips=(0.14, 0.0, -0.08)),
            Key(8, (-0.08, 0.38, -0.08), (30, -6), yaw=15, twist=36, lean=12, roll=40, hips=(0.15, 0.02, -0.07)),
            Key(9, (-0.14, 0.28, -0.08), (end, -2), yaw=18, twist=52, lean=8, roll=40, hips=(0.12, 0.02, -0.05)),
            G(12),
        ]
    # Revenue de l'autre côté, l'arme repasse en garde par-dessus l'épaule.
    left = wide(75, 90)
    left[-1:] = [Key(10.2, (-0.04, 0.28, 0.06), (35, 66), yaw=8, twist=16, lean=4, roll=20),
                 Key(11, (0.14, 0.26, 0.02), (-62, 66), yaw=4, roll=60), G(12)]
    out["left"] = _joined(hands, _written(hands, body, left, 13, [
        Step("Right", 4, 7, (0.24, 0.0), 15), Step("Right", 9, 12)]), guard, 1, 2)
    # Vers la droite, l'arme passe par-dessus l'épaule (devant lui, son corps la cacherait) et s'arrête plus tôt : au-delà,
    # elle pointe vers la caméra et disparaît.
    right = _mirrored(wide(32, 40), base)
    right.insert(1, Key(1, (-0.04, 0.26, 0.06), (30, 72), twist=12, roll=0))
    right[4] = replace(right[4], grip=(-0.02, 0.32, 0.12), aim=(30, 55))
    right[5] = replace(right[5], aim=(-16, -4))
    out["right"] = _joined(hands, _written(hands, body, right, 13, [
        Step("Left", 4, 7, (0.24, 0.0), -15), Step("Left", 9, 12)]), guard, 1, 2)

    slam = _sample(hands, "jailer:slam", _spread(10, 0.42, 0.95) + [0.97, 0.99, 1.0, 1.0, 1.0])
    out["down"] = _joined(hands, _clip(hands, slam, leans=[(0, 0.0), (5, 0.0), (7, -22.0), (9, -24.0), (14, -24.0)],
                                      veer=[(0, 0.0), (6, 0.0), (8, -50.0), (12, -50.0), (14, 0.0)]),
                          guard, 2, 3)

    out["tap"] = _joined(hands, _written(hands, body, [
        G(0),
        Key(3, (0.18, 0.06, -0.16), (-6, 8), twist=-34, lean=0, roll=40, hips=(-0.14, -0.02, -0.06)),
        Key(5, (0.12, 0.32, -0.08), (-24, 0), twist=-10, lean=8, roll=70, hips=(0.10, 0.0, -0.08)),
        Key(6, (0.10, 0.50, -0.06), (-40, -4), twist=8, lean=16, roll=90, hips=(0.26, 0.0, -0.13)),
        Key(7, (0.10, 0.50, -0.06), (-40, -4), twist=8, lean=16, roll=90, hips=(0.28, 0.0, -0.13)),
        Key(8, (0.08, 0.40, -0.06), (-34, 6), twist=0, lean=9, roll=70, hips=(0.20, 0.0, -0.09)),
        G(11),
    ], 12, [Step("Right", 3, 6, (0.38, 0.0)), Step("Right", 8, 11)]), guard, 1, 2)

    out["up"] = _joined(hands, _written(hands, body, [
        G(0),
        Key(3, (0.18, 0.20, -0.26), (-50, -62), twist=-30, lean=14, hips=(-0.05, -0.03, -0.12)),
        Key(4, (0.20, 0.18, -0.26), (-58, -66), twist=-36, lean=16, hips=(-0.06, -0.03, -0.14)),
        Key(6, (0.10, 0.36, -0.22), (-34, -42), twist=-10, lean=10, hips=(0.08, 0.0, -0.10)),
        Key(7, (0.04, 0.44, -0.02), (-36, 8), twist=5, lean=2, roll=60, hips=(0.14, 0.0, -0.02)),
        Key(8, (0.0, 0.36, 0.22), (2, 60), twist=12, lean=-6, hips=(0.15, 0.0, 0.0)),
        Key(9, (-0.02, 0.28, 0.28), (6, 88), twist=14, lean=-8, hips=(0.13, 0.0, 0.0)),
        G(12),
    ], 13, [Step("Left", 4, 7, (0.22, 0.0)), Step("Left", 9, 12)]), guard, 1, 2)

    # Tournoiement : armé vers la droite, puis un tour complet vers la gauche en quatre pas (un seul pied
    # en l'air à la fois).
    spin = [
        G(0),
        Key(2, (0.16, 0.24, -0.04), (-35, 12), yaw=-30, twist=-40, lean=4, roll=40, hips=(0, 0, -0.05)),
        Key(3, (0.16, 0.24, -0.04), (-38, 8), yaw=-36, twist=-44, lean=6, roll=40, hips=(0, 0, -0.07)),
        Key(4, (0.06, 0.40, -0.08), (-30, -3), yaw=30, twist=-20, lean=8, roll=40, hips=(0, 0, -0.08)),
        Key(9, (0.02, 0.42, -0.08), (-10, -5), yaw=330, twist=10, lean=8, roll=90, hips=(0, 0, -0.08)),
        Key(10, (-0.08, 0.36, -0.08), (45, -4), yaw=366, twist=35, lean=6, roll=40, hips=(0, 0, -0.06)),
        Key(11.2, (-0.04, 0.28, 0.06), (35, 66), yaw=364, twist=16, lean=3, roll=20),
        Key(12, (0.14, 0.26, 0.02), (-62, 66), yaw=361, roll=60),
        replace(base, at=13, yaw=360),
    ]
    out["lourd"] = _joined(hands, _written(hands, body, spin, 14, [
        Step("Right", 3, 5, around=170), Step("Left", 5, 7, around=240),
        Step("Right", 7, 9, around=360), Step("Left", 9, 11, around=360)]), guard, 1, 2)

    # Bond du geôlier, abaissé (en entier il sort de l'écran), et arme tournée vers l'ennemi à l'arrivée : elle tombait
    # aux pieds du chevalier, loin de sa cible.
    charge = _lowered(hands, _sample(hands, "jailer:charge", _spread(20, 0.30, 0.62)), 0.3)
    out["final"] = _joined(hands, _clip(hands, charge, leans=[(0, 0.0), (6, 0.0), (8, -30.0), (15, -30.0), (19, 0.0)], aims=[
        (0, (-10, 62)), (2, (-60, 96)), (5, (-60, 104)), (6, (-50, 70)), (7, (-46, 46)), (8, (-46, 16)), (9, (-46, 2)), (15, (-46, -4)),
        (17, (-40, 20)), (19, (-10, 62))]), guard, 2, 3)
    out.update(_commons(hands, guard, AXE_COMMONS))
    return out


# --- entrées ------------------------------------------------------------------------------------

_COMBAT = {"epee2": _sword, "hache2": _axe}
_IDLE = {"epee2": "hero:idle", "hache2": "king:idle"}


def build_combat(style: str, hands: TwoHands) -> dict:
    """{clip: poses résolues} du style, à COMBAT_FPS ; idle et run sont des boucles."""
    return _COMBAT[style](hands)


def build_exploration(style: str, hands: TwoHands) -> dict:
    """Attente et marche, arme en garde, à EXPLORATION_FPS. La marche garde la cadence et la foulée de celle
    du bouclier (même animation Meshy)."""
    idle = _sample(hands, _IDLE[style], _loop(_IDLE[style], EXPLORATION_FPS))
    if style == "epee2":
        still, key = _written(hands, idle, [SWORD_GUARD], len(idle)), replace(SWORD_GUARD, twist=0.0)
    else:
        still = _clip(hands, idle)
        key = _guard_key(hands, still[0])
    walk = _sample(hands, "meshy:Walking", _loop("meshy:Walking", EXPLORATION_FPS))
    return {"idle": still, "walk": _written(hands, walk, [key], len(walk))}
