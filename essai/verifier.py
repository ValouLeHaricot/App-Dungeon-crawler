"""Vérification headless de la page d'essai (iPhone 15 : 393 × 852, dpr 3, encoche simulée).

    python3 essai/verifier.py [--three CHEMIN/three.module.js] [--captures DOSSIER]

Sert la racine du dépôt (`python3 -m http.server`, file:// bloque les modules ES), ouvre la page dans
Chrome (/usr/bin/google-chrome) (pixels fins au facteur 3, ruling R26) et vérifie : aucune erreur
console, facteur entier, fenêtre de jeu qui remplit tout l'écran (R37 : 393 × 852 px de jeu, aucune bande
hors de l'image de jeu, interface dans la zone sûre), murs ≈ 2,2 × le héros, raccords des murs posés par
la page, décor translucide devant le héros, murs hauts compris (R35), rendu net (chaque pixel de jeu = un bloc uniforme),
casque au-dessus du corps dans les 8 directions, flammes cuites visibles et émissives, icône du sac ≥ 44 px
dans le tiers bas, joystick au pouce (R29 : un glisser simulé fait marcher le héros dans la direction du
doigt, relâcher l'arrête, collision avec les murs), caméra qui suit le héros (R28), équipement au sac.
Écran dégagé : rien entre le haut d'écran et le pouce.
Mémoire (R32) : la page tourne sur un appareil simulé à MAX_TEXTURE_SIZE = 4096 (taille garantie) ;
chaque envoi de texture au GPU est relevé : aucun côté au-delà de 4096, aucun redimensionnement par
Three.js, tenue la plus lourde sous le budget, pièce retirée libérée, pièce choisie envoyée au GPU
avant d'être affichée (pas d'envoi au premier affichage), l'animation continue pendant le changement.
Étage généré (`#graine=1`) : marche au joystick de la salle de départ à un couloir ; brouillard (jamais
vu : pas dessiné ; quitté : assombri), au plus 4 torches allumées, temps CPU par image et appels de dessin
en marchant, escalier.
Combat (tâche 6, `#combat=…`) : un combat goule en jeu automatique jusqu'à la victoire, captures des
plans poussée, coup final et parade parfaite ; un groupe de 3 en plan large (marque de cible, boutons
d'action ≥ 44 px dans le tiers bas, toucher un monstre le vise, bouton touché ≠ geste, pause quand la
page passe en arrière-plan) ; rendu net, un pixel du monde = 6 pixels de l'écran, gros plans compris (8) ; mémoire du combat < 120 Mo, côtés ≤ 4096.
Partie (`check_adventure`) : la goule d'une salle patrouille ; le chevalier marche au joystick vers elle, elle
le voit et vient au contact ; transition (flash blanc, volet en damier, captures en cours de route,
transitions ralenties par `#lent=N`) ; combat gagné en jeu automatique ; écran de victoire puis « Niveau ! »
(3 cartes dans le bas de l'écran, une touchée) ; volet de sortie ; retour à la salle, seule la goule a disparu,
vie et niveau gardés. Puis une partie entière au joystick avec la tenue la plus lourde : escalier fermé (indice),
gardien, escalier ouvert, étages 1 et 2, roi, écran de fin, nouvelle partie ; à chaque image : aucun monstre dessiné
hors de vue ni manquant en vue, 2,5 s de calme après un combat ; mémoire GPU réelle (textures vivantes, relevées dans
WebGL) sous 120 Mo à chaque étape. Mort au 3e étage : retour à l'étage 0, or et pièces gardés. Planche de monstre
introuvable : ses monstres dorment, nouvel essai au toucher.
Butin et sac (`check_loot`) : coffre ouvert en marchant contre lui, « Trouvé : … », pièce portée ou au sac (point sur
l'icône), sac ouvert (tout est figé, ses touchers ne font ni marcher ni combattre), pièce équipée visible en
exploration et en combat, pièce qui ne se charge pas, butin sur l'écran de victoire, planche lente mais vivante.
Mini-carte (`check_map`) : se découvre en marchant, un toucher bref l'agrandit, un glissé fait marcher ; cachée en combat,
au camp et sac ouvert ; monstres seulement en vue ; de 360 × 640 à 430 × 932.
Lancement (`check_launch`) : écran de chargement et commandes cachées jusqu'à la première image ; un fichier perdu une
fois est redemandé ; perdu pour de bon, ou Three.js injoignable : « Chargement impossible », en français, un toucher
recharge ; page cachée 33 s en plein transfert : le lancement va au bout. Incidents (`check_incidents`) : une erreur dans
une image ne fige pas le jeu, dix de suite proposent de recharger ; page cachée doigt posé : le chevalier s'arrête et un
nouveau toucher marche ; combat ouvert page cachée : en pause ; contexte WebGL perdu : combat et tambours arrêtés.
Camp (`check_camp`, `check_camp_save`, `check_camp_tabs`, `check_camp_forge`, `check_camp_network`) : premier écran sans option de test, à six
tailles d'écran ; camp → étage → page fermée à tout moment → reprise ; mort et roi → camp ; sauvegarde abîmée ou interdite ;
deux onglets : aucun n'écrase la sauvegarde la plus récente de l'autre ;
forge (double toucher, dégâts plus forts au combat) ; tenue changée pendant qu'une planche se charge ; étage perdu ; premier
affichage à 10 Mbit/s comparé à celui de l'étage. Une adresse avec `graine`, `etage`, `tenue`, `pv`, `combat` ou `flammes`
commence droit sur l'étage, sans sauvegarde.
Premier combat à 10 Mbit/s et 60 ms (`check_first_fight`) : durée d'écran noir ; planche de combat lente : « Chargement… ».
`--three` sert Three.js depuis un fichier local quand le CDN n'est pas joignable.
"""
from __future__ import annotations

import base64
import argparse
import contextlib
import functools
import http.server
import json
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CDN = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js"
SAFE = {"top": 59, "bottom": 34}   # iPhone 15 en portrait
W, H, DPR = 393, 852, 3
SCALE = 3                            # facteur entier attendu (≥ 340 × 740 dans 1179 × 2556)
GAME_FULL = {"w": 393, "h": 852}     # R37 : 1179 × 2556 / 3
BATTLE_SCALE = 6                     # combat : pixels deux fois plus gros, 197 × 426 px de jeu
WALL_OVER_HERO = (2.05, 2.35)        # R35 : murs ≈ 2,2 × le héros
STICK_AT = (W / 2, H * 0.55)         # où le pouce se pose (pixels CSS) : bas de l'écran, au-dessus des boutons
MAX_TEXTURE = 4096                   # R32 : taille de texture simulée (garantie sur les téléphones)
GPU_BUDGET_MB = 120                  # R32 : tenue complète portée
# Tenue des vérifications (100 PV) et tenue la plus lourde (au bouclier : les jeux à deux mains pèsent moins).
OUTFIT = "casque_1,epee_1,bouclier_1"
HEAVIEST = "casque_1,plastron_2,hache_bucheron,bouclier_1"
ALL_PIECES = ",".join(n for n in json.loads((ROOT / "assets/icones/pieces.json").read_text())["names"] if n not in ("sac", "or"))
# Styles à deux mains : arme, dossiers des planches (exploration, combat).
TWO_HANDED = {"epee2": ("epee_longue", "hero-epee2", "hero-combat-epee2"), "hache2": ("hache_double", "hero-hache2", "hero-combat-hache2")}
# Appareil simulé : MAX_TEXTURE_SIZE plafonné, et relevé des envois de textures (taille ; fait ou non
# pendant le dessin d'une image, c.-à-d. au premier affichage d'une texture).
GPU_PROBE = """
window.__envois = [];
window.__dansImage = false;
const raf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = cb => raf(t => { window.__dansImage = true; try { cb(t); } finally { window.__dansImage = false; } });
const P = WebGL2RenderingContext.prototype, getParameter = P.getParameter;
P.getParameter = function (p) { return p === this.MAX_TEXTURE_SIZE ? %d : getParameter.call(this, p); };
for (const fn of ['texImage2D', 'texStorage2D']) {
  const orig = P[fn];
  P[fn] = function (...a) {
    let w = a[3], h = a[4];
    if (fn === 'texImage2D' && a.length === 6) { const src = a[5]; w = src.naturalWidth || src.width; h = src.naturalHeight || src.height; }
    window.__envois.push({ w, h, inFrame: window.__dansImage });
    return orig.apply(this, a);
  };
}
""" % MAX_TEXTURE


@contextlib.contextmanager
def serve(root: Path):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    handler = functools.partial(Quiet, directory=str(root))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{httpd.server_address[1]}"
    finally:
        httpd.shutdown()


def check(cond: bool, label: str, failures: list) -> None:
    print(("ok   " if cond else "ÉCHEC") + " " + label)
    if not cond:
        failures.append(label)


def blocks_uniform(img: np.ndarray, scale: int) -> float:
    """Part des pixels de jeu rendus en bloc scale × scale parfaitement uniforme."""
    h, w = img.shape[0] // scale, img.shape[1] // scale
    b = img[:h * scale, :w * scale].reshape(h, scale, w, scale, -1)
    return float((b == b[:, :1, :, :1]).all(axis=(1, 3, 4)).mean())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--three", type=Path)
    ap.add_argument("--captures", type=Path, default=Path("/tmp/essai-captures"))
    ap.add_argument("--combat-only", action="store_true", help="seulement les vérifications du combat (et de la partie)")
    ap.add_argument("--partie-only", action="store_true", help="seulement les vérifications de la partie")
    ap.add_argument("--seulement", help="mise au point : une seule vérification de la partie (ex. check_loot)")
    args = ap.parse_args()
    args.captures.mkdir(parents=True, exist_ok=True)
    failures = []
    with serve(ROOT) as base, sync_playwright() as pw:
        if args.seulement:
            one, extra = globals()[args.seulement], []
            one(*(pw, base, args, failures, extra)[:one.__code__.co_argcount])
            check(not extra, f"aucune erreur console ({extra})", failures)
            print(f"\n{len(failures)} échec(s) ({args.seulement} seulement)")
            return 1 if failures else 0
        if not args.combat_only and not args.partie_only:
            check_launch(pw, base, args, failures)
            check_incidents(pw, base, args, failures)
            check_page(pw, base, args, failures)
        if not args.combat_only:
            for camp in (check_camp, check_camp_save, check_camp_tabs, check_camp_forge, check_camp_network):
                camp(pw, base, args, failures)
        if not args.partie_only:
            check_battle(pw, base, args, failures)
            check_backdrops(pw, base, args, failures)
        check_adventure(pw, base, args, failures)
    print("\n" + ("TOUT EST BON" if not failures else f"{len(failures)} échec(s)"))
    return 1 if failures else 0


def check_page(pw, base: str, args, failures: list) -> None:
    errors = []
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome",
                                 args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                                       "--disable-background-networking", "--no-first-run"])
    ctx = browser.new_context(viewport={"width": W, "height": H}, device_scale_factor=DPR,
                              is_mobile=True, has_touch=True)
    page = ctx.new_page()
    if args.three:
        page.route(CDN, lambda r: r.fulfill(path=str(args.three), content_type="text/javascript"))
    page.on("console", lambda m: (m.type == "error" or "resized" in m.text) and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(GPU_PROBE)
    page.add_init_script(f"""document.addEventListener('DOMContentLoaded', () => {{
        document.documentElement.style.setProperty('--safe-top', '{SAFE['top']}px');
        document.documentElement.style.setProperty('--safe-bottom', '{SAFE['bottom']}px');
    }});""")
    page.goto(f"{base}/essai/index.html#sans-monstre&debug&graine=1&tenue={ALL_PIECES}")   # le monstre de la salle a sa propre vérification
    page.wait_for_function("window.__essai && window.__essai.ready", timeout=20000)
    page.wait_for_timeout(600)

    view = page.evaluate("window.__essai.view")
    game_size = page.evaluate("window.__essai.game")
    check(game_size == GAME_FULL, f"fenêtre de jeu qui remplit l'écran : {game_size} (attendu {GAME_FULL})", failures)
    check(view["scale"] == SCALE, f"facteur entier {view['scale']} (attendu {SCALE})", failures)
    check(view["ox"] <= 0 and view["oy"] <= 0 and view["ox"] + view["pw"] >= view["bw"]
          and view["oy"] + view["ph"] >= view["bh"],
          f"image de jeu sur tout le canvas (décalage {view['ox']}, {view['oy']} ; {view['pw']}×{view['ph']} "
          f"pour {view['bw']}×{view['bh']})", failures)
    canvas = page.evaluate("(() => { const c = document.getElementById('jeu'), r = c.getBoundingClientRect();"
                           " return {x: r.x, y: r.y, w: r.width, h: r.height, bw: c.width, bh: c.height}; })()")
    check(canvas["bw"] == round(canvas["w"] * DPR) and canvas["bh"] == round(canvas["h"] * DPR)
          and canvas["x"] == 0 and canvas["y"] == 0 and canvas["w"] == W and canvas["h"] == H,
          f"canvas sur tout l'écran, à la résolution physique exacte ({canvas['bw']}×{canvas['bh']})", failures)
    # Fenêtre de jeu, en pixels CSS de la page (tout l'écran).
    rect = {"x": canvas["x"] + view["ox"] / DPR, "y": canvas["y"] + view["oy"] / DPR,
            "w": view["pw"] / DPR, "h": view["ph"] / DPR}
    ui = page.evaluate("(() => { const r = document.getElementById('ui').getBoundingClientRect();"
                       " return {y: r.y, b: r.bottom}; })()")
    check(ui["y"] >= SAFE["top"] and ui["b"] <= H - SAFE["bottom"] + 0.5,
          f"interface dans la zone sûre (y {ui['y']:.1f}..{ui['b']:.1f})", failures)

    def shot(name: str) -> np.ndarray:
        path = args.captures / f"{name}.png"
        page.screenshot(path=str(path))
        print(f"     capture : {path}")
        with Image.open(path) as im:
            full = np.array(im.convert("RGB"))
        x0, y0 = round(rect["x"] * DPR), round(rect["y"] * DPR)
        return full[y0:y0 + round(rect["h"] * DPR), x0:x0 + round(rect["w"] * DPR)]

    # Rien sur l'aire de jeu : du bas du haut d'écran aux deux tiers, l'écran affiché tel quel est net.
    game = shot("1-salle")
    band = game.shape[0] * 2 // 3 // view["scale"] * view["scale"]
    top = int(np.ceil(page.evaluate("document.getElementById('haut').getBoundingClientRect().bottom"))) * DPR
    clear = blocks_uniform(game[top // view["scale"] * view["scale"]:band], view["scale"])
    check(clear == 1.0 and top < game.shape[0] * 0.14, f"écran dégagé sous le haut d'écran ({top // DPR} px) : {clear:.4%} de pixels de jeu, interface affichée", failures)
    # Image de jeu entière, sans l'interface (comme en combat : ses textes ne sont pas des pixels de jeu).
    page.evaluate("document.getElementById('ui').style.visibility = 'hidden'")
    scene = shot("1c-salle-jeu")[:band]
    page.evaluate("document.getElementById('ui').style.visibility = ''")
    sharp = blocks_uniform(scene, view["scale"])
    check(sharp == 1.0, f"rendu net : {sharp:.4%} des pixels de jeu en blocs {view['scale']}×{view['scale']} uniformes", failures)
    lit = scene.reshape(-1, 3).max(axis=1)
    check((lit > 40).mean() > 0.2, f"scène visible ({(lit > 40).mean():.0%} des pixels non noirs)", failures)

    layers = page.evaluate("window.__essai.hero.names")
    helmet = next((n for n in layers if n.startswith("casque")), None)
    check(helmet is not None, f"calque de casque présent ({layers})", failures)
    if helmet:
        for d in range(8):
            cov = page.evaluate(f"window.__essai.layerCoverage('{helmet}', {d})")
            # 95 % : le bas du heaume passe légitimement derrière les épaules (ruling R10) ; un crâne
            # qui perce le casque en coûte 20 à 30 %.
            check(cov["ratio"] >= 0.95, f"direction {d} : casque visible sur le corps {cov['kept']}/{cov['total']}", failures)
    # Contre-épreuve : le test de profondeur agit vraiment (le corps cache une pièce tenue de dos).
    held = [n for n in layers if n.startswith(("epee", "bouclier"))]
    if held:
        hidden = min(page.evaluate(f"window.__essai.layerCoverage('{n}', {d})")["ratio"] for n in held for d in range(8))
        check(hidden < 0.9, f"profondeur active : le corps cache une pièce tenue (visible au mieux {hidden:.0%})", failures)

    # Chaque flamme de torche reste visible (aucune pièce ne la cache) : le pixel garde sa couleur
    # de flamme exacte de la palette (émissif, donc ni assombri ni éclairci).
    palette = json.loads((ROOT / "assets/palette.json").read_text())["colors"]
    flame_colors = {tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in palette}
    flame_colors = {c for c in flame_colors if c[0] > 230 and c[1] > 140}
    # Le héros est posé au pied de la première torche accrochée dans une salle ; seules les flammes en vue
    # et dans la fenêtre (au-dessus des commandes) comptent.
    page.evaluate("""(() => { const f = __essai.floor, t = f.torches.find(t => t.side === 'right'
        && f.rooms.some(r => t.gx >= r.x && t.gx < r.x + r.w && t.gy === r.y));
        __essai.teleport(t.gx, t.gy + 1); })()""")
    page.wait_for_timeout(600)
    shot("1b-torche")
    shown = [f for f in page.evaluate("window.__essai.flames")
             if 0 <= f["x"] < game_size["w"] and 0 <= f["y"] < game_size["h"] * 2 // 3]
    check(len(shown) > 0, f"au moins une flamme à l'écran ({len(shown)})", failures)
    for f in shown:
        px = tuple(page.evaluate(f"window.__essai.gamePixel({f['x']}, {f['y']})"))
        check(px in flame_colors, f"flamme visible en ({f['x']}, {f['y']}) : {px}", failures)
    # Seules les pièces émissives échappent à la lumière : la crème de la palette (index 30)
    # est assombrie dans un coin non éclairé, sauf sur une torche.
    page.evaluate("__essai.teleport(__essai.floor.start.gx, __essai.floor.start.gy)")
    page.wait_for_timeout(1500)
    cream = [249, 227, 164]
    dark = page.evaluate(f"window.__essai.probe({cream}, 2, 2, false)")
    glow = page.evaluate(f"window.__essai.probe({cream}, 2, 2, true)")
    check(max(dark) < 0.6 * max(cream), f"pixel crème non émissif assombri hors lumière : {dark}", failures)
    check(glow == cream, f"pixel crème émissif (torche) intact : {glow}", failures)

    buttons = page.evaluate("""[...document.querySelectorAll('#ui button')].filter(b => !b.closest('#camp[hidden]')).map(b => {
        const r = b.getBoundingClientRect(); return {t: b.textContent, w: r.width, h: r.height, y: r.y}; })""")
    third = SAFE["top"] + (H - SAFE["top"] - SAFE["bottom"]) * 2 / 3
    for b in buttons:
        check(b["w"] >= 44 and b["h"] >= 44 and b["y"] >= third - 0.5,
              f"bouton « {b['t']} » {b['w']:.0f}×{b['h']:.0f} dans le tiers bas", failures)

    # Joystick au pouce (R29) : vrais touchers (CDP Input.dispatchTouchEvent, pointerType « touch »).
    cdp = page.context.new_cdp_session(page)

    def touch(kind: str, points: list) -> None:
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})

    def state():
        return page.evaluate("(() => { const e = window.__essai, p = e.player, c = e.tileCenter(p.gx, p.gy);"
                             " return {gx: p.gx, gy: p.gy, x: c.x, y: c.y, dir: p.dir, action: p.action,"
                             " stick: e.stickVisible, screen: e.heroOnScreen()}; })()")

    def thumb_down(dx: float, dy: float, start=STICK_AT) -> dict:
        """Pose le pouce (id 1) en `start` et le glisse de (dx, dy) ; renvoie son dernier point."""
        touch("touchStart", [{"x": start[0], "y": start[1], "id": 1}])
        steps = 6
        for i in range(1, steps + 1):
            point = {"x": start[0] + dx * i / steps, "y": start[1] + dy * i / steps, "id": 1}
            touch("touchMove", [point])
            page.wait_for_timeout(20)
        return point

    def drag(dx: float, dy: float, hold_ms: int, name: str | None = None, start=STICK_AT) -> dict:
        thumb_down(dx, dy, start)
        page.wait_for_timeout(hold_ms)
        during = state()
        if name:
            shot(name)
        touch("touchEnd", [])
        return during

    s0 = state()
    s1 = drag(50, 0, 700, "2-joystick-droite")
    check(s1["stick"], "joystick affiché sous le pouce pendant le glisser", failures)
    check(s1["action"] == "walk" and s1["dir"] == 6, f"pouce vers la droite : marche, direction 6 ({s1['action']}, {s1['dir']})", failures)
    check(s1["x"] > s0["x"] + 20 and abs(s1["y"] - s0["y"]) < 0.6 * (s1["x"] - s0["x"]),
          f"le héros va vers la droite de l'écran ({s0['x']:.0f},{s0['y']:.0f} → {s1['x']:.0f},{s1['y']:.0f})", failures)
    page.wait_for_timeout(150)
    r1 = state()
    page.wait_for_timeout(400)
    r2 = state()
    check(r1["action"] == "idle" and not r1["stick"] and (r1["gx"], r1["gy"]) == (r2["gx"], r2["gy"]),
          f"relâcher : arrêt, joystick caché ({r1['action']}, {r1['stick']})", failures)
    s2 = drag(0, 45, 800, "3-joystick-bas")
    check(s2["dir"] == 0 and s2["y"] > r2["y"] + 15, f"pouce vers le bas : de face, vers le bas de l'écran (dir {s2['dir']})", failures)
    page.wait_for_timeout(300)
    # Petit déplacement (zone morte) : pas de marche.
    s3 = drag(5, 4, 300)
    check(s3["action"] == "idle", f"zone morte : le héros ne bouge pas ({s3['action']})", failures)
    # Pouce posé en haut de l'écran : pas de joystick.
    s4 = drag(50, 0, 300, start=(W / 2, H * 0.25))
    check(not s4["stick"] and s4["action"] == "idle", "pouce dans les 40 % hauts : pas de joystick", failures)
    # Collision : longtemps vers le haut de l'écran (de dos, vers le coin du fond) → arrêté contre les
    # murs du fond, dans la salle (bord des cases −0,5, plus le rayon du héros).
    page.evaluate("""(() => { const f = __essai.floor, wall = (x, y) => !f.floor[y * f.w + x];
        const r = f.rooms.find(r => [0, 1, 2].every(i => !__essai.blocked(r.x + i, r.y + i) && !__essai.blocked(r.x + i, r.y)
          && !__essai.blocked(r.x, r.y + i) && wall(r.x + i, r.y - 1) && wall(r.x - 1, r.y + i)));
        window.__coin = [r.x, r.y]; __essai.teleport(r.x + 2, r.y + 2); })()""")
    corner = page.evaluate("window.__coin")
    s5 = drag(0, -50, 6000, "4-contre-le-mur")
    stop = -0.5 + page.evaluate("window.__essai.heroRadius")
    check(all(stop - 0.01 <= s5[a] - o <= stop + 0.08 for a, o in zip(("gx", "gy"), corner)),
          f"collision : arrêté contre les murs du fond ({s5['gx']:.2f}, {s5['gy']:.2f}, coin de la salle {corner})", failures)
    page.wait_for_timeout(1200)
    # Caméra : une fois posée, le héros revient à sa place à l'écran (x 50 %, y 42 %).
    scr = state()["screen"]
    check(abs(scr["x"] - 0.5 * game_size["w"]) <= 2 and abs(scr["y"] - 0.42 * game_size["h"]) <= 2,
          f"la caméra suit le héros (à l'écran en {scr['x']:.0f}, {scr['y']:.0f})", failures)
    shot("5-camera")

    # Pouce qui tient le joystick + second doigt sur l'icône du sac : il s'ouvre, le héros s'arrête ; fermé, le pouce
    # doit se reposer pour repartir.
    page.evaluate("__essai.teleport(__essai.floor.start.gx, __essai.floor.start.gy)")
    page.wait_for_timeout(300)
    held = thumb_down(45, 0)
    page.wait_for_timeout(300)
    walking = state()["action"]
    b = page.evaluate("(() => { const r = document.getElementById('sac').getBoundingClientRect();"
                      " return [r.x + r.width / 2, r.y + r.height / 2]; })()")
    touch("touchStart", [held, {"x": b[0], "y": b[1], "id": 2}])
    page.wait_for_timeout(80)
    touch("touchMove", [held])         # le second doigt se lève (absent de la liste), le pouce reste
    page.wait_for_timeout(300)
    opened, after = page.evaluate("!document.getElementById('inventaire').hidden"), state()
    touch("touchEnd", [])
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(200)
    check(walking == "walk" and opened and after["action"] == "idle" and not after["stick"]
          and page.evaluate("document.getElementById('inventaire').hidden && !__essai.paused"),
          f"pouce tenu + sac d'un second doigt : marche → sac ouvert, arrêt → sac fermé ({walking}, {opened}, {after['action']})", failures)

    check_fog(page, failures, shot, thumb_down, touch)
    check_walls(page, failures)
    check_see_through(page, args, failures, shot)
    check_memory(page, layers, failures)

    # Sac : une case par pièce ; un seul casque porté ; retoucher la pièce portée l'enlève.
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(250)
    shot("6-sac-toutes-les-pieces")
    cells = page.evaluate("""[...document.querySelectorAll('.s-piece')].map(b => { const r = b.getBoundingClientRect();
        return { n: b.dataset.piece, w: r.width, h: r.height, y: r.y, b: r.bottom, over: b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight }; })""")
    box = page.evaluate("(() => { const e = document.getElementById('inventaire'), r = e.getBoundingClientRect(); return { y: r.y, b: r.bottom, scroll: e.scrollHeight - e.clientHeight }; })()")
    check(sorted(c["n"] for c in cells) == sorted(ALL_PIECES.split(",")) and all(c["w"] >= 44 and c["h"] >= 44 and not c["over"] for c in cells),
          f"sac : une case ≥ 44 px par pièce, aucun texte coupé ({[(c['n'], round(c['w']), round(c['h'])) for c in cells]})", failures)
    check(box["y"] >= H * 0.48 and box["b"] <= H - SAFE["bottom"] + 0.5 and box["scroll"] <= 0,
          f"sac avec toutes les pièces : dans la moitié basse, sans défiler ({box})", failures)
    worn = page.evaluate("window.__essai.hero.worn")
    helmets = [n for n in layers if n.startswith("casque")]
    check(sum(n in worn for n in helmets) == 1, f"un seul casque porté au départ ({worn})", failures)
    tap_el(page, touch, f"[data-piece={helmets[1]}]")
    page.wait_for_function(f"window.__essai.hero.worn.includes('{helmets[1]}')", timeout=10000)
    page.wait_for_timeout(150)
    worn = page.evaluate("window.__essai.hero.worn")
    check(helmets[1] in worn and helmets[0] not in worn, f"{helmets[1]} remplace {helmets[0]} ({worn})", failures)
    shot("6-casque-2")
    tap_el(page, touch, f"[data-piece={helmets[1]}]")
    page.wait_for_function("!window.__essai.hero.worn.some(n => n.startsWith('casque'))", timeout=10000)
    page.wait_for_timeout(200)
    worn = page.evaluate("window.__essai.hero.worn")
    check(not any(n in worn for n in helmets), f"retoucher le casque porté l'enlève ({worn})", failures)
    shot("7-sans-casque")

    # R37 : aucune bande hors de l'image de jeu. Fond de test magenta : les bords de l'écran n'ont aucun
    # pixel noir (le noir n'est que l'obscurité du donjon, dessinée dans l'image de jeu).
    page.goto(f"{base}/essai/index.html#fond=test&graine=1")
    page.reload()
    page.wait_for_function("window.__essai && window.__essai.ready", timeout=20000)
    page.evaluate("__essai.teleport(__essai.floor.start.gx, __essai.floor.start.gy)")
    page.wait_for_timeout(800)
    path = args.captures / "9-fond-test.png"
    page.screenshot(path=str(path))
    with Image.open(path) as im:
        full = np.array(im.convert("RGB")).astype(int)
    edges = np.concatenate([full[0], full[-1], full[:, 0], full[:, -1]])
    black = int((edges.sum(axis=1) == 0).sum())
    check(black == 0, f"aucune bande noire au bord de l'écran ({black} pixel(s) noir(s) sur le bord, fond magenta)", failures)

    # Nombre de flammes venu des données : 0 ou plus que de lumières, la page doit continuer à s'animer.
    for n in (0, 9):
        page.goto(f"{base}/essai/index.html#flammes={n}&graine=1")
        page.reload()          # un changement de fragment seul ne recharge pas la page
        page.wait_for_function("window.__essai && window.__essai.ready", timeout=20000)
        check(page.evaluate("window.__essai.flameCount") == n, f"{n} flamme(s) forcée(s) dans la salle", failures)
        lit = len(page.evaluate("window.__essai.torches"))
        check(lit == min(n, 4), f"{n} flamme(s) : {lit} torche(s) allumée(s) (au plus 4)", failures)
        before = page.evaluate("window.__essai.frames")
        page.wait_for_timeout(700)
        after = page.evaluate("window.__essai.frames")
        check(after > before + 3, f"{n} flamme(s) : la page s'anime ({before} → {after} images)", failures)
    check(not errors, f"aucune erreur console ({errors})", failures)
    browser.close()


def _wall_face(name: str) -> dict:
    sys.path.insert(0, str(ROOT / "tools"))
    import decor_essai   # noqa: E402 - outillage du dépôt
    with Image.open(ROOT / "assets/decor" / f"{name}.png") as im:
        return decor_essai.wall_face(np.array(im)[..., 3] > 0)


def check_walls(page, failures: list) -> None:
    """R35 : murs ≈ 2,2 × le héros. R36 : les murs du fond tels que la page les pose (même coins
    haut-gauche, même miroir) font une rangée continue : dessus sans marche aux raccords, base sur
    l'arête de la case."""
    meta = page.evaluate("fetch('../assets/hero/corps.json').then(r => r.json())")
    hero_h = max(r[3] for r in meta["anims"]["idle"]["rects"][0])
    wall_h = _wall_face("mur_arriere_droit_c")["height"]
    ratio = wall_h / hero_h
    check(WALL_OVER_HERO[0] <= ratio <= WALL_OVER_HERO[1],
          f"murs {wall_h:.0f} px pour un héros de {hero_h} px : × {ratio:.2f} (≈ 2,2)", failures)
    placed = page.evaluate("window.__essai.placed")
    tile = page.evaluate("window.__essai.tile")
    half_w, half_h = tile["w"] // 2, tile["h"] // 2
    images = {}
    for p in placed["back"]:
        with Image.open(ROOT / "assets/decor" / f"{p['name']}.png") as im:
            images.setdefault(p["name"], np.array(im)[..., 3] > 0)
    for room in page.evaluate("window.__essai.floor.rooms"):
        for side, flip in (("droit", False), ("gauche", True)):
            along, across, length = ("gy", "gx", room["h"]) if flip else ("gx", "gy", room["w"])
            first = {"gx": room["x"], "gy": room["y"]}
            row = sorted((p for p in placed["back"] if p["flip"] == flip and p["kind"] in ("wall", "arch")
                          and p[across] == first[across] and first[along] <= p[along] < first[along] + length),
                         key=lambda p: p[along])
            label = f"salle {room['kind']} ({room['x']}, {room['y']}), mur du fond {side}"
            check([p[along] - first[along] for p in row] == list(range(length)), f"{label} : une pièce par case ({length})", failures)
            x0, y0 = min(p["x"] for p in row) - 10, min(p["y"] for p in row) - 10
            canvas = np.zeros((1200, 1200), dtype=bool)
            for p in row:
                a = images[p["name"]][:, ::-1] if flip else images[p["name"]]
                canvas[p["y"] - y0:p["y"] - y0 + a.shape[0], p["x"] - x0:p["x"] - x0 + a.shape[1]] |= a
            # Arête du fond : du coin haut de la première case vers la droite (ou la gauche) en pente 1 pour 2.
            sign = -1 if flip else 1
            corner_x = (room["x"] - room["y"]) * half_w
            corner_y = (room["x"] + room["y"]) * half_h - half_h
            xs = np.arange(tile["w"] // 4, length * half_w - tile["w"] // 4)
            cols = (corner_x + sign * xs - x0 - (1 if flip else 0)).astype(int)
            edge = corner_y + xs / 2 - y0
            top = np.array([np.argmax(canvas[:, c]) for c in cols]) - edge
            bottom = np.array([canvas.shape[0] - np.argmax(canvas[::-1, c]) for c in cols]) - edge
            joins = [int(np.searchsorted(xs, j * half_w)) for j in range(1, length)]
            steps = [abs(int(top[i + 1] - top[i - 2])) for i in joins]
            check(max(steps) <= 3, f"{label} : dessus continu aux raccords (sauts {steps} px ; le dessin du chaperon "
                  f"est irrégulier)", failures)
            # La baie d'une arche est ouverte jusqu'au sol : sa base ne se mesure pas.
            solid = np.array([row[int(x) // half_w]["kind"] == "wall" for x in xs])
            gap = bottom[solid]
            check(gap.min() >= -0.5 and gap.max() <= 8, f"{label} : base sur l'arête de la case "
                  f"({gap.min():.1f}..{gap.max():.1f} px sous l'arête)", failures)


def check_fog(page, failures: list, shot, thumb_down, touch) -> None:
    """Étage 0, graine 1 : le chevalier marche de la salle de départ à un couloir ; brouillard, torches,
    temps CPU et appels de dessin en route."""
    e = "window.__essai"
    page.goto(page.url)
    page.reload()                       # brouillard neuf
    page.wait_for_function("window.__essai && window.__essai.ready", timeout=20000)
    # Bout de couloir qui part du mur nord de la salle de départ, et la case de salle devant lui.
    door = page.evaluate("""(() => { const f = __essai.floor, r = f.rooms.find(r => r.kind === 'start');
        return f.corridors.flatMap(c => [c[0], c.at(-1)]).find(([x, y]) => y === r.y - 1 && x >= r.x && x < r.x + r.w); })()""")
    page.evaluate(f"{e}.teleport({door[0]}, {door[1] + 3})")
    page.wait_for_timeout(500)
    shot("11-salle-de-depart")
    snapshot = """(() => { const f = __essai.floor, r = f.rooms.find(r => r.kind === 'start'), p = __essai.player;
        const shades = []; for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) shades.push(__essai.fog.shade(x, y));
        const all = Object.values(__essai.placed).flat();
        return { room: [...new Set(shades)], here: __essai.fog.shade(Math.round(p.gx), Math.round(p.gy)), pos: [p.gx, p.gy],
          seen: __essai.fog.seen.size, cells: f.floor.reduce((a, b) => a + b, 0), torches: __essai.torches,
          leaks: all.filter(q => q.drawn && __essai.fog.shade(q.gx, q.gy) === 0).length,
          dark: __essai.torches.filter(t => t.level > 0 && __essai.fog.shade(t.gx, t.gy) === 0).length,
          drawn: all.filter(q => q.drawn).length, pieces: all.length }; })()"""
    before = page.evaluate(snapshot)
    check(before["room"] == [1] and before["seen"] < before["cells"] / 4 and before["leaks"] == 0 and before["dark"] == 0,
          f"brouillard au départ : salle éclairée, {before['seen']}/{before['cells']} cases vues, rien de dessiné ni "
          f"d'allumé ailleurs ({before['leaks']}, {before['dark']})", failures)
    page.evaluate(f"Object.assign({e}.cost, {{ frames: 0, total: 0, max: 0 }})")
    page.evaluate("""window.__marche = { draws: 0, torches: 0, on: true };
        (function c() { if (!__marche.on) return; __marche.draws = Math.max(__marche.draws, __essai.cost.draws);
          __marche.torches = Math.max(__marche.torches, __essai.torches.length); requestAnimationFrame(c); })()""")
    thumb_down(54, -27)                 # vers le nord de la grille : en haut à droite de l'écran
    page.wait_for_function(f"{e}.player.gy < {door[1]} - 0.2", timeout=20000)
    touch("touchEnd", [])
    page.wait_for_timeout(700)
    walk = page.evaluate("({ ...window.__marche, ...window.__essai.cost, now: window.__essai.cost.draws })")
    page.evaluate("window.__marche.on = false")
    after = page.evaluate(snapshot)
    shot("12-couloir-brouillard-derriere")
    check(after["here"] == 1 and set(after["room"]) <= {0.45, 1} and 0.45 in after["room"] and after["seen"] > before["seen"]
          and after["leaks"] == 0 and after["dark"] == 0,
          f"dans le couloir en {[round(v, 2) for v in after['pos']]} : couloir éclairé, salle quittée assombrie "
          f"({after['room']}), {after['seen']} cases vues, rien de dessiné ailleurs", failures)
    check(0 < walk["torches"] <= 4, f"en marchant : {walk['torches']} torche(s) allumée(s) au plus (≤ 4)", failures)
    mean = walk["total"] / walk["frames"]
    # Au plus : 33 ms (deux images à 60 Hz), la machine de test pouvant être chargée.
    check(walk["draws"] <= 100 and mean < 8 and walk["max"] < 33, f"en marchant : {mean:.2f} ms de CPU par image en moyenne ({walk['max']:.1f} au plus, "
          f"{walk['frames']} images), {walk['draws']} appels de dessin au plus ({after['pieces']} pièces dans l'étage)", failures)
    # Escalier : le chevalier devant lui, sans pouvoir y entrer tant qu'il est fermé.
    page.evaluate("""(() => { const f = __essai.floor, s = f.stairs, back = !f.floor[(s.gy - 1) * f.w + s.gx];
        __essai.teleport(...(back ? [s.gx - 1, s.gy + 1] : [s.gx + 1, s.gy - 1])); })()""")
    page.wait_for_timeout(500)
    shot("13-escalier")
    check(page.evaluate("__essai.blocked(__essai.floor.stairs.gx, __essai.floor.stairs.gy) === true"), "escalier fermé : infranchissable", failures)


def check_see_through(page, args, failures: list, shot) -> None:
    """R35 : un décor qui passe devant le héros devient translucide : mur haut d'un couloir (0,2), pilier
    (0,3), mur avant en ruine (0,45). Les murs du fond de sa propre salle ne passent jamais devant lui, même
    collé contre."""
    ruin = page.evaluate("""(() => { const f = __essai.floor, free = (x, y) => !__essai.blocked(x, y);
        const low = __essai.placed.front.find(p => !p.flip && free(p.gx, p.gy) && f.rooms.some(r => p.gx >= r.x && p.gx < r.x + r.w && p.gy === r.y + r.h - 1));
        return low && [low.gx, low.gy + 0.25]; })()""")
    # Case cachée par le mur haut d'un couloir qui part vers l'avant.
    hidden = page.evaluate("""(() => { const w = __essai.placed.back.find(p => p.kind === 'wall' && p.flip
        && !__essai.blocked(p.gx - 1, p.gy - 1) && !__essai.blocked(p.gx, p.gy - 1)); return w && [w.gx - 1, w.gy - 1, w.gx, w.gy]; })()""")
    cases = [(ruin, "front", 0.45, "derrière un mur avant en ruine"),
             (hidden and hidden[:2], "back", 0.2, "derrière le mur haut d'un couloir"), (None, "inside", 0.3, "derrière un pilier")]
    for pos, group, bound, label in cases:
        if group == "inside":           # la graine 1 n'a pas de pilier
            page.goto(page.url.replace("graine=1", "graine=3"))
            page.reload()
            page.wait_for_function("window.__essai && window.__essai.ready", timeout=20000)
            pos = page.evaluate("""(() => { const p = __essai.floor.props.find(p => p.name === 'pilier' && !__essai.blocked(p.gx, p.gy - 1));
                return p && [p.gx, p.gy - 0.42]; })()""")
        if hidden and group == "back":  # le couloir a été vu avant (sinon son mur n'est pas dessiné)
            page.evaluate(f"window.__essai.teleport({hidden[2]}, {hidden[3]})")
            page.wait_for_timeout(200)
        check(pos is not None, f"héros {label} : un tel endroit existe", failures)
        if pos is None:
            continue
        page.evaluate(f"window.__essai.teleport({pos[0]}, {pos[1]})")
        page.wait_for_timeout(700)
        occ = page.evaluate("window.__essai.occluders")
        over = [o["opacity"] for o in occ if o["group"] == group]
        check(over and max(over) <= bound + 0.001, f"héros {label} : opacité ≤ {bound}, le décor devant lui est translucide ({occ})", failures)
        shot(f"10-{group}-translucide")
    for room in page.evaluate("window.__essai.floor.rooms"):
        x, y, w, h = (room[k] for k in "xywh")
        for gx, gy in ((x - 0.29, y - 0.29), (x + w - 1.2, y - 0.29), (x - 0.29, y + h - 1.2)):
            page.evaluate(f"window.__essai.teleport({gx}, {gy})")
            page.wait_for_timeout(120)
            occ = [o for o in page.evaluate("window.__essai.occluders") if o["group"] == "back"
                   and x <= o["gx"] < x + w and y <= o["gy"] < y + h]
            check(not occ, f"héros contre le fond en ({gx:.2f}, {gy:.2f}) : aucun mur de sa salle devant lui ({occ})", failures)
    page.evaluate("__essai.teleport(__essai.floor.start.gx, __essai.floor.start.gy)")
    page.wait_for_timeout(600)


def check_memory(page, layers: list, failures: list) -> None:
    """R32 : textures ≤ 4096, aucun redimensionnement, tenue la plus lourde sous le budget, seuls les
    calques portés en mémoire, pièce envoyée au GPU avant son premier affichage."""
    sent = page.evaluate("window.__envois")
    side = max(max(e["w"], e["h"]) for e in sent)
    check(side <= MAX_TEXTURE, f"envois au GPU ≤ {MAX_TEXTURE} px de côté (plus grand : {side})", failures)
    # Tenue la plus lourde : par emplacement, la pièce à l'atlas le plus grand.
    sizes = page.evaluate("""Promise.all(window.__essai.hero.items.map(async n => {
        const m = await (await fetch(`../assets/hero/${n}.json`)).json(); return [n, m.atlas[0] * m.atlas[1]]; }))""")
    best = {}
    for name, area in sizes:
        slot = name.split("_")[0]
        if slot not in best or area > best[slot][1]:
            best[slot] = (name, area)
    heaviest = [n for n, _ in best.values()]
    before = page.evaluate("window.__essai.gpu")
    page.evaluate(f"window.__essai.setWorn({heaviest})")
    gpu = page.evaluate("window.__essai.gpu")
    debug = page.evaluate("document.getElementById('debug').textContent")
    mb = gpu["bytes"] / 2 ** 20
    check(mb < GPU_BUDGET_MB, f"tenue la plus lourde {heaviest} : textures {mb:.1f} Mo < {GPU_BUDGET_MB} Mo "
          f"(tenue de départ : {before['bytes'] / 2 ** 20:.1f} Mo)", failures)
    check(f"textures {mb:.1f} Mo" in debug, f"mémoire affichée dans la ligne de débogage (« {debug} »)", failures)
    check(sorted(gpu["layers"]) == sorted(["corps", *heaviest]),
          f"seuls le corps et les pièces portées sont chargés ({gpu['layers']})", failures)
    # Changer de pièce : l'ancienne est libérée, la nouvelle envoyée au GPU avant d'être affichée,
    # l'animation ne s'arrête pas.
    other = next((n for n in layers if n != "corps" and n not in heaviest and n.split("_")[0] in best), None)
    if other:
        n0 = page.evaluate("window.__envois.length")
        page.evaluate("window.__dts = []; (function c(t0) { requestAnimationFrame(t => { __dts.push(t - t0); c(t); }); })(performance.now())")
        swapped = [n for n in heaviest if n.split("_")[0] != other.split("_")[0]] + [other]
        page.evaluate(f"window.__essai.setWorn({swapped})")
        page.wait_for_timeout(500)
        new = page.evaluate(f"window.__envois.slice({n0})")
        gpu2 = page.evaluate("window.__essai.gpu")
        dts = page.evaluate("window.__dts")
        replaced = next(n for n in heaviest if n.split("_")[0] == other.split("_")[0])
        check(other in gpu2["layers"] and replaced not in gpu2["layers"],
              f"{other} chargé, {replaced} libéré ({gpu2['layers']})", failures)
        check(len(new) >= 1 and not any(e["inFrame"] for e in new),
              f"{other} envoyé au GPU hors du dessin d'une image, avant d'être affiché "
              f"({len(new)} envoi(s), pendant une image : {[e['inFrame'] for e in new]})", failures)
        print(f"     image la plus longue pendant le changement : {max(dts):.0f} ms")
    page.evaluate("window.__essai.setWorn(window.__essai.hero.items.filter((n, i, a) => a.findIndex(m => m.split('_')[0].replace('hache', 'epee') === n.split('_')[0].replace('hache', 'epee')) === i))")


BATTLE = "window.__essai.battle"


def open_battle(pw, base: str, args, hash_: str, errors: list, size: tuple = (W, H, DPR), setup=lambda page: None):
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome",
                                 args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                                       "--disable-background-networking", "--no-first-run"])
    ctx = browser.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=size[2],
                              is_mobile=True, has_touch=True)
    page = ctx.new_page()
    if args.three:
        page.route(CDN, lambda r: r.fulfill(path=str(args.three), content_type="text/javascript"))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(f"""document.addEventListener('DOMContentLoaded', () => {{
        document.documentElement.style.setProperty('--safe-top', '{SAFE['top']}px');
        document.documentElement.style.setProperty('--safe-bottom', '{SAFE['bottom']}px');
    }});""")
    setup(page)
    page.goto(f"{base}/essai/index.html#{hash_}")
    page.wait_for_function(f"window.__essai && window.__essai.ready && {BATTLE}", timeout=30000)
    return browser, page


def battle_shot(page, args, name: str) -> np.ndarray:
    """Capture (avec l'interface) ; renvoie l'image de jeu seule (couche de combat masquée un instant)."""
    path = args.captures / f"{name}.png"
    page.evaluate("window.__essai.combat.pause()")      # combat figé le temps des deux captures
    page.screenshot(path=str(path))
    print(f"     capture : {path}")
    page.evaluate("document.getElementById('combat').style.visibility = 'hidden'")
    raw = args.captures / f"{name}-jeu.png"
    page.screenshot(path=str(raw))
    page.evaluate("document.getElementById('combat').style.visibility = ''; window.__essai.combat.resume()")
    with Image.open(raw) as im:
        return np.array(im.convert("RGB"))


def sharpness(page, game: np.ndarray, b: dict) -> float:
    """`b` : état du combat à la capture. Part des pixels du monde rendus en blocs uniformes, dans les deux tiers du haut (sans l'interface) : la grille part
    du coin de l'image de jeu, qui dépasse un peu de l'écran."""
    view, tl = page.evaluate("window.__essai.view"), b["topLeft"]
    px = round(view["scale"] * b["zoom"])
    # Coin du premier bloc entier, dans l'écran.
    x, y = ((o - round(v * px)) % px for o, v in ((view["ox"], tl["x"]), (view["oy"], tl["y"])))
    return blocks_uniform(game[y: game.shape[0] * 2 // 3, x:], px)


def interface_top(page) -> float:
    """Haut de l'interface de combat (pixels CSS) : le plus haut des éléments visibles du tiers bas."""
    return page.evaluate("""Math.min(...[...document.querySelectorAll('#combat .c-bas > *')]
        .filter(e => !e.hidden && e.offsetParent !== null).map(e => e.getBoundingClientRect().top))""")


def check_backdrop(page, game: np.ndarray, label: str, failures: list, name: str = "crypte") -> None:
    """Le décor peint de l'étage est à l'écran tel quel (ni éclairé, ni assombri) jusqu'aux bords : l'image de jeu
    au-dessus de l'interface, comparée pixel à pixel au fichier. Les personnages, leurs ombres et le halo des torches le
    recouvrent en partie : les personnages ne comptent pas (leur boîte, élargie de ce qu'ils bougent entre-temps), ni,
    au bord, le halo d'une torche qui s'y trouve."""
    b, view = page.evaluate(BATTLE), page.evaluate("window.__essai.view")
    entry = json.loads((ROOT / "assets/fonds/index.json").read_text())[name]
    with Image.open(ROOT / "assets/fonds" / entry["file"]) as im:
        painted = np.array(im.convert("RGB")).astype(int)
    k, z = view["scale"], round(b["zoom"])
    top = int(interface_top(page) * view["dpr"])
    js, is_ = np.arange(-(view["oy"] // k), (top - view["oy"]) // k), np.arange(-(view["ox"] // k), (game.shape[1] - view["ox"]) // k)
    seen = game[np.ix_(js * k + view["oy"] + k // 2, is_ * k + view["ox"] + k // 2)].astype(int)
    y, x = np.floor(b["topLeft"]["y"] + (js + 0.5) / z).astype(int), np.floor(b["topLeft"]["x"] + (is_ + 0.5) / z).astype(int)
    inside = x.min() >= 0 and x.max() < painted.shape[1] and y.min() >= 0
    check(b["backdrop"] == name and inside, f"{label} : décor « {name} » ({b['backdrop']}), aucun bord de l'image dans la fenêtre "
          f"(colonnes {x.min()} à {x.max()} sur {painted.shape[1]}, rangées depuis {y.min()})", failures)
    if not inside:
        return
    fill = [int(entry["fill"][i:i + 2], 16) for i in (1, 3, 5)]
    want = np.vstack([painted, np.full((max(0, y.max() + 1 - len(painted)), painted.shape[1], 3), fill)])[np.ix_(y, x)]
    same = np.abs(seen - want).max(axis=2) <= 2
    bare = np.ones_like(same)                      # hors des personnages et de leurs ombres
    for x0, y0, x1, y1 in page.evaluate("Object.values(window.__essai.battleBoxes())"):
        bare[max(0, int(y0) - 10 - js[0]):int(y1) + 10 - js[0], max(0, int(x0) - 12 - is_[0]):int(x1) + 12 - is_[0]] = False
    ring = np.zeros_like(same)
    ring[:, :6] = ring[:, -6:] = ring[0] = True
    for t in entry["torches"]:                     # ce que le halo éclaircit (mesuré : 26 px au plus)
        ring &= np.hypot(x[None, :] + 0.5 - t["x"], (y[:, None] + 0.5 - t["y"]) * 1.25) > 27
    seen_part, edges = same[bare].mean(), same[ring & bare].mean()
    check(bare.mean() >= 0.3 and seen_part >= 0.95 and edges >= 0.97, f"{label} : décor peint à l'écran, pixel pour pixel, jusqu'aux bords "
          f"({seen_part:.0%} du décor à découvert, {bare.mean():.0%} de la vue ; {edges:.1%} des bords)", failures)


def check_wide(page, game: np.ndarray, label: str, failures: list, name: str = "crypte") -> None:
    """Plan large : le décor peint jusqu'aux bords, et le chevalier pas trop sombre à l'écran : au moins 85 % de la
    luminance moyenne des créatures (sur ≈ 2 s ; plus lumineux est permis)."""
    check_backdrop(page, game, label, failures, name)
    # Luminance moyenne sur ≈ 2 s (les poses d'attente des créatures la font varier d'une image à
    # l'autre) ; seul un chevalier trop sombre est une faute.
    page.evaluate("window.__essai.combat.resume()")
    samples = []
    for _ in range(10):
        samples.append(page.evaluate("window.__essai.battleLuminance()"))
        page.wait_for_timeout(200)
    hero = sum(x["hero"] for x in samples) / len(samples)
    foes = [v for x in samples for k, v in x.items() if k != "hero"]
    mean = sum(foes) / len(foes)
    check(hero / mean >= 0.85,
          f"{label} : chevalier {hero:.0f} contre créatures {mean:.0f} de luminance à l'écran, moyenne sur 2 s "
          f"({hero / mean - 1:+.0%}, au moins −15 %)", failures)


# Images de la salle réellement dessinées en 2 s, et plus long temps sans une seule (ms).
PACE = """new Promise(resolve => { const cost = window.__essai.cost, t0 = performance.now(), n0 = cost.frames; let n = n0, last = t0, gap = 0;
    (function look() { const now = performance.now(), over = now - t0 >= 2000;
        if (cost.frames !== n || over) { gap = Math.max(gap, now - last); last = now; n = cost.frames; }
        if (over) resolve({ n: n - n0, gap }); else requestAnimationFrame(look); })(); })"""


def check_battle(pw, base: str, args, failures: list) -> None:
    """Écran de combat (tâche 6)."""
    errors: list = []
    # 1. Goule seule, jeu automatique (gestes parfaits) jusqu'à la victoire.
    browser, page = open_battle(pw, base, args, f"combat=ghoul&auto&tenue={HEAVIEST}", errors)
    wait = lambda cond, t=60000: page.wait_for_function(f"(() => {{ const b = {BATTLE}; return b && ({cond}); }})()", timeout=t)
    wait("b.shot === 'push' && !b.moving && b.clips.hero !== 'run'")
    page.evaluate("window.__essai.combat.pause()")
    b = page.evaluate(BATTLE)
    game = battle_shot(page, args, "c1-poussee")
    sharp, scale = sharpness(page, game, b), page.evaluate("window.__essai.view.scale")
    check(b["zoom"] == 1 and scale == BATTLE_SCALE and sharp == 1.0, f"attaque : caméra en arrière, zoom {b['zoom']}, rendu net ({sharp:.4%} en blocs {scale} × {scale})", failures)
    hero, foe = b["screen"]["hero"], b["screen"]["0"]
    wide = page.evaluate("window.__essai.game.w")
    check(0 < hero["x"] < wide and 0 < foe["x"] < wide, f"attaque : chevalier et goule à l'écran ({hero['x']:.0f}, {foe['x']:.0f})", failures)
    page.wait_for_function(f"(() => {{ const b = {BATTLE}; if (!(b && b.shot === 'final' && !b.moving)) return false; window.__essai.combat.pause(); return true; }})()", timeout=60000, polling=16)
    b = page.evaluate(BATTLE)
    game = battle_shot(page, args, "c2-coup-final")
    zoom, sharp = b["zoom"], sharpness(page, game, b)
    check(abs(zoom * BATTLE_SCALE - 8) < 1e-6 and sharp == 1.0, f"coup final : gros plan au zoom {zoom:.2f}, rendu net ({sharp:.4%})", failures)
    wait("b.clips.hero === 'parry' && b.effects.particles > 20", 90000)
    page.evaluate("window.__essai.combat.pause()")
    b = page.evaluate(BATTLE)
    battle_shot(page, args, "c3-parade-parfaite")
    check(b["effects"]["particles"] > 20, f"parade parfaite : étincelles ({b['effects']['particles']} pixels)", failures)
    page.wait_for_function("window.__essai.battleResult", timeout=120000)
    r = page.evaluate("window.__essai.battleResult")
    check(r["won"] and r["perfects"] > 0 and r["xp"] > 0, f"combat goule en jeu automatique gagné ({r})", failures)
    page.wait_for_timeout(300)
    check(page.evaluate("document.getElementById('combat').hidden && !document.getElementById('ui').hidden"),
          "fin du combat : la couche de combat se ferme, l'interface de la salle revient", failures)
    browser.close()

    # 2. Groupe de 3, joué à la main : plan large, marque de cible, boutons, visée au toucher, pause.
    browser, page = open_battle(pw, base, args, f"combat=ghoul,skeleton,ghoul&tenue={HEAVIEST}", errors)
    wait = lambda cond, t=60000: page.wait_for_function(f"(() => {{ const b = {BATTLE}; return b && ({cond}); }})()", timeout=t)
    wait("b.mode === 'choose' && b.shot === 'wide' && !b.moving")
    page.wait_for_timeout(200)
    page.evaluate("window.__essai.combat.pause()")
    full = battle_shot(page, args, "c0-large-groupe-de-3")   # image de jeu seule
    check_wide(page, full, "plan large, groupe de 3", failures)
    b = page.evaluate(BATTLE)
    view = page.evaluate("window.__essai.view")
    sharp = sharpness(page, full, b)
    check(b["zoom"] == 1 and sharp == 1.0, f"plan large : zoom {b['zoom']}, rendu net ({sharp:.4%})", failures)
    stage = [b["screen"][k] for k in ("hero", "0", "1", "2")]
    size, low = page.evaluate("window.__essai.game"), (interface_top(page) * DPR - view["oy"]) / view["scale"]
    check(all(0 <= p["x"] <= size["w"] and 0 <= p["y"] <= low for p in stage),
          f"plan large : chevalier et 3 monstres à l'écran, au-dessus de l'interface ({[(round(p['x']), round(p['y'])) for p in stage]})", failures)
    check(b["effects"]["marker"], "groupe : la créature visée est marquée", failures)
    gpu = b["gpu"]
    check(gpu["bytes"] / 2 ** 20 < GPU_BUDGET_MB and gpu["maxSide"] <= MAX_TEXTURE,
          f"mémoire du combat (tenue + 3 monstres + décor) : {gpu['bytes'] / 2 ** 20:.1f} Mo < {GPU_BUDGET_MB}, côté max {gpu['maxSide']}", failures)
    buttons = page.evaluate("""[...document.querySelectorAll('#combat .c-actions button')].map(b => {
        const r = b.getBoundingClientRect(); return {t: b.dataset.act, w: r.width, h: r.height, y: r.y, x: r.x}; })""")
    third = SAFE["top"] + (H - SAFE["top"] - SAFE["bottom"]) * 2 / 3
    check(len(buttons) >= 3 and all(x["w"] >= 44 and x["h"] >= 44 and x["y"] >= third - 0.5 for x in buttons),
          f"boutons d'action ≥ 44 px dans le tiers bas ({[(x['t'], round(x['w']), round(x['h']), round(x['y'])) for x in buttons]})", failures)
    cost = page.evaluate("document.querySelector('#combat [data-act=heavy] .cout')?.children.length")
    check(cost == 2, f"Coup lourd : coût de 2 souffles affiché ({cost})", failures)
    cdp = page.context.new_cdp_session(page)
    touch = lambda kind, pts: cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": pts})

    def tap(x, y):
        touch("touchStart", [{"x": x, "y": y, "id": 1}])
        page.wait_for_timeout(40)
        touch("touchEnd", [])
        page.wait_for_timeout(120)
    # Toucher le monstre 1 le vise (position du sprite, en pixels CSS : un peu au-dessus des pieds).
    p1 = b["screen"]["1"]
    to_css = lambda gx, gy: ((gx * view["scale"] + view["ox"]) / DPR, (gy * view["scale"] + view["oy"]) / DPR)
    tap(*to_css(p1["x"], p1["y"] - 40))
    cur = page.evaluate(f"{BATTLE}.cur")
    check(cur == 1, f"toucher un monstre le vise (cible {cur})", failures)
    battle_shot(page, args, "c0b-cible-squelette")
    # Arrière-plan : pause, puis reprise.
    page.evaluate("Object.defineProperty(document, 'hidden', {value: true, configurable: true}); document.dispatchEvent(new Event('visibilitychange'))")
    paused = page.evaluate("window.__essai.combat.paused")
    page.evaluate("Object.defineProperty(document, 'hidden', {value: false, configurable: true}); document.dispatchEvent(new Event('visibilitychange'))")
    check(paused and not page.evaluate("window.__essai.combat.paused"), "page en arrière-plan : le combat se met en pause, puis reprend", failures)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))")
    paused = page.evaluate("window.__essai.combat.paused")
    page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
    check(paused and not page.evaluate("window.__essai.combat.paused"), "pagehide : le combat se met en pause ; pageshow : il reprend", failures)
    # « Frapper » tenu 1,2 s : une seule action (le click du relâcher est ignoré), et ce n'est pas un geste.
    page.evaluate("""(() => { const c = window.__essai.combat, act = c.act.bind(c);
        window.__acts = []; c.act = id => { window.__acts.push(id); return act(id); }; })()""")
    fr = next(x for x in buttons if x["t"] == "light")
    touch("touchStart", [{"x": fr["x"] + fr["w"] / 2, "y": fr["y"] + fr["h"] / 2, "id": 1}])
    page.wait_for_timeout(1200)
    touch("touchEnd", [])
    page.wait_for_timeout(200)
    acts = page.evaluate("window.__acts")
    check(acts == ["light"], f"« Frapper » tenu 1,2 s : une seule action ({acts})", failures)
    after = page.evaluate(BATTLE)
    check(after["mode"] == "battle" and (after["cue"] is None or after["cue"]["res"] is None),
          f"toucher « Frapper » : attaque lancée, aucun geste jugé ({after['mode']}, {after['cue'] and after['cue']['res']})", failures)
    # Le premier geste au bon moment (un toucher au centre de l'écran) est jugé parfait ou bien.
    wait("b.cue && !b.cue.res && b.cue.t >= b.cue.T - 0.02", 30000)
    g = page.evaluate(f"{BATTLE}.cue.g")
    if g == "tap":
        tap(W / 2, H * 0.45)
    else:
        dx, dy = {"left": (-60, 0), "right": (60, 0), "up": (0, -60), "down": (0, 60)}[g]
        touch("touchStart", [{"x": W / 2, "y": H * 0.5, "id": 1}])
        for i in range(1, 4):
            touch("touchMove", [{"x": W / 2 + dx * i / 3, "y": H * 0.5 + dy * i / 3, "id": 1}])
        touch("touchEnd", [])
    page.wait_for_function("document.querySelector('#combat .c-seq > span')?.className !== 'cur'", timeout=10000)
    res = page.evaluate("document.querySelector('#combat .c-seq > span').className")
    check(res in ("perfect", "good"), f"premier geste au doigt, au bon moment ({g}) : jugé {res}", failures)
    browser.close()

    # 3. Goule seule, plan large.
    browser, page = open_battle(pw, base, args, f"combat=ghoul&tenue={HEAVIEST}", errors)
    page.wait_for_function(f"(() => {{ const b = {BATTLE}; return b && b.mode === 'choose' && b.shot === 'wide' && !b.moving; }})()", timeout=60000)
    page.wait_for_timeout(200)
    page.evaluate("window.__essai.combat.pause()")
    b = page.evaluate(BATTLE)
    zoom = b["zoom"]
    full = battle_shot(page, args, "c0c-large-goule")
    check(zoom == 1 and sharpness(page, full, b) == 1.0,
          f"plan large, goule seule : zoom {zoom}, rendu net", failures)
    check_wide(page, full, "plan large, goule seule", failures)
    browser.close()

    # 4. Échec de la mise en place d'un combat (ici : statistiques illisibles, après les chargements) :
    # rien ne reste sur le GPU, la couche se referme, la salle reprend, un combat suivant s'ouvre.
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome",
                                 args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run"])
    page = browser.new_context(viewport={"width": W, "height": H}, device_scale_factor=DPR, is_mobile=True,
                               has_touch=True).new_page()
    if args.three:
        page.route(CDN, lambda r: r.fulfill(path=str(args.three), content_type="text/javascript"))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{base}/essai/index.html#sans-monstre&graine=1&tenue={HEAVIEST}")
    page.wait_for_function("window.__essai && window.__essai.ready", timeout=30000)
    page.wait_for_timeout(500)
    calm = page.evaluate(PACE)
    before = page.evaluate("window.__essai.gpuTextures")
    failed = page.evaluate("""window.__essai.openBattle({ foes: ['ghoul'],
        hero: { get stats() { throw new Error('échec simulé'); } } }).then(() => 'ouvert', e => e.message)""")
    page.wait_for_timeout(300)
    state = page.evaluate("""({ battle: window.__essai.battle, gpu: window.__essai.gpuTextures,
        layer: document.getElementById('combat').hidden, ui: !document.getElementById('ui').hidden })""")
    # La salle s'anime comme avant l'échec, quelle que soit la machine : au moins la moitié de sa cadence, sans arrêt d'1 s.
    pace = page.evaluate(PACE)
    moving = calm["n"] > 0 and pace["n"] >= calm["n"] / 2 and pace["gap"] <= 1000
    check(failed == "échec simulé" and state["battle"] is None and state["layer"] and state["ui"] and moving
          and state["gpu"] == before,
          f"échec de la mise en place : rejeté ({failed}), couche fermée, salle reprise "
          f"({calm['n']} → {pace['n']} images en 2 s, plus long arrêt {pace['gap']:.0f} ms), textures GPU {before} → {state['gpu']}", failures)
    # Une pièce de la tenue ne se charge pas pendant qu'une autre est encore en route : celle qui arrive
    # après l'échec n'est ni ajoutée ni envoyée au GPU. (Pièces non portées : celles qui le sont ont été chargées d'avance.)
    page.evaluate("""(() => { const f = window.fetch; window.__fetch = f;
        window.fetch = (u, o) => String(u).includes('hero-combat/plastron_templier.json') ? new Promise(r => setTimeout(r, 1500)).then(() => f(u, o))
          : String(u).includes('hero-combat/casque_2.json') ? Promise.reject(new Error('casque introuvable')) : f(u, o); })()""")
    failed = page.evaluate("""window.__essai.openBattle({ foes: ['ghoul'], worn: ['casque_2', 'plastron_templier'] })
        .then(() => 'ouvert', e => e.message)""")
    page.wait_for_timeout(2500)
    leaked = page.evaluate("window.__essai.gpuTextures")
    page.evaluate("window.fetch = window.__fetch")
    check(failed == "casque introuvable" and leaked == before and page.evaluate("window.__essai.battle") is None,
          f"pièce de tenue introuvable pendant qu'une autre charge : rejeté ({failed}), textures GPU {before} → {leaked}", failures)
    page.evaluate("void window.__essai.openBattle({ foes: ['ghoul'] })")   # sans attendre la fin du combat
    page.wait_for_function(f"(() => {{ const b = {BATTLE}; return b && b.mode === 'choose'; }})()", timeout=60000)
    check(True, "après un échec, un combat suivant s'ouvre", failures)
    # Rien ne fuit d'un combat à l'autre : géométries et textures GPU stables après 2 combats de plus.
    closed = "window.__essai.battle === null && !document.getElementById('ui').hidden"
    page.evaluate("window.__essai.combat.finish(true)")
    page.wait_for_function(closed, timeout=10000)
    page.wait_for_timeout(300)
    base_mem = page.evaluate("[window.__essai.gpuGeometries, window.__essai.gpuTextures]")
    seen = []
    for foes in (["ghoul", "skeleton"], ["jailer"]):
        page.evaluate(f"void window.__essai.openBattle({{ foes: {foes} }})")
        page.wait_for_function(f"(() => {{ const b = {BATTLE}; return b && b.mode === 'choose'; }})()", timeout=60000)
        page.evaluate("window.__essai.combat.finish(true)")
        page.wait_for_function(closed, timeout=10000)
        page.wait_for_timeout(300)
        seen.append(page.evaluate("[window.__essai.gpuGeometries, window.__essai.gpuTextures]"))
    check(all(m == base_mem for m in seen),
          f"2 combats de plus : géométries et textures GPU stables ({base_mem} → {seen}, [géométries, textures])", failures)
    # Contexte WebGL perdu : bandeau « Toucher pour recharger » ; le toucher recharge la page.
    page.evaluate("document.getElementById('jeu').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
    page.wait_for_function("!document.getElementById('recharger').hidden", timeout=5000)
    banner = page.evaluate("(() => { const b = document.getElementById('recharger'); return !b.hidden && getComputedStyle(b).display !== 'none' && b.textContent; })()")
    check(bool(banner) and "Toucher pour recharger" in banner, f"contexte WebGL perdu : bandeau affiché ({banner!r})", failures)
    page.evaluate("window.__avant = true")
    page.click("#recharger")
    page.wait_for_function("!window.__avant && window.__essai && window.__essai.ready", timeout=30000)
    check(page.evaluate("document.getElementById('recharger').hidden"), "toucher le bandeau recharge la page (bandeau caché, salle prête)", failures)
    browser.close()
    check(not errors, f"combat : aucune erreur console ({errors})", failures)


def check_backdrops(pw, base: str, args, failures: list) -> None:
    """Décor de chaque étage, tailles d'écran, gardiens entiers ; décor demandé d'avance, en retard ou perdu."""
    choose = f"(() => {{ const b = {BATTLE}; return b && b.mode === 'choose' && !b.moving; }})()"
    # Étage et gardien ; écrans de 360 × 640 à 440 × 956, iPhone SE, iPhone aux barres du navigateur affichées
    # (430 × 739, 393 × 659), et la plus courte (440 × 640 à 2,625 : 231 × 336 px de jeu).
    for hash_, size, name in (("combat=ghoul,skeleton,ghoul&etage=1", (360, 640, 3), "geoles"),
                              ("combat=jailer&etage=1", (440, 956, 3), "geoles"),
                              ("combat=king&etage=2", (360, 780, 3), "trone"),
                              ("combat=king&etage=2", (440, 956, 3), "trone"),
                              ("combat=ghoul,skeleton,ghoul", (375, 667, 2), "crypte"),
                              ("combat=king&etage=2", (430, 739, 3), "trone"),
                              ("combat=ghoul,skeleton,ghoul&etage=1", (430, 739, 3), "geoles"),
                              ("combat=ghoul,skeleton,ghoul", (393, 659, 3), "crypte"),
                              ("combat=king&etage=2", (393, 659, 3), "trone"),
                              ("combat=king&etage=2", (440, 640, 2.625), "trone")):
        errors: list = []
        browser, page = open_battle(pw, base, args, f"{hash_}&tenue={HEAVIEST}", errors, size)
        # Entrée : la caméra se rapproche du gardien qui crie, reste en arrière pour les autres monstres.
        entry = page.wait_for_function(f"(() => {{ const b = {BATTLE}; return b && b.clips[0] === 'scream' && !b.moving && [b.shot, b.zoom]; }})()", timeout=60000, polling=16).json_value()
        label = f"{hash_.split('&')[0]}, {size[0]} × {size[1]}"
        if "," in hash_:                               # « Touche une créature… » : à côté de la barre, sur aucune tête
            page.wait_for_function("!document.querySelector('#combat .c-toast').hidden", timeout=60000, polling=16)
            toast = page.evaluate("(() => { const r = document.querySelector('#combat .c-toast').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()")
            page.wait_for_function(f"!{BATTLE}.moving", timeout=20000)
            v, seen = page.evaluate("window.__essai.view"), page.evaluate("window.__essai.battleBoxes()")
            css = [[(q * v["scale"] + o) / v["dpr"] for q, o in zip(r, (v["ox"], v["oy"]) * 2)] for r in seen.values()]
            over = [r for r in css if r[0] < toast[2] and r[2] > toast[0] and r[1] < toast[3] and r[3] > toast[1]]
            check(not over and toast[0] >= 0 and toast[2] <= size[0], f"{label} : le message ne couvre personne ({[round(q) for q in toast]})", failures)
        page.wait_for_function(choose, timeout=60000)
        page.wait_for_timeout(200)
        game = battle_shot(page, args, f"c4-{name}-{size[0]}x{size[1]}")
        check_wide(page, game, label, failures, name)
        # Personnages entiers, sous la barre de vie et au-dessus de l'interface (boîte de leurs pixels à l'écran).
        view, boxes = page.evaluate("window.__essai.view"), page.evaluate("window.__essai.battleBoxes()")
        bar = page.evaluate("document.querySelector('#combat .c-ennemi').getBoundingClientRect().bottom") * view["dpr"]
        k, low = view["scale"], interface_top(page) * view["dpr"]
        box = [[v * k + o for v, o in zip(r, (view["ox"], view["oy"], view["ox"], view["oy"]))] for r in boxes.values()]
        check(all(x0 >= 0 and x1 <= size[0] * size[2] and y0 >= bar and y1 <= low for x0, y0, x1, y1 in box),
              f"{label} : personnages entiers, entre la barre de vie ({bar:.0f}) et l'interface ({low:.0f}) "
              f"({[[round(v) for v in r] for r in box]})", failures)
        rects = page.evaluate("""[...document.querySelectorAll('#combat .c-actions button, #combat .c-heros, #combat .c-haut')]
            .map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); })""")
        check(len(rects) == 5 and all(a >= 0 and t >= 0 and c <= size[0] and d <= size[1] for a, t, c, d in rects),
              f"{label} : commandes et barres entières à l'écran ({rects})", failures)
        clear = page.evaluate("""[...document.querySelectorAll('#combat .c-actions button')].every(b => {
            const r = document.createRange(), c = b.querySelector('.cout'); r.selectNodeContents(b.firstChild);
            return r.getClientRects().length === 1 && b.querySelector('small').getClientRects()[0].height < 16
                && (!c || c.getBoundingClientRect().bottom <= r.getBoundingClientRect().top + 3); })""")
        check(clear, f"{label} : boutons sur une ligne, coût en souffle hors du nom", failures)
        guard = "jailer" in hash_ or "king" in hash_
        check(entry[0] == ("scream" if guard else "wide"), f"{label} : cri d'entrée {'en gros plan' if guard else 'vu de loin'} ({entry})", failures)
        check(not errors, f"{label} : aucune erreur console ({errors})", failures)
        browser.close()

    check_skill_buttons(pw, base, args, failures)

    # Demandé d'avance, une fois l'étage affiché : le combat ne le redemande pas. (L'image du camp part dès le lancement.)
    asked: list = []
    errors = []
    browser, page, _ = new_page(pw, args, errors)
    page.on("request", lambda r: "/fonds/" in r.url and "/fonds/camp." not in r.url and asked.append(r.url.split("/")[-1]))
    page.goto(f"{base}/essai/index.html#sans-monstre&etage=1")
    page.wait_for_function(READY, timeout=30000)
    page.wait_for_timeout(1500)
    before = list(asked)
    shown = page.evaluate("""(() => { const all = part => performance.getEntriesByType('resource').filter(e => e.name.includes(part));
        return Math.min(...all('/fonds/').filter(e => !e.name.includes('/fonds/camp.')).map(e => e.startTime)) > Math.max(...all('/decor/').map(e => e.responseEnd)); })()""")
    page.evaluate("void window.__essai.openBattle({ foes: ['ghoul'], floorIndex: 1 })")
    page.wait_for_function(f"!!{BATTLE}", timeout=30000)
    check(before == ["index.json", "geoles.png"] and asked == before and shown and page.evaluate(f"{BATTLE}.backdrop") == "geoles",
          f"décor de l'étage demandé d'avance, après son affichage ({before}) ; rien de plus au combat ({asked[len(before):]})", failures)
    check(not errors, f"décor d'avance : aucune erreur console ({errors})", failures)
    browser.close()

    # Aller et retour sur un écran où l'étage et le combat n'ont pas le même facteur : chacun retrouve le sien.
    browser, page = open_battle(pw, base, args, "combat=ghoul&sans-monstre&graine=1", [], (430, 739, 3))
    page.wait_for_function(choose, timeout=60000)
    during = page.evaluate("[window.__essai.view.scale, window.__essai.game.w, window.__essai.game.h]")
    page.evaluate("window.__essai.combat.finish(true)")
    page.wait_for_function(f"{BATTLE} === null", timeout=20000)
    page.wait_for_timeout(700)
    after = page.evaluate("[window.__essai.view.scale, window.__essai.game.w, window.__essai.game.h]")
    page.screenshot(path=str(args.captures / "c6-etage-430x739.png"))
    h = page.evaluate("window.__essai.heroOnScreen()")
    check(during == [6, 215, 370] and after == [2, 645, 1109] and abs(h["x"] - 645 * 0.5) < 3 and abs(h["y"] - 1109 * 0.42) < 3,
          f"430 × 739 : combat au facteur 6, étage rendu au sien, chevalier à sa place ([facteur, largeur, hauteur] {during} → {after}, {h})", failures)
    browser.close()

    # Perdu en route la première fois : redemandé dès qu'un monstre poursuit le chevalier, avant le combat.
    tries: list = []
    browser, page, touch = new_page(pw, args, [])
    page.route("**/fonds/crypte.png", lambda r: (tries.append(r), r.abort() if len(tries) == 1 else r.continue_()))
    page.goto(f"{base}/essai/index.html#graine=11&auto&lent=4")
    page.wait_for_function(READY, timeout=30000)
    page.wait_for_timeout(1500)
    first = len(tries)
    stand_near(page, 0)
    walk_into(page, touch, 0, failures, "décor perdu en route")
    again = len(tries)
    page.wait_for_function(f"!!{BATTLE}", timeout=60000)
    page.wait_for_timeout(500)
    check(first == 1 and again == 2 and len(tries) == 2 and page.evaluate(f"{BATTLE}.backdrop") == "crypte",
          f"décor perdu en route : redemandé avant le combat ({first} puis {again} requêtes, {len(tries)} en tout)", failures)
    browser.close()

    # En retard : le combat s'ouvre sans lui, sur un fond uni ; il se montre en arrivant. Perdu : le combat se joue.
    held: list = []
    browser, page = open_battle(pw, base, args, "combat=ghoul", [], setup=lambda p: p.route("**/fonds/crypte.png", lambda r: held.append(r)))
    page.wait_for_function(choose, timeout=60000)
    game = battle_shot(page, args, "c5-decor-en-retard").reshape(-1, 3)
    plain = float((game == [13, 8, 10]).all(axis=1).mean())
    late = page.evaluate(f"{BATTLE}.backdrop")
    for r in held:
        r.continue_()
    page.wait_for_function(f"{BATTLE}.backdrop === 'crypte'", timeout=10000)
    page.wait_for_timeout(300)
    check(late is None and plain > 0.85, f"décor en retard : combat ouvert sur un fond uni ({plain:.0%} de l'écran)", failures)
    check_backdrop(page, battle_shot(page, args, "c5b-decor-arrive"), "décor arrivé en cours de combat", failures)
    browser.close()
    for lost in ("crypte.png", "index.json"):
        browser, page = open_battle(pw, base, args, "combat=ghoul&auto", [], setup=lambda p, lost=lost: p.route(f"**/fonds/{lost}", lambda r: r.abort()))
        page.wait_for_function("window.__essai.battleResult", timeout=120000)
        check(page.evaluate("window.__essai.battleResult.won"), f"{lost} perdu : le combat se joue jusqu'au bout", failures)
        browser.close()


# Mémoire GPU réelle : octets des textures vivantes (niveau 0, RGBA 8 bits), relevés à chaque envoi et
# libération dans WebGL ; `peak` = le plus haut depuis sa remise à zéro.
MEM_PROBE = """
window.__mem = { live: 0, peak: 0, log: [], uploads: [] };
(() => {
  const P = WebGL2RenderingContext.prototype, sizes = new Map(), bound = new Map();
  let unit = 0;
  const set = (tex, bytes) => {
    if (!tex) return;
    __mem.live += bytes - (sizes.get(tex) ?? 0);
    sizes.set(tex, bytes);
    __mem.peak = Math.max(__mem.peak, __mem.live);
    __mem.log.push({ bytes, battle: !!window.__essai?.combat });   // envoi pendant un combat ouvert ?
  };
  const at = P.activeTexture; P.activeTexture = function (u) { unit = u; return at.call(this, u); };
  const bt = P.bindTexture; P.bindTexture = function (t, tex) { if (t === this.TEXTURE_2D) bound.set(unit, tex); return bt.call(this, t, tex); };
  const ti = P.texImage2D; P.texImage2D = function (...a) {
    if (a[0] === this.TEXTURE_2D && a[1] === 0) {
      let w = a[3], h = a[4];
      if (a.length === 6) { const s = a[5]; w = s.naturalWidth || s.width; h = s.naturalHeight || s.height; }
      set(bound.get(unit), w * h * 4);
    }
    return ti.apply(this, a);
  };
  const ts = P.texStorage2D; P.texStorage2D = function (t, levels, f, w, h) {
    if (t === this.TEXTURE_2D) set(bound.get(unit), w * h * 4);
    return ts.call(this, t, levels, f, w, h);
  };
  // Durée des envois de bandes de planches de monstres (la page est figée pendant ce temps).
  const sub = P.texSubImage2D; P.texSubImage2D = function (...a) {
    const t = performance.now(), r = sub.apply(this, a);
    if (a.at(-1) instanceof ImageBitmap) __mem.uploads.push({ bytes: a[4] * a[5] * 4, ms: performance.now() - t });
    return r;
  };
  const dt = P.deleteTexture; P.deleteTexture = function (tex) {
    __mem.live -= sizes.get(tex) ?? 0; sizes.delete(tex); return dt.call(this, tex);
  };
})();
"""
# Son : contextes audio créés (et par quel évènement), reprises, oscillateurs (tambours de combat).
AUDIO_PROBE = """
window.__audio = { made: 0, by: [], resumes: 0, osc: 0, drums: [] };
(() => {
  const A = window.AudioContext || window.webkitAudioContext;
  if (!A) return;
  const P = A.prototype;
  const r = P.resume; P.resume = function () { __audio.resumes++; return r.call(this); };
  const o = P.createOscillator; P.createOscillator = function () {
    __audio.osc++;
    const node = o.call(this), set = node.frequency.setValueAtTime;
    // Coup grave de tambour (70 Hz) : heure du battement, dans la page.
    node.frequency.setValueAtTime = function (f, t) { if (f === 70) __audio.drums.push(Math.round(performance.now())); return set.call(this, f, t); };
    return node;
  };
  window.AudioContext = class extends A {
    constructor(...a) { super(...a); __audio.made++; __audio.by.push(window.event?.type ?? null); }
  };
})();
"""
DARK = (3, 3, 11)        # volet : couleur la plus sombre de la palette
WHITE = (250, 244, 222)  # flash : la plus claire


# Boutons d'action : boîte, et ce qui y est écrit ou posé (pixels CSS).
SKILL_BUTTONS = """[...document.querySelectorAll('#combat .c-actions button')].map(b => {
    const box = r => [r.left, r.top, r.right, r.bottom], text = document.createRange(), cost = b.querySelector('.cout');
    text.selectNodeContents(b.firstChild);
    return { id: b.dataset.act, box: box(b.getBoundingClientRect()), name: box(text.getBoundingClientRect()), lines: text.getClientRects().length,
        font: parseFloat(getComputedStyle(b).fontSize), cost: cost && box(cost.getBoundingClientRect()), cut: b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight }; })"""


def check_skill_buttons(pw, base: str, args, failures: list) -> None:
    """Compétences actives (une, deux, trois) : sur tout écran, pour chaque style d'arme, face à un gardien ou à un groupe,
    l'interface ne couvre personne ; boutons touchables, noms lisibles. Un seul combat par style et par groupe : l'écran
    et les compétences changent pendant le choix."""
    # Encoche et barre d'accueil dès 659 de haut, comme dans camera.test.js : plus court, l'écran n'en a pas.
    sizes = ((360, 640, 3), (375, 667, 2), (393, 659, 3), (412, 732, 2.625), (440, 640, 2.625), (360, 819, 3), (420, 820, 3), (393, 852, 3), (430, 932, 3))
    sets = (["tourbillon"], ["bouclier"], ["tourbillon", "sang"], ["tourbillon", "sang", "bouclier"])
    for weapon in ("epee_1,bouclier_1", "epee_longue", "hache_double"):
        for foes, floor in (("king", 2), ("jailer", 1), ("ghoul,skeleton,ghoul", 0)):
            errors: list = []
            browser, page = open_battle(pw, base, args, f"combat={foes}&etage={floor}&tenue=casque_1,plastron_2,{weapon}", errors)
            page.wait_for_function(f"(() => {{ const b = {BATTLE}; return b && b.mode === 'choose' && !b.moving; }})()", timeout=60000)
            cdp, bad, seen = page.context.new_cdp_session(page), [], 0
            for w, h, dpr in sizes:
                cdp.send("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": dpr, "mobile": True})
                page.evaluate("""([top, bottom]) => { const s = document.documentElement.style;
                    s.setProperty('--safe-top', `${top}px`); s.setProperty('--safe-bottom', `${bottom}px`); dispatchEvent(new Event('resize')); }""",
                              [SAFE["top"], SAFE["bottom"]] if h >= 659 else [0, 0])
                page.wait_for_function(f"innerWidth === {w} && innerHeight === {h} && window.__essai.view.dpr === {dpr}", timeout=10000)
                for skills in sets:
                    offered = [s for s in skills if s != "bouclier" or "bouclier_1" in weapon]
                    if not offered:
                        continue
                    page.evaluate("s => { const c = window.__essai.combat; c.skills = s; c.s.breath = 4; c.choose(); }", dict.fromkeys(skills, 1))
                    page.wait_for_function(f"!{BATTLE}.moving", timeout=10000)
                    page.wait_for_timeout(120)
                    v, boxes, buttons = page.evaluate(f"[window.__essai.view, window.__essai.battleBoxes(), {SKILL_BUTTONS}]")
                    bar, low = page.evaluate("document.querySelector('#combat .c-ennemi').getBoundingClientRect().bottom"), interface_top(page)
                    who = [[(q * v["scale"] + o) / v["dpr"] for q, o in zip(r, (v["ox"], v["oy"]) * 2)] for r in boxes.values()]
                    name, seen = f"{w} × {h}, {len(offered)} ({offered[-1]})", seen + 1
                    if [b["id"] for b in buttons] != ["light", "heavy", "guard", *offered]:
                        bad.append(f"{name} : boutons {[b['id'] for b in buttons]}")
                    if min(r[1] for r in who) < bar or max(r[3] for r in who) > low:
                        bad.append(f"{name} : têtes à {min(r[1] for r in who):.0f} (barre {bar:.0f}), pieds à {max(r[3] for r in who):.0f} (interface {low:.0f})")
                    for i, b in enumerate(buttons):
                        (x0, y0, x1, y1), (n0, m0, n1, m1) = b["box"], b["name"]
                        if x1 - x0 < 44 or y1 - y0 < 44 or x0 < 5.5 or x1 > w - 5.5 or y1 > h or any(
                                x0 < o[2] and x1 > o[0] and y0 < o[3] and y1 > o[1] for o in (q["box"] for q in buttons[:i])):
                            bad.append(f"{name} : bouton {b['id']} en {[round(q, 1) for q in b['box']]}")
                        if b["cut"] or b["lines"] > 2 or b["font"] < 11.5 or n0 < x0 + 3 or n1 > x1 - 3 or m1 > y1 - 3 or (b["cost"] and b["cost"][3] > m0 + 3):
                            bad.append(f"{name} : nom de {b['id']} mal écrit ({b})")
                    if len(skills) == 3:
                        # Par CDP : `page.screenshot` remettrait la taille d'écran de départ.
                        (args.captures / f"c5-{weapon.split(',')[0]}-{foes.split(',')[0]}-{w}x{h}.png").write_bytes(
                            base64.b64decode(cdp.send("Page.captureScreenshot", {"format": "png"})["data"]))
            check(seen == len(sizes) * (4 if "bouclier_1" in weapon else 3) and not bad and not errors,
                  f"compétences, {weapon}, {foes} : {seen} vues, personne sous l'interface, boutons touchables et lisibles ({len(bad)} : {bad[:4]}, {errors})", failures)
            browser.close()


def new_page(pw, args, errors: list):
    """Page vide d'un téléphone simulé, avec les relevés (mémoire, son)."""
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome",
                                 args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                                       "--disable-background-networking", "--no-first-run"])
    ctx = browser.new_context(viewport={"width": W, "height": H}, device_scale_factor=DPR,
                              is_mobile=True, has_touch=True)
    page = ctx.new_page()
    if args.three:
        page.route(CDN, lambda r: r.fulfill(path=str(args.three), content_type="text/javascript"))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(MEM_PROBE)
    page.add_init_script(AUDIO_PROBE)
    page.add_init_script(f"""document.addEventListener('DOMContentLoaded', () => {{
        document.documentElement.style.setProperty('--safe-top', '{SAFE['top']}px');
        document.documentElement.style.setProperty('--safe-bottom', '{SAFE['bottom']}px');
    }});""")
    cdp = page.context.new_cdp_session(page)
    return browser, page, lambda kind, pts: cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": pts})


READY = "window.__essai && window.__essai.ready"


def open_page(pw, base: str, args, hash_: str, errors: list):
    browser, page, touch = new_page(pw, args, errors)
    page.goto(f"{base}/essai/index.html#{hash_}")
    page.wait_for_function(READY, timeout=30000)
    return browser, page, touch


def snap(page, args, name: str) -> np.ndarray:
    path = args.captures / f"{name}.png"
    page.screenshot(path=str(path))
    print(f"     capture : {path}")
    with Image.open(path) as im:
        return np.array(im.convert("RGB")).astype(int)


def tap_at(page, touch, x: float, y: float) -> None:
    touch("touchStart", [{"x": x, "y": y, "id": 3}])
    page.wait_for_timeout(60)
    touch("touchEnd", [])


def tap_el(page, touch, selector: str) -> None:
    r = page.evaluate(f"(() => {{ const r = document.querySelector({json.dumps(selector)}).getBoundingClientRect();"
                      " return [r.x + r.width / 2, r.y + r.height / 2]; })()")
    tap_at(page, touch, *r)


E = "window.__essai"
MB = 2 ** 20


def foe(page, index: int) -> dict | None:
    """Monstre vivant `index` de l'étage (−1 : le gardien), ou None."""
    return page.evaluate(f"{E}.monsters.find(m => m.index === {index}) ?? null")


def stand_near(page, index: int) -> None:
    """Pose le chevalier dans la salle du monstre `index`, à une case libre hors de sa vue (à plus de 3 cases de
    toute sa ronde) d'où elle tient dans la largeur de l'écran."""
    page.evaluate("""index => { const e = window.__essai, f = e.floor, { patrol } = e.monsters.find(m => m.index === index);
        const [a, b] = [patrol[0], patrol.at(-1)];
        const r = f.rooms.find(r => a.gx >= r.x && a.gx < r.x + r.w && a.gy >= r.y && a.gy < r.y + r.h);
        let best = null;
        for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
          if (e.blocked(x, y)) continue;
          let d = Infinity, off = 0;       // off : écart à l'écran, en demi-cases
          for (let i = 0; i <= 20; i++) {
            const dx = a.gx + (b.gx - a.gx) * i / 20 - x, dy = a.gy + (b.gy - a.gy) * i / 20 - y;
            d = Math.min(d, Math.hypot(dx, dy)); off = Math.max(off, Math.abs(dx - dy));
          }
          if (d > 3.1 && (!best || off < best.off)) best = { off, x, y };
        }
        e.teleport(best.x, best.y); }""", index)
    page.wait_for_function(f"{E}.monsters.find(m => m.index === {index}).awake", timeout=10000)
    page.wait_for_timeout(500)


# Pilote (dans la page) : vers où pousser le joystick pour aller à la case (gx, gy) par le plus court chemin libre.
PILOT = """window.__pilote = (gx, gy) => {
  const e = window.__essai, p = e.player, cell = v => Math.floor(v + 0.5), key = (x, y) => x + ',' + y;
  const from = key(cell(p.gx), cell(p.gy)), parent = new Map([[key(gx, gy), null]]), queue = [[gx, gy]];
  for (const [x, y] of queue) {
    if (key(x, y) === from) break;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const k = key(x + dx, y + dy);
      if (parent.has(k) || (e.blocked(x + dx, y + dy) && k !== from)) continue;
      parent.set(k, key(x, y)); queue.push([x + dx, y + dy]);
    }
  }
  if (!parent.has(from)) return null;
  const to = (parent.get(from) ?? from).split(',').map(Number);
  let vx = to[0] - p.gx, vy = to[1] - p.gy;
  // D'abord dans l'axe du chemin (couloirs d'une case), puis tout droit.
  if (Math.min(Math.abs(vx), Math.abs(vy)) < 0.12) { if (Math.abs(vx) < Math.abs(vy)) vx = 0; else vy = 0; }
  else if (Math.min(Math.abs(vx), Math.abs(vy)) < 0.45) { if (Math.abs(vx) < Math.abs(vy)) vy = 0; else vx = 0; }
  const sx = (vx - vy) * 2, sy = vx + vy, n = Math.hypot(sx, sy) || 1;
  return [sx / n * 55, sy / n * 55];
};"""


def walk_to(page, touch, gx: int, gy: int, until: str = "false", timeout_s: float = 120) -> None:
    """Marche au joystick jusqu'à la case (gx, gy), ou jusqu'à une rencontre, un changement d'étage ou `until`."""
    page.evaluate(PILOT)
    touch("touchStart", [{"x": STICK_AT[0], "y": STICK_AT[1], "id": 1}])
    end = time.monotonic() + timeout_s
    while time.monotonic() < end:
        aim = page.evaluate(f"(() => {{ const p = {E}.player; if ({E}.paused || ({until})) return null;"
                            f" if (Math.hypot(p.gx - {gx}, p.gy - {gy}) < 0.15) return null; return window.__pilote({gx}, {gy}); }})()")
        if aim is None:
            break
        touch("touchMove", [{"x": STICK_AT[0] + aim[0], "y": STICK_AT[1] + aim[1], "id": 1}])
        page.wait_for_timeout(40)
    touch("touchEnd", [])


def walk_into(page, touch, index: int, failures: list, label: str) -> None:
    """Le chevalier, dans la salle du monstre `index`, marche vers lui au joystick jusqu'au contact."""
    m = foe(page, index)
    check(m["shown"] == 1, f"{label} : monstre visible depuis sa salle", failures)
    # Relevé dans la page, image par image : la machine de test peut être lente à répondre.
    page.evaluate("""index => { window.__vue = null; (function c() { const e = window.__essai, m = e.monsters.find(m => m.index === index), p = e.player;
        if (m?.mode === 'chase') { __vue = { d: Math.hypot(m.gx - p.gx, m.gy - p.gy) }; return; } requestAnimationFrame(c); })(); }""", index)
    walk_to(page, touch, round(m["gx"]), round(m["gy"]), until="!!window.__vue")
    seen = page.wait_for_function("window.__vue", timeout=20000).json_value()
    check(seen["d"] <= 3.01, f"{label} : le monstre voit le chevalier à {seen['d']:.2f} case(s) (≤ 3) et vient vers lui", failures)
    page.wait_for_function(f"{E}.paused", timeout=20000)


def finish_fight(page, touch, args, *, quick: bool = False, shots: dict | None = None, timeout_s: float = 420) -> None:
    """Mène le combat en cours à son terme et passe ses écrans de fin, jusqu'à la salle reprise. `quick` : victoire
    déclarée dès le début. `shots` : { écran de fin: capture }."""
    page.wait_for_function(f"!{E}.paused || ({E}.battle && {E}.battle.mode !== 'intro')", timeout=120000)
    if quick and page.evaluate(f"{E}.paused"):       # sinon : l'escalier, pas une rencontre
        page.evaluate(f"{E}.combat.finish(true)")
    end, shots = time.monotonic() + timeout_s, dict(shots or {})
    while time.monotonic() < end and page.evaluate(f"{E}.paused || {E}.transition.visible"):
        screen = page.evaluate(f"{E}.endScreen")
        if screen in ("niveau", "mort", "fin"):
            page.wait_for_timeout(450)
            if screen in shots:
                snap(page, args, shots.pop(screen))
            tap_el(page, touch, "#niveau button")
        page.wait_for_timeout(150)


# Surveille chaque image : monstre dessiné sur une case jamais vue, monstre éveillé manquant dans une salle éclairée,
# rencontre moins de 2,5 s après la reprise, poursuite commencée hors de l'écran ou dans le noir ; plus haut de mémoire GPU et planches en place.
WATCH = """window.__veille = { hidden: [], missing: [], gaps: [], chases: [], sheets: new Set() };
(function c(resumed, was, before) { const e = window.__essai, v = window.__veille, now = performance.now(), paused = e.paused;
  if (!paused) for (const m of e.monsters) {
    const s = e.fog.shade(Math.floor(m.gx + 0.5), Math.floor(m.gy + 0.5));
    if (m.drawn && s === 0 && m.mode !== 'chase') v.hidden.push([m.id, m.gx, m.gy]);
    if (s === 1 && !m.awake) v.missing.push([m.id, m.gx, m.gy]);
    // Poursuite qui commence : tout entier à l'écran, et sur une case éclairée (à cette image ou à la précédente :
    // le brouillard suit le chevalier après le mouvement des monstres).
    const old = before.get(m.index);
    if (m.mode === 'chase' && old && old.mode !== 'chase') v.chases.push({ id: m.id, x: Math.round(m.screen.x), y: Math.round(m.screen.y),
      ok: m.screen.x >= 26 && m.screen.x <= e.game.w - 26 && m.screen.y >= 112 && m.screen.y <= e.game.h && (s === 1 || old.s === 1) });
    before.set(m.index, { mode: m.mode, s });
  } else before.clear();
  if (was && !paused) resumed = now;
  if (!was && paused && resumed && e.transition.kind === 'enter') v.gaps.push(now - resumed);
  for (const s of e.sheets) v.sheets.add(e.partie.floorIndex + ':' + s);
  requestAnimationFrame(() => c(resumed, paused, before));
})(0, false, new Map());"""


def check_adventure(pw, base: str, args, failures: list) -> None:
    """La partie (spec niveau) : étage → rencontre → combat → retour, gardien, escalier, étages, mort, fin."""
    errors: list = []
    check_first_fight(pw, base, args, failures, errors)
    check_encounter(pw, base, args, failures, errors)
    check_neighbour(pw, base, args, failures, errors)
    check_run(pw, base, args, failures, errors)
    check_run(pw, base, args, failures, errors, seed=16, hunt=True)
    check_death(pw, base, args, failures, errors)
    check_loot(pw, base, args, failures, errors)
    check_map(pw, base, args, failures, errors)
    check_styles(pw, base, args, failures, errors)
    check_piece_failure(pw, base, args, failures)
    check_outfit_budget(pw, base, args, failures, errors)
    check_slow_sheet(pw, base, args, failures)
    check_missing_sheet(pw, base, args, failures)
    check_silent_network(pw, base, args, failures)
    check_direct_fights(pw, base, args, failures, errors)
    check(not errors, f"partie : aucune erreur console ({errors})", failures)


HIDE = """hidden => { Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    document.dispatchEvent(new Event('visibilitychange')); }"""
LAUNCH = """(() => { const seen = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
    return { cover: seen('lancement'), ui: seen('ui'), button: seen('recharger') ? document.getElementById('recharger').innerText : null,
        bar: parseFloat(document.querySelector('#lancement i').style.width) || 0 }; })()"""


def check_launch(pw, base: str, args, failures: list) -> None:
    """Premier chargement : écran de lancement, fichier perdu une fois, puis pour de bon, Three.js injoignable, page
    cachée plus longtemps que le délai de 30 s en plein transfert."""
    url = f"{base}/essai/index.html#sans-monstre&graine=1"
    errs: list = []
    browser, page, touch = new_page(pw, args, errs)
    held: list = []
    page.route("**/hero/corps.png", lambda r: held.append(r))
    lost: list = []
    page.route("**/decor/tonneau.png", lambda r: (lost.append(r), r.abort() if len(lost) == 1 else r.continue_()))
    page.goto(url)
    page.wait_for_function("parseFloat(document.querySelector('#lancement i').style.width) > 15", timeout=10000)
    page.wait_for_timeout(1500)
    st = page.evaluate(LAUNCH)
    snap(page, args, "l1-lancement")
    check(st["cover"] and not st["ui"] and st["button"] is None and 15 < st["bar"] < 100,
          f"lancement : écran de chargement et sa barre, ni commandes ni sac ({st})", failures)
    # Page cachée 33 s, le plus gros fichier en route : son délai ne court pas.
    page.evaluate(HIDE, True)
    page.wait_for_timeout(33000)
    page.evaluate(HIDE, False)
    page.wait_for_timeout(1500)
    st, n = page.evaluate(LAUNCH), len(held)
    held[0].continue_()
    page.wait_for_function(READY, timeout=15000)
    end = page.evaluate(LAUNCH)
    check(st["cover"] and st["button"] is None and n == len(held) == 1 and not end["cover"] and end["ui"] and end["button"] is None,
          f"page cachée 33 s en plein chargement : le transfert reprend, le jeu se lance ({n} requête, {end})", failures)
    check(len(lost) == 2, f"fichier perdu une fois au lancement : redemandé, le jeu se lance ({len(lost)} requêtes)", failures)
    check(not [e for e in errs if "ERR_FAILED" not in e], f"lancement : aucune autre erreur ({errs})", failures)

    # Perdu pour de bon : un écran, un bouton ; le réseau revenu, le toucher relance.
    page.unroute("**/hero/corps.png")
    page.unroute("**/decor/tonneau.png")
    page.route("**/decor/tonneau.png", lambda r: r.abort())
    page.reload()
    page.wait_for_function("!document.getElementById('recharger').hidden", timeout=20000)
    st = page.evaluate(LAUNCH)
    snap(page, args, "l2-echec")
    check(st["button"].startswith("Chargement impossible — Toucher pour réessayer") and "tonneau.png : connexion coupée" in st["button"] and "fetch" not in st["button"] and not st["ui"],
          f"fichier perdu pour de bon : écran d'échec en français ({st['button']!r})", failures)
    page.unroute("**/decor/tonneau.png")
    tap_at(page, touch, W / 2, H * 0.6)
    page.wait_for_function(READY, timeout=20000)
    check(page.evaluate(LAUNCH)["button"] is None, "toucher l'écran d'échec, réseau revenu : le jeu se lance", failures)
    browser.close()

    # Three.js (CDN) injoignable : aucun module ne s'exécute, l'écran d'échec vient quand même.
    browser, page, touch = new_page(pw, args, [])
    page.unroute(CDN)
    page.route(CDN, lambda r: r.abort())
    page.goto(url)
    page.wait_for_function("!document.getElementById('recharger').hidden", timeout=15000)
    st = page.evaluate(LAUNCH)
    snap(page, args, "l3-echec-cdn")
    check(st["button"].startswith("Chargement impossible — Toucher pour réessayer"), f"Three.js injoignable : écran d'échec ({st['button']!r})", failures)
    page.unroute(CDN)
    # Muet : l'écran d'échec vient du guet, au bout de 30 s ; la réponse enfin là, le jeu se lance quand même.
    mute: list = []
    page.route(CDN, lambda r: mute.append(r))
    page.reload(wait_until="commit")
    page.wait_for_timeout(20000)
    early = page.evaluate(LAUNCH)["button"]
    slow = page.inner_text("#lancement p")
    page.wait_for_function("!document.getElementById('recharger').hidden", timeout=20000)
    for route in mute:
        route.fulfill(path=str(args.three), content_type="text/javascript", headers={"access-control-allow-origin": "*"}) if args.three else route.continue_()
    page.wait_for_function(READY, timeout=20000)
    check(early is None and slow == "Connexion lente…" and page.evaluate(LAUNCH)["button"] is None, "Three.js sans réponse : « Connexion lente… », puis écran d'échec au bout de 30 s, retiré si le jeu arrive enfin", failures)
    browser.close()


def check_incidents(pw, base: str, args, failures: list) -> None:
    """Erreur dans une image, page cachée doigt posé, combat ouvert page cachée, contexte WebGL perdu en combat."""
    errs: list = []
    browser, page, touch = open_page(pw, base, args, "sans-monstre&graine=1", errs)
    # Page cachée pendant la marche : le lever du doigt n'arrive jamais.
    for name, hide, show in (("cachée", f"({HIDE})(true)", f"({HIDE})(false)"),
                             ("pagehide", "dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))", "0")):
        touch("touchStart", [{"x": STICK_AT[0], "y": STICK_AT[1], "id": 1}])
        touch("touchMove", [{"x": STICK_AT[0], "y": STICK_AT[1] + 45, "id": 1}])
        page.wait_for_function(f"{E}.player.action === 'walk'", timeout=5000)
        page.evaluate(hide)
        page.evaluate(show)
        page.wait_for_timeout(150)
        still = page.evaluate(f"[{E}.player.action, {E}.stickVisible]")
        touch("touchCancel", [])
        touch("touchStart", [{"x": STICK_AT[0], "y": STICK_AT[1], "id": 2}])
        touch("touchMove", [{"x": STICK_AT[0], "y": STICK_AT[1] - 45, "id": 2}])
        page.wait_for_timeout(200)
        again = page.evaluate(f"[{E}.player.action, {E}.stickVisible]")
        touch("touchEnd", [])
        check(still == ["idle", False] and again == ["walk", True], f"doigt posé, page {name} : le chevalier s'arrête ({still}) ; un nouveau toucher le fait marcher ({again})", failures)

    # Combat ouvert page cachée : en pause dès l'ouverture, il reprend au retour.
    page.evaluate(HIDE, True)
    page.evaluate(f"void {E}.openBattle({{ foes: ['ghoul'] }})")
    page.wait_for_function(f"!!{E}.battle", timeout=30000)
    paused = page.evaluate(f"{E}.combat.paused")
    page.evaluate(HIDE, False)
    check(paused and not page.evaluate(f"{E}.combat.paused"), "combat ouvert page cachée : en pause, puis il reprend au retour", failures)
    tap_at(page, touch, W / 2, H * 0.3)
    page.wait_for_function(f"{E}.battle.mode === 'choose' && __audio.osc > 2", timeout=60000)
    # Une image en erreur, en combat : la suivante se dessine.
    throw = """n => { const h = window.__essai.%s, draw = h.draw; window.__fautes = 0;
        h.draw = function (...a) { if (++window.__fautes > n) { h.draw = draw; return draw.apply(h, a); } throw new Error('image ratée'); }; }"""
    page.evaluate(f"(() => {{ const c = {E}.combat, u = c.update; c.update = () => {{ c.update = u; throw new Error('image ratée'); }}; }})()")
    page.wait_for_timeout(200)
    n = page.evaluate(f"{E}.frames")
    page.wait_for_timeout(600)
    check(page.evaluate(f"{E}.frames") > n + 3 and len(errs) == 1 and "image ratée" in errs[0], f"une image en erreur pendant un combat : notée, le jeu continue ({errs})", failures)
    # Contexte perdu : combat et tambours s'arrêtent derrière le bandeau.
    page.evaluate("document.getElementById('jeu').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
    page.wait_for_function("!document.getElementById('recharger').hidden", timeout=5000)
    a = page.evaluate(f"[{E}.combat.paused, {E}.frames, __audio.osc]")
    page.evaluate(HIDE, True)
    page.evaluate(HIDE, False)
    page.wait_for_timeout(1500)
    b = page.evaluate(f"[{E}.combat.paused, {E}.frames, __audio.osc]")
    check(a[0] and a == b, f"contexte WebGL perdu en combat : combat et tambours arrêtés ([pause, images, notes] {a} → {b})", failures)
    browser.close()

    errs = []
    browser, page, touch = open_page(pw, base, args, "sans-monstre&graine=1", errs)
    page.evaluate(throw % "hero", 1)
    page.wait_for_timeout(700)
    st, n = page.evaluate(LAUNCH), page.evaluate(f"{E}.frames")
    page.wait_for_timeout(500)
    check(st["button"] is None and page.evaluate(f"{E}.frames") > n + 3 and len(errs) == 1, f"une image en erreur dans la salle : notée, le jeu continue ({errs})", failures)
    page.evaluate(throw % "hero", 10 ** 6)
    page.wait_for_function("!document.getElementById('recharger').hidden", timeout=15000)
    st = page.evaluate(LAUNCH)
    snap(page, args, "l4-jeu-arrete")
    check("Toucher pour recharger" in st["button"] and len(errs) == 2, f"erreur à chaque image : une seule trace, puis {st['button']!r}", failures)
    tap_at(page, touch, W / 2, H / 2)
    page.wait_for_function(f"{READY} && document.getElementById('recharger').hidden", timeout=20000)
    check(True, "toucher : la page se recharge", failures)
    browser.close()


# Temps passé écran entièrement noir (volet fermé), et part de ce temps où « Chargement… » se lit.
BLACK = """window.__noir = { total: 0, said: 0 }; (function c(last) { const now = performance.now(), t = window.__essai.transition;
  if (t.visible && t.cover >= 1) { __noir.total += now - last; if (document.getElementById('attente')?.hidden === false) __noir.said += now - last; }
  requestAnimationFrame(() => c(now)); })(performance.now());"""


def check_first_fight(pw, base: str, args, failures: list, errors: list) -> None:
    """À 10 Mbit/s et 60 ms, le premier combat, au plus tôt (chevalier posé contre un monstre dès la première image),
    s'ouvre sans noir qui dure ; et si sa planche tarde, « Chargement… » se lit sur le noir."""
    go = f"""(() => {{ const e = {E}; const iv = setInterval(() => {{ if (e.paused) return clearInterval(iv); const m = e.monsters[0];
        const q = [[.8, 0], [-.8, 0], [0, .8], [0, -.8]].map(d => [m.gx + d[0], m.gy + d[1]]).find(q => !e.blocked(Math.floor(q[0] + .5), Math.floor(q[1] + .5)));
        if (q) e.teleport(...q); }}, 150); }})()"""
    browser, page, touch = new_page(pw, args, errors)
    cdp = page.context.new_cdp_session(page)
    cdp.send("Network.enable")
    cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 60, "downloadThroughput": 1.25e6, "uploadThroughput": 5e5})
    page.goto(f"{base}/essai/index.html#graine=1&auto")
    page.wait_for_function(READY, timeout=60000)
    first = page.evaluate("performance.now()") / 1000
    tap_at(page, touch, W / 2, H * 0.6)                     # son débloqué : les bruitages se chargent aussi
    page.evaluate(BLACK)
    page.evaluate(go)
    page.wait_for_function(f"!!{E}.battle", timeout=60000)
    page.wait_for_timeout(300)
    dark = page.evaluate("__noir.total") / 1000
    check(dark < 1.5, f"réseau à 10 Mbit/s : jeu prêt en {first:.1f} s ; premier combat ouvert après {dark:.1f} s de noir", failures)
    snap(page, args, "l5-premier-combat")
    browser.close()

    browser, page, touch = new_page(pw, args, errors)
    held: list = []
    page.route("**/monstres/ghoul/corps.png", lambda r: held.append(r))
    page.goto(f"{base}/essai/index.html#graine=1&auto")
    page.wait_for_function(READY, timeout=30000)
    page.evaluate(BLACK)
    page.evaluate(go)
    page.wait_for_function("__noir.total > 2500", timeout=60000)
    img = snap(page, args, "l6-combat-en-chargement")
    st = page.evaluate("({ ...__noir, text: document.getElementById('attente').textContent })")
    lit = int((img[img.shape[0] // 2:].max(axis=2) > 90).sum())
    for route in held:
        route.continue_()
    page.wait_for_function(f"!!{E}.battle && document.getElementById('attente').hidden && !{E}.transition.visible", timeout=30000)
    check(st["said"] > 800 and 900 < st["total"] - st["said"] < 1500 and st["text"] == "Chargement…" and lit > 500,
          f"planche de combat en retard : « Chargement… » visible sur le noir au bout de {(st['total'] - st['said']) / 1000:.1f} s ({lit} pixels clairs), parti à l'ouverture", failures)
    browser.close()


def check_encounter(pw, base: str, args, failures: list, errors: list) -> None:
    """Goule seule de l'étage 0 (graine 11, monstre 0), transitions ralenties 8 fois (captures en cours de route)."""
    browser, page, touch = open_page(pw, base, args, f"auto&lent=8&graine=11&pv=60&tenue={OUTFIT}", errors)
    page.wait_for_timeout(500)
    start = page.evaluate(f"({{ foes: {E}.monsters, owned: [...{E}.partie.owned].length }})")
    check(len(start["foes"]) >= 4 and all(m["shown"] == 0 for m in start["foes"]) and start["foes"][-1]["id"] == "jailer",
          f"arrivée : {[m['id'] for m in start['foes']]} sur l'étage, aucun en vue, geôlier gardien", failures)
    stand_near(page, 0)
    m = foe(page, 0)
    check(m["id"] == "ghoul" and m["mode"] == "patrol" and m["awake"], f"la goule patrouille ({m['mode']})", failures)
    page.wait_for_timeout(1500)
    m2 = foe(page, 0)
    moved = ((m2["gx"] - m["gx"]) ** 2 + (m2["gy"] - m["gy"]) ** 2) ** 0.5
    check(moved > 0.3 and m2["anim"] == "walk",
          f"patrouille : la goule marche ({moved:.2f} case(s), {m2['anim']}, direction {m2['dir']})", failures)
    check(0 <= m2["screen"]["x"] <= W and 0 <= m2["screen"]["y"] <= H, f"goule à l'écran ({m2['screen']})", failures)
    snap(page, args, "d0-salle-goule")
    # Yeux de la goule émissifs aussi en exploration : autour de chaque point `glow` (rayon émissif de
    # 2,5 pixels), l'œil garde la couleur de flamme de la planche (#f29936) ; éclairé, il serait assombri. La ronde
    # de cette goule dépasse le bord et le haut de l'écran : on attend que ses yeux soient dans la fenêtre.
    eyes = page.wait_for_function(f"""(() => {{ const g = {E}.monsters.find(m => m.index === 0).glow; if (!g.length || g.some(p => p.x < 2 || p.x > {E}.game.w - 3 || p.y < 2)) return null;
        return g.map(p => [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => {E}.gamePixel(p.x + dx, p.y + dy).join(',')))); }})()""",
                                  timeout=20000).json_value()
    check(len(eyes) > 0 and all("242,153,54" in near for near in eyes),
          f"salle : yeux de la goule émissifs ({len(eyes)} point(s), couleur de la planche #f29936 intacte autour de chacun)", failures)
    gpu, live = page.evaluate(f"{E}.gpu"), page.evaluate("__mem.live")
    check(abs(gpu["bytes"] - live) < 2 * MB and live / MB < GPU_BUDGET_MB,
          f"salle avec la goule : {gpu['bytes'] / MB:.1f} Mo comptés, {live / MB:.1f} Mo relevés dans WebGL (< {GPU_BUDGET_MB})", failures)
    page.evaluate("__mem.peak = __mem.live")
    check(page.evaluate("__audio.made") == 0, "son : aucun contexte audio avant le premier toucher", failures)
    # Transition figée dès le flash plein, dans la page (elle est courte).
    page.evaluate(f"(function c() {{ if ({E}.transition.kind === 'enter' && {E}.transition.flash >= 1) {E}.pauseTransition(true);"
                  " else requestAnimationFrame(c); })()")
    walk_into(page, touch, 0, failures, "rencontre")
    others = {o["index"]: o for o in page.evaluate(f"{E}.monsters") if o["index"] != 0}      # figés : rencontre en cours
    met = page.evaluate(f"[{E}.player.gx, {E}.player.gy]")
    au = page.evaluate("__audio")
    check(au["made"] == 1 and au["by"][0] in ("pointerup", "click"),
          f"son débloqué par le joystick, au lever du doigt (iPhone : pointerup / click), avant le combat ({au})", failures)

    # Flash blanc, puis volet en damier (transition figée le temps de la capture).
    page.wait_for_function(f"{E}.transition.kind === 'enter' && {E}.transition.flash >= 1", timeout=5000)
    img = snap(page, args, "d1-flash-blanc")
    white = float((np.abs(img - WHITE).max(axis=2) <= 40).mean())
    check(white > 0.5, f"flash blanc : {white:.0%} de l'écran blanc crème", failures)
    page.evaluate(f"{E}.pauseTransition(false)")
    page.wait_for_function(f"{E}.transition.kind === 'enter' && {E}.transition.cover >= 0.45", timeout=10000)
    page.evaluate(f"{E}.pauseTransition(true)")
    t = page.evaluate(f"{E}.transition")
    img = snap(page, args, "d2-volet-damier")
    dark = (np.abs(img - DARK).max(axis=2) <= 2)
    # Damier : une rangée du milieu alterne cases sombres et cases de la salle, par blocs de 6 pixels de jeu.
    row = dark[img.shape[0] // 2]
    flips = int((row[1:] != row[:-1]).sum())
    blocky = all(len(set(row[i:i + 18].tolist())) == 1 for i in range(0, len(row) - 18, 18) if row[i] == row[i + 17])
    check(0.25 < dark.mean() < 0.75 and flips >= 6 and blocky,
          f"volet en damier à {t['cover']:.0%} : {dark.mean():.0%} couvert, {flips} alternances sur une rangée", failures)
    page.evaluate(f"{E}.pauseTransition(false)")

    page.wait_for_function(f"{E}.battle && {E}.battle.mode !== 'end'", timeout=60000)
    page.wait_for_timeout(300)
    b = page.evaluate(f"{E}.battle")
    tr = page.evaluate(f"{E}.transition")
    check(not tr["visible"], f"combat ouvert : le volet s'est retiré ({tr['kind']}, visible {tr['visible']})", failures)
    check(sorted(b["clips"].keys()) == ["0", "hero"], f"combat contre la goule de la salle ({list(b['clips'])})", failures)
    check(page.evaluate(f"{E}.sheets") == [], "aucune planche d'exploration de monstre sur le GPU pendant le combat", failures)
    snap(page, args, "d3-combat")

    page.wait_for_function(f"{E}.endScreen === 'victoire'", timeout=240000)
    hp_end = page.evaluate(f"{E}.battle.hp")
    levels = page.evaluate(f"{E}.run.level") - 1
    page.wait_for_timeout(400)
    snap(page, args, "d4-victoire")
    txt = page.inner_text("#niveau")
    check("Victoire" in txt and "+10" in txt and " or" in txt,
          f"écran de victoire : expérience et or affichés ({' / '.join(txt.split())})", failures)
    page.wait_for_function(f"{E}.endScreen === 'niveau'", timeout=10000)
    page.wait_for_timeout(500)
    snap(page, args, "d5-niveau")
    cards = page.evaluate("""[...document.querySelectorAll('#niveau .n-carte')].map(b => {
        const r = b.getBoundingClientRect(); return { v: b.dataset.v, x: r.x, y: r.y, w: r.width, h: r.height }; })""")
    check(len(cards) == 3 and all(c["h"] >= 44 and c["w"] >= W * 0.8 and c["y"] >= H / 2 for c in cards)
          and max(c["y"] + c["h"] for c in cards) <= H - SAFE["bottom"] + 0.5,
          f"« Niveau ! » : 3 cartes dans la moitié basse, à une main ({[(c['v'], round(c['y']), round(c['h'])) for c in cards]})", failures)
    tap_el(page, touch, "#niveau .n-carte:nth-child(2)")
    page.wait_for_function(f"!{E}.endScreen", timeout=5000)
    run1 = page.evaluate(f"{E}.run")
    check(run1["skills"] == {cards[1]["v"]: 1} and run1["level"] == 2,
          f"compétence touchée gardée : {run1['skills']}, niveau {run1['level']}", failures)

    # Volet de sortie sur l'écran de combat, puis retour à la salle (volet qui se retire).
    page.wait_for_function(f"{E}.transition.kind === 'cover' && {E}.transition.cover >= 0.5", timeout=10000)
    page.evaluate(f"{E}.pauseTransition(true)")
    check(page.evaluate(f"!!{E}.battle"), "sortie : le volet couvre l'écran de combat", failures)
    snap(page, args, "d6-sortie-volet")
    page.evaluate(f"{E}.pauseTransition(false)")
    page.wait_for_function(f"{E}.transition.kind === 'uncover' && {E}.transition.cover <= 0.5", timeout=30000)
    page.evaluate(f"{E}.pauseTransition(true)")
    snap(page, args, "d7-retour-volet")
    page.evaluate(f"{E}.pauseTransition(false)")
    page.wait_for_function(f"!{E}.transition.visible && !{E}.paused", timeout=10000)
    after = page.evaluate(f"{E}.monsters")
    page.wait_for_timeout(300)
    snap(page, args, "d8-salle-sans-goule")
    run1 = page.evaluate(f"{E}.run")
    expected = min(100, hp_end + levels * 30)      # tenue de 100 PV ; aucune « Prière des morts » prise ici
    max_hp = 100
    check([o["index"] for o in after] == sorted(others, key=lambda i: (i < 0, i)) and all(o["calm"] > 1.5 for o in after)
          and all(o["awake"] or abs(o["gx"] - others[o["index"]]["gx"]) + abs(o["gy"] - others[o["index"]]["gy"]) < 1e-9 for o in after),
          f"seule la goule vaincue a disparu ; les autres gardent leur place, calmes ({[(o['id'], round(o['calm'], 1)) for o in after]})", failures)
    check(hp_end < max_hp and expected < max_hp and run1["hp"] == expected,
          f"vie gardée (partie commencée à 60 PV, #pv=60) : {hp_end} en fin de combat + {levels} × 30 % de {max_hp} "
          f"= {run1['hp']} (attendu {expected}, sous le maximum)", failures)
    pl = page.evaluate(f"[{E}.player.gx, {E}.player.gy]")
    check(max(abs(a - b) for a, b in zip(pl, met)) < 0.3,
          f"après la victoire, personne d'autre en vue : le chevalier reste où il était ({met} → {pl})", failures)
    state = page.evaluate("""({ ui: !document.getElementById('ui').hidden, combat: document.getElementById('combat').hidden,
        niveau: document.getElementById('niveau').hidden, paused: window.__essai.paused })""")
    check(state == {"ui": True, "combat": True, "niveau": True, "paused": False},
          f"salle reprise : commandes visibles, couches de combat et de fin fermées ({state})", failures)
    peak = page.evaluate("__mem.peak") / MB
    check(peak < GPU_BUDGET_MB, f"mémoire GPU réelle pendant toute la rencontre (goule) : pic {peak:.1f} Mo < {GPU_BUDGET_MB}", failures)
    browser.close()


def check_run(pw, base: str, args, failures: list, errors: list, seed: int = 2, hunt: bool = False) -> None:
    """Une partie entière au joystick, tenue la plus lourde : étage 0, gardien, escalier, étage 1, étage 2, roi, fin.
    Gardiens combattus en jeu automatique ; les autres rencontres sont gagnées d'office. Mémoire GPU réelle par étape.
    `hunt` : sur chaque étage, le chevalier va d'abord au plus grand groupe ; tous les combats gagnés d'office."""
    browser, page, touch = open_page(pw, base, args, f"auto&graine={seed}&tenue={HEAVIEST}", errors)
    tag = "f" if hunt else "e"
    fought: list = []
    page.wait_for_timeout(300)
    page.evaluate(WATCH)
    peaks: dict = {}

    def stage(name: str) -> None:
        peaks[name] = round(page.evaluate("(() => { const p = __mem.peak; __mem.peak = __mem.live; return p; })()") / MB, 1)

    def same_foes(label: str) -> None:
        """Le combat ouvert oppose exactement les créatures de la rencontre (le poursuivant au contact)."""
        page.wait_for_function(f"!{E}.paused || !!{E}.combat", timeout=120000)
        if not page.evaluate(f"{E}.paused"):
            return                            # l'escalier, pas une rencontre
        got = page.evaluate(f"""(() => {{ const e = {E}, p = e.player, met = e.monsters.filter(m => m.mode === 'chase')
            .sort((a, b) => Math.hypot(a.gx - p.gx, a.gy - p.gy) - Math.hypot(b.gx - p.gx, b.gy - p.gy))[0];
            return {{ group: met.group, list: e.combat.list.map(f => f.id), clips: Object.keys(e.battle.clips).length - 1 }}; }})()""")
        fought.append(got["list"])
        check(got["list"] == got["group"] and got["clips"] == len(got["group"]), f"{label} : combat contre {got['list']}, comme la rencontre", failures)

    def fights_until(goal: str, gx: int, gy: int) -> bool:
        """Marche vers (gx, gy), en gagnant d'office les rencontres en chemin, jusqu'à `goal` ; faux s'il n'arrive pas."""
        for _ in range(30):
            if page.evaluate(goal):
                return True
            walk_to(page, touch, gx, gy, until=goal)
            if page.evaluate(goal):
                return True
            if page.evaluate(f"{E}.paused"):
                same_foes("en chemin")
                finish_fight(page, touch, args, quick=True)
        return False

    stage("chargement")
    guard_met = f"{E}.monsters.some(m => m.index === -1 && m.mode === 'chase')"
    for index in range(3):
        f = page.evaluate(f"({{ guard: {E}.floor.guard, stairs: {E}.floor.stairs, index: {E}.partie.floorIndex }})")
        check(f["index"] == index and page.evaluate(f"{E}.blocked({f['stairs']['gx']}, {f['stairs']['gy']})") is True,
              f"étage {index} : escalier fermé", failures)
        if index == 0:
            # L'escalier fermé arrête le chevalier : indice en français, une fois.
            page.evaluate(f"""(() => {{ const e = {E}, s = e.floor.stairs, p = [[1, 0], [0, 1]].map(d => [s.gx + d[0], s.gy + d[1]])
                .find(p => !e.blocked(...p)); window.__pas = [s.gx - p[0], s.gy - p[1]]; e.teleport(...p); }})()""")
            page.wait_for_timeout(300)
            d = page.evaluate("window.__pas")
            aim = ((d[0] - d[1]) * 50, (d[0] + d[1]) * 25)
            touch("touchStart", [{"x": STICK_AT[0], "y": STICK_AT[1], "id": 1}])
            touch("touchMove", [{"x": STICK_AT[0] + aim[0], "y": STICK_AT[1] + aim[1], "id": 1}])
            hint = page.wait_for_function("!document.getElementById('indice').hidden && document.getElementById('indice').textContent",
                                          timeout=10000).json_value()
            snap(page, args, f"{tag}0-escalier-ferme")
            touch("touchEnd", [])
            check(hint == "Le gardien tient encore l’escalier" and page.evaluate(f"{E}.partie.floorIndex") == 0,
                  f"escalier fermé touché : indice affiché ({hint!r})", failures)
            page.evaluate(f"{E}.teleport({E}.floor.start.gx, {E}.floor.start.gy)")
            page.wait_for_timeout(300)
            page.evaluate("Object.assign(window.__veille, { missing: [], hidden: [] })")   # téléporté : rien n'a pu charger d'avance
            stage("escalier fermé")
        if hunt:
            big = page.evaluate(f"{E}.monsters.filter(m => m.index >= 0).sort((a, b) => b.group.length - a.group.length)[0]")
            # Le gardien attend son tour : le vaincre en route finirait l'étage (et la partie, au dernier).
            page.evaluate(f"{E}.partie.guard.ai = {{ ...{E}.partie.guard.ai, calm: 999 }}")
            gone = f"!{E}.monsters.some(m => m.index === {big['index']})"
            for _ in range(8):                # il patrouille : on vise là où il est maintenant
                now = foe(page, big["index"])
                if now is None:
                    break
                # Arrivé au moment même où il l'attaque : la rencontre compte, pas l'arrivée (sinon le combat reste ouvert).
                fights_until(f"{gone} || !{E}.paused && Math.hypot({E}.player.gx - {round(now['gx'])}, {E}.player.gy - {round(now['gy'])}) < 0.3",
                             round(now["gx"]), round(now["gy"]))
            check(page.evaluate(gone), f"étage {index} : le plus grand groupe ({big['group']}) rencontré à pied et vaincu", failures)
            page.evaluate(f"{E}.partie.guard.ai = {{ ...{E}.partie.guard.ai, calm: 0 }}")
            stage(f"étage {index}, grand groupe")
        met = fights_until(guard_met, f["guard"]["gx"], f["guard"]["gy"])
        check(met, f"étage {index} : marche au joystick de l'entrée au gardien, qui voit le chevalier et vient", failures)
        if not met:
            break
        stage(f"étage {index}, marche jusqu'au gardien")
        snap(page, args, f"{tag}{index + 1}-gardien-etage-{index}")
        page.wait_for_function(f"{E}.paused", timeout=20000)
        page.wait_for_function(f"!!{E}.battle", timeout=120000)
        same_foes(f"étage {index}, gardien")
        foes = page.evaluate(f"{E}.partie.guard.encounter.foes")
        check(foes == ([{"id": "king", "boss": True}] if index == 2 else [{"id": "jailer", "elite": True}]),
              f"étage {index} : combat du gardien ({foes})", failures)
        finish_fight(page, touch, args, quick=hunt or index == 1, shots={"fin": f"{tag}7-fin"})
        stage(f"étage {index}, combat du gardien")
        if index == 2:
            break
        check(page.evaluate(f"{E}.partie.guardAlive") is False
              and page.evaluate("document.getElementById('indice').textContent").startswith("L’escalier s’ouvre"),
              f"étage {index} : gardien vaincu, l'escalier s'ouvre", failures)
        s = f["stairs"]
        near = f"Math.hypot({E}.player.gx - {s['gx']}, {E}.player.gy - {s['gy']}) < 1.6"
        fights_until(near, s["gx"], s["gy"])
        page.wait_for_timeout(300)
        snap(page, args, f"{tag}{index + 4}-escalier-ouvert-{index}")
        hp = page.evaluate(f"{E}.run")
        fights_until(f"{E}.partie.floorIndex === {index + 1}", s["gx"], s["gy"])
        page.wait_for_function(f"!{E}.paused && !{E}.transition.visible", timeout=30000)
        run = page.evaluate(f"{E}.run")
        foes = page.evaluate(f"{E}.monsters")
        p = page.evaluate(f"[{E}.player.gx - {E}.floor.start.gx, {E}.player.gy - {E}.floor.start.gy]")
        check(page.evaluate(f"{E}.partie.floorIndex") == index + 1 and run == hp and p == [0, 0]
              and all(m["mode"] == "patrol" and m["calm"] > 1.5 and m["shown"] == 0 for m in foes),
              f"escalier : étage {index + 1}, vie et niveau gardés ({run['hp']} PV, niveau {run['level']}), "
              f"chevalier à l'entrée, {len(foes)} monstres calmes et hors de vue", failures)
        page.wait_for_timeout(300)
        snap(page, args, f"{tag}{index + 4}b-arrivee-etage-{index + 1}")
        stage(f"escalier vers l'étage {index + 1}")
    g = page.evaluate(f"""({{ floor: {E}.partie.floorIndex, run: {E}.run, gold: {E}.partie.gold, seed: {E}.partie.seed,
        owned: [...{E}.partie.owned].sort(), worn: {E}.partie.worn, alive: {E}.partie.guardAlive }})""")
    check(g["floor"] == 0 and g["run"]["level"] == 1 and (hunt or g["gold"] > 150) and g["seed"] != seed and g["alive"]
          and set(HEAVIEST.split(",")) <= set(g["owned"]) and sorted(g["worn"]) == sorted(HEAVIEST.split(","))
          and page.evaluate(f"{E}.atCamp") and page.inner_text(".k-cycle") == "Cycle 2" and page.inner_text(".k-go b") == "Descendre",
          f"roi vaincu : au camp, cycle 2, nouvelle partie à l'étage 0, niveau 1, {g['gold']} or et {len(g['owned'])} pièces gardés", failures)
    stage("camp")
    page.wait_for_timeout(300)
    snap(page, args, f"{tag}8-camp-cycle-2")
    if not hunt:
        tap_el(page, touch, ".k-go")
        page.wait_for_function(f"!{E}.atCamp && !{E}.paused && !{E}.transition.visible", timeout=60000)
        page.wait_for_timeout(300)
        snap(page, args, f"{tag}9-nouvelle-partie")
        check(page.evaluate(f"{E}.partie.floorIndex === 0 && {E}.run.hp > 100 && {E}.monsters.length > 1"), "du camp à la partie suivante : étage 0, vie pleine", failures)
        stage("partie suivante")
    w = page.evaluate("({ ...window.__veille, sheets: [...window.__veille.sheets] })")
    check(not w["hidden"], f"aucun monstre dessiné sur une case jamais vue ({w['hidden'][:3]})", failures)
    check(not w["missing"], f"aucun monstre manquant dans un lieu éclairé (planche pas chargée : {w['missing'][:3]})", failures)
    check(all(x >= 2400 for x in w["gaps"]), f"aucune rencontre moins de 2,5 s après la reprise ({[round(x) for x in w['gaps']]} ms)", failures)
    check(w["chases"] and all(c["ok"] for c in w["chases"]),
          f"chaque poursuite commence à l'écran, sur une case éclairée ({len(w['chases'])} poursuites, fautes : {[c for c in w['chases'] if not c['ok']]})", failures)
    check(not hunt or max(len(x) for x in fought) == 3, f"combats de la partie{', dont un groupe de 3' if hunt else ''} : {fought}", failures)
    check(max(peaks.values()) < GPU_BUDGET_MB, f"mémoire GPU réelle, partie entière, tenue la plus lourde (pics en Mo, < {GPU_BUDGET_MB}) : {peaks}", failures)
    up = page.evaluate("__mem.uploads")
    ms = sorted(u["ms"] for u in up)
    check(max(u["bytes"] for u in up) <= 3 * MB and ms[int(len(ms) * 0.95)] < 33,
          f"planches de monstres envoyées au GPU par bandes de 3 Mo au plus, une par image : {len(ms)} bandes, "
          f"{ms[len(ms) // 2]:.0f} ms en médiane, 95 % sous {ms[int(len(ms) * 0.95)]:.0f} ms, {ms[-1]:.0f} au plus", failures)
    browser.close()


def check_neighbour(pw, base: str, args, failures: list, errors: list) -> None:
    """Un second monstre tout près quand le combat est gagné : le chevalier repart de l'entrée, le monstre garde sa
    place, et personne n'engage pendant 2,5 s."""
    browser, page, touch = open_page(pw, base, args, "auto&graine=11", errors)
    stand_near(page, 0)
    # Le monstre 1 est posé à une case du 0 ; le chevalier va au contact du 0.
    page.evaluate(f"""(() => {{ const e = {E}, [a, b] = e.partie.monsters, p = a.ai.patrol[0], q = a.ai.patrol[1];
        const l = Math.hypot(q.gx - p.gx, q.gy - p.gy), at = t => ({{ gx: p.gx + (q.gx - p.gx) * t / l, gy: p.gy + (q.gy - p.gy) * t / l }});
        a.ai = {{ ...a.ai, ...at(0), calm: 0 }}; b.ai = {{ ...b.ai, ...at(2), calm: 9 }}; e.teleport(at(0.7).gx, at(0.7).gy); }})()""")
    page.wait_for_function(f"{E}.paused", timeout=10000)
    b0 = foe(page, 1)
    finish_fight(page, touch, args, quick=True)
    st = page.evaluate(f"""({{ foes: {E}.monsters.map(m => m.index), b: {E}.monsters.find(m => m.index === 1),
        at: [{E}.player.gx - {E}.floor.start.gx, {E}.player.gy - {E}.floor.start.gy] }})""")
    page.wait_for_timeout(1500)
    hint = page.evaluate("document.getElementById('indice').textContent")
    check(hint == "Tu te replies à l’entrée", f"le chevalier ramené à l'entrée : c'est dit ({hint!r})", failures)
    check(0 not in st["foes"] and st["at"] == [0, 0] and abs(st["b"]["gx"] - b0["gx"]) + abs(st["b"]["gy"] - b0["gy"]) < 1
          and st["b"]["calm"] > 1.5 and not page.evaluate(f"{E}.paused"),
          f"voisin en vue après la victoire : chevalier à l'entrée {st['at']}, l'autre monstre à sa place, calme {st['b']['calm']:.1f} s", failures)
    browser.close()


def check_death(pw, base: str, args, failures: list, errors: list) -> None:
    """Mort au 3e étage, contre le roi, gestes faux : étage 0 d'un autre donjon, or et pièces gardés."""
    browser, page, touch = open_page(pw, base, args, f"etage=2&auto=mal&pv=12&graine=5&tenue={OUTFIT}", errors)
    page.wait_for_timeout(300)
    page.evaluate(f"Object.assign({E}.partie, {{ gold: 77 }}); {E}.run.level = 4; {E}.run.skills = {{ regen: 1 }}")
    k = foe(page, -1)
    check(k["id"] == "king" and not k["awake"], f"étage 2 : le roi garde l'escalier, sa planche n'est pas chargée de loin ({k['id']}, {k['awake']})", failures)
    stand_near(page, -1)
    page.wait_for_timeout(400)
    snap(page, args, "d9-salle-du-roi")
    k0 = foe(page, -1)
    page.wait_for_timeout(2600)
    k1 = foe(page, -1)
    check((k0["gx"], k0["gy"], k1["anim"], k1["mode"]) == (k1["gx"], k1["gy"], "idle", "patrol"), "le roi se tient immobile à sa place", failures)
    page.evaluate("__mem.peak = __mem.live")
    walk_into(page, touch, -1, failures, "rencontre du roi")
    page.wait_for_function(f"{E}.endScreen === 'mort'", timeout=300000)
    page.wait_for_timeout(500)
    snap(page, args, "d10-mort")
    box = page.evaluate("(() => { const b = e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };"
                        " return [b(document.getElementById('niveau')), b(document.querySelector('#niveau .n-go'))]; })()")
    check(box[0] == [0, 0, W, H] and abs(box[1][3] - (H - SAFE["bottom"] - 12)) < 1,
          f"voile de fin sur tout l'écran {box[0]}, bouton dans la zone sûre (bas à {box[1][3]:.0f})", failures)
    txt = " ".join(page.inner_text("#niveau").split())
    check("Tu es mort" in txt and "étage 3 sur 3" in txt, f"écran de mort ({txt})", failures)
    tap_el(page, touch, "#niveau .n-go")
    page.wait_for_function(f"{E}.atCamp && !{E}.paused && !{E}.transition.visible", timeout=60000)
    page.wait_for_timeout(300)
    snap(page, args, "d10b-retour-au-camp")
    check(page.inner_text(".k-go b") == "Descendre" and page.inner_text(".h-or").strip() == "77", "mort : retour au camp, or gardé", failures)
    tap_el(page, touch, ".k-go")
    page.wait_for_function(f"!{E}.atCamp && !{E}.paused && !{E}.transition.visible", timeout=60000)
    g = page.evaluate(f"""({{ floor: {E}.partie.floorIndex, run: {E}.run, gold: {E}.partie.gold, seed: {E}.partie.seed, n: {E}.partie.owned.size,
        worn: {E}.partie.worn, shown: {E}.hero.worn, at: [{E}.player.gx - {E}.floor.start.gx, {E}.player.gy - {E}.floor.start.gy],
        foes: {E}.monsters.map(m => m.id) }})""")
    check(g["floor"] == 0 and g["run"]["level"] == 1 and g["run"]["xp"] == 0 and g["run"]["skills"] == {} and g["run"]["hp"] == 100
          and g["gold"] == 77 and g["seed"] != 5 and g["at"] == [0, 0] and g["foes"][-1] == "jailer"
          and sorted(g["worn"]) == sorted(g["shown"]) == sorted(OUTFIT.split(",")),
          f"mort au 3e étage : étage 0, niveau 1, vie pleine, or et tenue gardés ({g})", failures)
    peak = page.evaluate("__mem.peak") / MB
    check(peak < GPU_BUDGET_MB, f"mémoire GPU réelle, du roi à l'étage 0 : pic {peak:.1f} Mo < {GPU_BUDGET_MB}", failures)
    snap(page, args, "d11-retour-etage-0")
    browser.close()


FACE_CHEST = """(i => { const e = window.__essai, c = window.__coffre = e.floor.chests[i];
    const q = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(d => [c.gx + d[0], c.gy + d[1]]).find(q => !e.blocked(...q)); e.teleport(...q);
    const x = c.gx - q[0], y = c.gy - q[1]; return [(x - y) * 50, (x + y) * 25]; })"""


def open_chest(page, touch, index: int) -> None:
    """Pose le chevalier devant le coffre `index` et marche contre lui, au joystick, jusqu'à ce qu'il s'ouvre."""
    aim = page.evaluate(f"{FACE_CHEST}({index})")
    page.wait_for_timeout(300)
    touch("touchStart", [{"x": STICK_AT[0], "y": STICK_AT[1], "id": 1}])
    touch("touchMove", [{"x": STICK_AT[0] + aim[0], "y": STICK_AT[1] + aim[1], "id": 1}])
    page.wait_for_function("window.__coffre.open", timeout=10000)
    page.wait_for_timeout(120)


def check_loot(pw, base: str, args, failures: list, errors: list) -> None:
    """Coffre → pièce → sac → équipée, visible en exploration et en combat ; sac ouvert : tout est figé."""
    browser, page, touch = open_page(pw, base, args, "auto&graine=11", errors)
    page.wait_for_timeout(500)
    snap(page, args, "h0-depart")
    # Rien d'affiché entre le haut d'écran et l'aide au premier pas ; pas d'ancienne commande.
    middle = page.evaluate("""(() => { const top = document.getElementById('haut').getBoundingClientRect().bottom;
        return [...document.querySelectorAll('#safe *, #erreur')].filter(e => { const r = e.getBoundingClientRect();
          return e.children.length === 0 && r.width && r.height && getComputedStyle(e).display !== 'none' && r.bottom > top && r.top < innerHeight * 2 / 3; }).map(e => e.id || e.className); })()""")
    old = page.evaluate("['aide', 'equipement', 'armes', 'attaque'].filter(i => document.getElementById(i))")
    debug = page.evaluate("getComputedStyle(document.getElementById('debug')).display")
    check(middle == [] and old == [] and debug == "none", f"écran dégagé : rien au milieu ({middle}), anciennes commandes parties ({old}), débogage caché", failures)
    thumb = page.evaluate("(() => { const r = document.getElementById('pouce').getBoundingClientRect(); return [r.top, r.bottom]; })()")
    check(thumb[0] > H * 2 / 3 and thumb[1] < H - SAFE["bottom"], f"aide au premier pas en bas de l'écran ({thumb})", failures)
    # Les monstres n'engagent pas tant qu'on ne le leur demande pas.
    page.evaluate(f"{E}.partie.monsters.forEach(m => {{ m.ai = {{ ...m.ai, calm: 999 }}; }})")
    # Un toucher commencé sur l'icône ne fait jamais naître le joystick.
    r = page.evaluate("(() => { const r = document.getElementById('sac').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width]; })()")
    touch("touchStart", [{"x": r[0], "y": r[1], "id": 1}])
    touch("touchMove", [{"x": r[0] - 60, "y": r[1] - 40, "id": 1}])
    page.wait_for_timeout(200)
    st = page.evaluate(f"[{E}.stickVisible, {E}.player.action, {E}.paused]")
    touch("touchEnd", [])
    check(st == [False, "idle", True] and r[2] >= 44, f"doigt posé sur le sac puis glissé : ni joystick ni marche, sac ouvert ({st})", failures)
    page.wait_for_timeout(200)
    snap(page, args, "h1-sac-debut")
    tap_at(page, touch, W / 2, H * 0.3)
    page.wait_for_timeout(200)
    check(page.evaluate(f"!{E}.paused && !{E}.stickVisible"), "toucher dehors : le sac se ferme, rien d'autre", failures)

    chests = page.evaluate(f"{E}.floor.chests.length")
    seen = []
    for i in range(chests):
        had = page.evaluate(f"({{ n: {E}.partie.owned.size, gold: {E}.partie.gold }})")
        open_chest(page, touch, i)
        text = page.evaluate("document.getElementById('indice').hidden ? '' : document.getElementById('indice').innerText")
        g = page.evaluate(f"({{ owned: [...{E}.partie.owned], gold: {E}.partie.gold, hp: {E}.run.hp }})")
        more = len(g["owned"]) - had["n"]
        seen.append(g["owned"][-1] if more else f"{g['gold'] - had['gold']} or")
        snap(page, args, f"h2-coffre-{i}")
        touch("touchEnd", [])
        check((more == 1) != (20 <= g["gold"] - had["gold"] <= 30) and text.startswith("Trouvé : ") and (more or text.strip() == f"Trouvé : {seen[-1]}") and g["hp"] == 100, f"coffre {i} ouvert en marchant : {seen[-1]}, « {' / '.join(text.split(chr(10)))} », vie inchangée", failures)
        page.wait_for_timeout(1700)
        check(page.evaluate("document.getElementById('indice').hidden"), "« Trouvé » s'efface seul", failures)
    # Une fois sur deux un coffre ne donne que de l'or : le premier est refermé jusqu'à ce qu'il donne une pièce nouvelle.
    for _ in range(20):
        if page.evaluate(f"{E}.partie.owned.size") > 1:
            break
        page.evaluate(f"{E}.floor.chests[0].open = false")
        open_chest(page, touch, 0)
        touch("touchEnd", [])
    snap(page, args, "h2b-piece-trouvee")
    check(page.evaluate("document.getElementById('pouce').hidden"), "aide au premier pas : partie dès la première marche", failures)
    worn = page.evaluate(f"{E}.partie.worn")
    page.wait_for_function(f"{json.dumps(sorted(worn))}.join() === [...{E}.hero.worn].sort().join()", timeout=15000)
    check(len(worn) >= 2, f"emplacement vide : la pièce trouvée est portée aussitôt ({worn})", failures)

    # Une arme de plus au sac (point sur l'icône), monstre à côté : sac ouvert, il est figé ; la hache se porte au sac.
    page.evaluate(f"{E}.gain('hache_double')")
    check(page.evaluate("document.getElementById('sac').classList.contains('neuf')"), "pièce rangée au sac : point sur l'icône", failures)
    stand_near(page, 0)
    snap(page, args, "h3-point-sur-le-sac")
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(200)
    page.evaluate(f"""(() => {{ const e = {E}, m = e.partie.monsters[0], p = e.player;
        m.ai = {{ ...m.ai, gx: p.gx + 0.5, gy: p.gy, mode: 'chase', calm: 0 }}; }})()""")
    before = page.evaluate(f"[{E}.monsters.map(m => [m.gx, m.gy]), {E}.player.gx, {E}.player.gy]")
    touch("touchStart", [{"x": W / 2, "y": H * 0.8, "id": 1}])                  # glisser sur le panneau
    touch("touchMove", [{"x": W / 2 + 60, "y": H * 0.8 - 40, "id": 1}])
    page.wait_for_timeout(600)
    st = page.evaluate(f"[{E}.stickVisible, {E}.player.action, {E}.transition.visible, !document.getElementById('inventaire').hidden]")
    touch("touchEnd", [])
    after = page.evaluate(f"[{E}.monsters.map(m => [m.gx, m.gy]), {E}.player.gx, {E}.player.gy]")
    check(before == after and st == [False, "idle", False, True], f"sac ouvert, monstre au contact : tout est figé, glisser sur le panneau ne fait rien ({st})", failures)
    check(not page.evaluate("document.getElementById('sac').classList.contains('neuf')"), "sac ouvert : le point s'efface", failures)
    n0 = page.evaluate(f"{E}.frames")
    tap_el(page, touch, "[data-piece=hache_double]")
    page.wait_for_function(f"{E}.hero.worn.includes('hache_double')", timeout=15000)
    page.wait_for_timeout(200)
    snap(page, args, "h4-hache-au-sac")
    pressed = page.evaluate("[...document.querySelectorAll('.epee [aria-pressed=true]')].map(b => b.dataset.piece)")
    check(pressed == ["hache_double"] and page.evaluate(f"!!{E}.hero.layers.hache_double.mesh.visible && !{E}.hero.layers.epee_1") and page.evaluate(f"{E}.frames") > n0,
          f"pièce touchée au sac : portée, visible sur le chevalier, la page continue ({pressed})", failures)
    tap_el(page, touch, "#sac")
    page.wait_for_function(f"!!{E}.battle && {E}.battle.mode !== 'intro'", timeout=60000)
    check("hache_double" in page.evaluate(f"{E}.battle.worn"), f"sac fermé : le monstre engage, la hache est portée en combat ({page.evaluate(f'{E}.battle.worn')})", failures)
    page.wait_for_timeout(300)
    snap(page, args, "h5-combat-hache")
    finish_fight(page, touch, args, quick=True)

    # Butin du gardien : sur l'écran de victoire, avant tout le reste.
    page.evaluate(f"""(() => {{ const e = {E}, g = e.floor.guard, q = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(d => [g.gx + d[0], g.gy + d[1]]).find(q => !e.blocked(...q));
        e.partie.monsters.forEach(m => {{ m.alive = false; }}); e.partie.guard.ai = {{ ...e.partie.guard.ai, calm: 0 }}; e.teleport(...q); }})()""")
    pieces = f"Object.values({E}.partie.levels).reduce((a, b) => a + b, 0)"      # une pièce de plus, ou un niveau de plus
    n = page.evaluate(pieces)
    page.wait_for_function(f"!!{E}.battle && {E}.battle.mode !== 'intro'", timeout=60000)
    page.evaluate(f"{E}.combat.finish(true)")
    page.wait_for_function(f"{E}.endScreen === 'victoire'", timeout=20000)
    page.wait_for_timeout(400)
    snap(page, args, "h6-victoire-butin")
    got = page.evaluate(f"({{ n: {pieces}, text: document.querySelector('.n-trouve')?.innerText ?? '' }})")
    check(got["n"] == n + 1 and got["text"].startswith("Trouvé : "), f"gardien vaincu : une pièce, ou un niveau de la sienne, annoncée sur l'écran de victoire ({got['text']!r})", failures)
    finish_fight(page, touch, args)
    page.wait_for_function(f"[...{E}.partie.worn].sort().join() === [...{E}.hero.worn].sort().join()", timeout=15000)

    # Tout possédé : de l'or.
    gold = page.evaluate(f"(() => {{ const e = {E}; for (const p of {json.dumps(ALL_PIECES.split(','))}) {{ e.partie.owned.add(p); e.partie.levels[p] = 5; }} e.floor.chests[0].open = false; return e.partie.gold; }})()")
    open_chest(page, touch, 0)
    text = page.evaluate("document.getElementById('indice').innerText")
    touch("touchEnd", [])
    won = page.evaluate(f"{E}.partie.gold") - gold
    snap(page, args, "h7-coffre-or")
    check(20 <= won <= 30 and text.strip() == f"Trouvé : {won} or" and page.inner_text(".h-or").strip() == str(gold + won), f"toutes les pièces au niveau 5 : le coffre donne de l'or ({text.strip()!r})", failures)
    # L'aide au premier pas ne revient plus, même à la visite suivante.
    page.reload()
    page.wait_for_function("window.__essai && window.__essai.ready", timeout=30000)
    check(page.evaluate("document.getElementById('pouce').hidden"), "visite suivante : plus d'aide au premier pas", failures)
    browser.close()


MAP_BOX = """(() => { const b = id => { const e = document.getElementById(id), r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height, shown: r.width > 0 && getComputedStyle(e).display !== 'none' }; };
    return { mini: b('carte'), full: b('plan'), bag: b('sac'), thumb: b('pouce'), canvas: (r => ({ x: r.x, r: r.right, y: r.y, b: r.bottom }))(document.querySelector('#plan canvas').getBoundingClientRect()) }; })()"""


def map_shown(page) -> list:
    """[mini-carte à l'écran, carte agrandie à l'écran]."""
    return page.evaluate("['carte', 'plan'].map(id => document.getElementById(id).getClientRects().length > 0)")


def map_pixels(page, selector: str) -> dict:
    """Ce qui est vraiment dessiné sur la toile : pixels non vides, et leur milieu (en part de la toile)."""
    return page.evaluate("""s => { const c = document.querySelector(s), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0, x0 = c.width, x1 = -1, y0 = c.height, y1 = -1;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { const x = i / 4 % c.width, y = Math.floor(i / 4 / c.width); n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        return { n, w: c.width, h: c.height, box: [x0, y0, x1, y1] }; }""", selector)


def check_map(pw, base: str, args, failures: list, errors: list) -> None:
    """Mini-carte : découverte en marchant, toucher bref et glissé, cachée en combat, au camp et sac ouvert, tailles d'écran."""
    browser, page, touch = open_page(pw, base, args, "graine=11&auto", errors)
    page.wait_for_timeout(500)
    page.evaluate(f"{E}.partie.monsters.forEach(m => {{ m.ai = {{ ...m.ai, calm: 999 }}; }})")
    middle = lambda: page.evaluate("(() => { const r = document.getElementById('carte').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()")
    known = lambda: page.evaluate(f"({{ n: {E}.map.cells.length, fog: {E}.fog.seen.size, draws: {E}.map.draws, all: {E}.floor.floor.reduce((a, b) => a + b, 0) }})")
    snap(page, args, "m1-carte-depart")
    first, ink = known(), map_pixels(page, "#carte canvas")
    page.wait_for_timeout(700)
    still = known()
    check(map_shown(page) == [True, False] and 0 < first["n"] == first["fog"] < first["all"] / 3 and ink["n"] > 200,
          f"mini-carte au départ : la salle seulement ({first['n']}/{first['all']} cases, {ink['n']} pixels)", failures)
    check(still["draws"] == first["draws"], f"à l'arrêt, elle n'est pas redessinée ({first['draws']} → {still['draws']})", failures)

    # Glissé depuis la carte : marche ; toucher bref : agrandie.
    spot = middle()
    p0 = page.evaluate(f"[{E}.player.gx, {E}.player.gy]")
    touch("touchStart", [{"x": spot[0], "y": spot[1], "id": 1}])
    page.wait_for_timeout(120)
    early = page.evaluate(f"{E}.stickVisible")
    for i in range(1, 6):
        touch("touchMove", [{"x": spot[0] + 10 * i, "y": spot[1] - 4 * i, "id": 1}])
        page.wait_for_timeout(20)
    page.wait_for_timeout(500)
    during = page.evaluate(f"[{E}.stickVisible, {E}.player.action, {E}.map.open]")
    touch("touchEnd", [])
    page.wait_for_timeout(150)
    p1 = page.evaluate(f"[{E}.player.gx, {E}.player.gy]")
    check(not early and during == [True, "walk", False] and p0 != p1 and map_shown(page) == [True, False],
          f"glissé depuis la carte : le chevalier marche, la carte ne s'agrandit pas ({during})", failures)

    # La découverte grandit pendant une vraie marche, dans un couloir.
    door = page.evaluate(f"(() => {{ const f = {E}.floor, r = f.rooms.find(r => r.kind === 'start'), inside = ([x, y]) => x >= r.x - 1 && x <= r.x + r.w && y >= r.y - 1 && y <= r.y + r.h;"
                         " return f.corridors.map(c => inside(c[0]) ? c : inside(c.at(-1)) ? [...c].reverse() : null).find(Boolean); })()")
    page.evaluate("""window.__decouverte = []; (function c() { const m = window.__essai.map; if (__decouverte.at(-1) !== m.cells.length) __decouverte.push(m.cells.length); window.__suivi = requestAnimationFrame(c); })()""")
    walk_to(page, touch, *door[-1])
    page.wait_for_timeout(300)
    steps = page.evaluate("cancelAnimationFrame(window.__suivi), window.__decouverte")
    after = known()
    check(len(steps) >= 3 and steps == sorted(steps) and after["n"] > first["n"] and after["n"] == after["fog"],
          f"la carte se découvre en marchant ({steps})", failures)
    snap(page, args, "m2-carte-couloir")

    # Orientation : le chevalier est au centre, et une case plus haut à l'écran est plus haut sur la carte.
    page.evaluate(f"""(() => {{ const e = {E}, f = e.floor; for (const c of f.corridors.slice(0, -1)) for (const [x, y] of c) f.floor[y * f.w + x] && e.fog.seen.add(`${{x}},${{y}}`);
        for (const r of f.rooms.slice(0, -1)) for (let i = 0; i < r.w * r.h; i++) e.fog.seen.add(`${{r.x + i % r.w}},${{r.y + Math.floor(i / r.w)}}`); }})()""")
    page.wait_for_timeout(200)
    snap(page, args, "m3-carte-exploree")
    tap_at(page, touch, *middle())
    page.wait_for_timeout(250)
    snap(page, args, "m4-carte-agrandie")
    box, full = page.evaluate(MAP_BOX), map_pixels(page, "#plan canvas")
    x0, y0, x1, y1 = full["box"]
    check(map_shown(page)[1] and page.evaluate(f"{E}.paused && {E}.map.open && !{E}.stickVisible") and box["full"]["w"] == W and box["full"]["h"] == H,
          "toucher bref : la carte prend tout l'écran, l'étage est figé, pas de joystick", failures)
    check(x0 > 0 and y0 > 0 and x1 < full["w"] - 1 and y1 < full["h"] - 1 and x1 - x0 > full["w"] * 0.6,
          f"carte agrandie : tout l'étage découvert tient dans l'écran ({full['box']} dans {full['w']} × {full['h']})", failures)
    tap_at(page, touch, W / 2, H * 0.3)
    page.wait_for_timeout(200)
    check(map_shown(page) == [True, False] and not page.evaluate(f"{E}.paused"), "un autre toucher la referme", failures)
    # Refermée d'un toucher sur le sac qu'elle cache, bref ou long : le sac reste fermé, et s'ouvre au toucher suivant.
    bag = page.evaluate("(() => { const r = document.getElementById('sac').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 3 }; })()")
    state = f"[{E}.map.open, {E}.paused, !document.getElementById('inventaire').hidden]"
    for label, hold in (("bref", 60), ("long", 1200)):
        tap_at(page, touch, *middle())
        page.wait_for_function(f"{E}.map.open", timeout=5000)
        page.wait_for_timeout(150)
        touch("touchStart", [bag])
        page.wait_for_timeout(hold)
        touch("touchEnd", [])
        page.wait_for_timeout(400)
        closed = page.evaluate(state)
        tap_el(page, touch, "#sac")
        page.wait_for_timeout(250)
        after = page.evaluate(state)
        tap_el(page, touch, "#sac")
        page.wait_for_timeout(250)
        check(closed == [False, False, False] and after == [False, True, True] and page.evaluate(state) == [False, False, False],
              f"carte refermée d'un toucher {label} sur le sac : il reste fermé ({closed}), puis s'ouvre et se ferme normalement ({after})", failures)
    # Refermée par un glissé : le chevalier part aussitôt.
    tap_at(page, touch, *middle())
    page.wait_for_timeout(200)
    opened = map_shown(page)[1]
    touch("touchStart", [{"x": STICK_AT[0], "y": STICK_AT[1], "id": 1}])
    touch("touchMove", [{"x": STICK_AT[0] + 40, "y": STICK_AT[1], "id": 1}])
    page.wait_for_timeout(250)
    st = page.evaluate(f"[{E}.map.open, {E}.player.action, {E}.stickVisible]")
    touch("touchEnd", [])
    check(opened and st == [False, "walk", True], f"carte agrandie, glissé : elle se referme et le chevalier marche ({st})", failures)

    # Pouce au joystick, second doigt sur la carte : agrandie, le chevalier s'arrête.
    held = {"x": STICK_AT[0] + 45, "y": STICK_AT[1], "id": 1}
    touch("touchStart", [{**held, "x": STICK_AT[0]}])
    touch("touchMove", [held])
    page.wait_for_timeout(150)
    spot = middle()
    touch("touchStart", [held, {"x": spot[0], "y": spot[1], "id": 2}])
    page.wait_for_timeout(60)
    walking = page.evaluate(f"{E}.player.action")
    touch("touchEnd", [])              # Chrome ne dit le second doigt levé qu'avec le premier
    page.wait_for_timeout(200)
    st = page.evaluate(f"[{E}.map.open, {E}.player.action, {E}.stickVisible]")
    tap_at(page, touch, W / 2, H * 0.3)
    page.wait_for_timeout(200)
    check(walking == "walk" and st == [True, "idle", False] and not page.evaluate(f"{E}.map.open"), f"second doigt sur la carte, pouce au joystick : agrandie, le chevalier s'arrête ({walking}, {st})", failures)

    # Sac ouvert : cachée.
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(200)
    hidden = map_shown(page)
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(200)
    check(hidden == [False, False] and map_shown(page) == [True, False], f"sac ouvert : carte cachée, puis de retour ({hidden})", failures)

    # Monstre : seulement en vue.
    foes = lambda: page.evaluate(f"{E}.map.foes.length")
    page.evaluate(f"{E}.teleport({E}.floor.start.gx, {E}.floor.start.gy)")
    page.wait_for_timeout(500)
    away = foes()
    stand_near(page, 0)
    page.wait_for_timeout(400)
    near = foes()
    snap(page, args, "m5-carte-monstre")
    check(away == 0 and near >= 1, f"monstre sur la carte seulement en vue ({away} → {near})", failures)

    # Rencontre : cachée de la transition au dernier écran de fin ; la découverte est gardée.
    seen = known()["n"]
    page.evaluate("""window.__carteVue = []; (function c() { const e = window.__essai; if (e.paused && document.getElementById('carte').getClientRects().length + document.getElementById('plan').getClientRects().length) __carteVue.push(e.endScreen ?? (e.battle ? 'combat' : 'transition')); requestAnimationFrame(c); })()""")
    page.evaluate(f"(() => {{ const e = {E}, m = e.partie.monsters[0]; m.ai = {{ ...m.ai, gx: e.player.gx + 0.4, gy: e.player.gy, mode: 'chase', calm: 0 }}; }})()")
    page.wait_for_function(f"{E}.paused", timeout=20000)
    finish_fight(page, touch, args, quick=True)
    page.wait_for_function(f"!{E}.paused", timeout=60000)
    page.wait_for_timeout(300)
    leaks = page.evaluate("window.__carteVue")
    check(leaks == [] and map_shown(page) == [True, False] and known()["n"] >= seen,
          f"combat et écrans de fin : carte cachée ({leaks}) ; ensuite, découverte gardée ({seen} → {known()['n']} cases)", failures)

    # Escalier ouvert : la carte le dit aussitôt.
    page.evaluate(f"""(() => {{ const e = {E}, s = e.floor.stairs; e.partie.guardAlive = false; s.open = true; e.teleport(...(e.blocked(s.gx + 1, s.gy + 1) ? [s.gx + 1, s.gy] : [s.gx + 1, s.gy + 1])); }})()""")
    page.wait_for_timeout(500)
    check(page.evaluate(f"{E}.map.stairs?.open") is True, "escalier ouvert sur la carte", failures)
    snap(page, args, "m6-carte-escalier")

    # Tailles d'écran : ne touche ni le sac ni l'aide au premier pas, dans la zone sûre ; agrandie, tout tient.
    page.evaluate("document.getElementById('pouce').hidden = false")
    for w, h in ((360, 640), (375, 667), (393, 852), (430, 932)):
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_timeout(300)
        box = page.evaluate(MAP_BOX)
        m, bag, thumb = box["mini"], box["bag"], box["thumb"]
        fits = m["x"] >= 0 and m["b"] <= h - SAFE["bottom"] + 0.5 and m["y"] > h * 0.6 and 90 <= m["w"] <= 100 and m["w"] == m["h"]
        check(fits and m["r"] + 8 <= bag["x"] and m["r"] + 8 <= thumb["x"], f"{w} × {h} : mini-carte de {m['w']:.0f} px dans son coin, loin du sac et de l'aide", failures)
        hero = page.evaluate(f"(() => {{ const e = {E}, p = e.heroOnScreen(); return (p.y + 8) * e.view.scale / e.view.dpr; }})()")
        check(hero < m["y"], f"{w} × {h} : les pieds du chevalier ({hero:.0f}) au-dessus de la carte ({m['y']:.0f})", failures)
        tap_at(page, touch, m["x"] + m["w"] / 2, m["y"] + m["h"] / 2)
        page.wait_for_timeout(250)
        full, box = map_pixels(page, "#plan canvas"), page.evaluate(MAP_BOX)
        x0, y0, x1, y1 = full["box"]
        check(map_shown(page)[1] and x0 > 0 and y0 > 0 and x1 < full["w"] - 1 and y1 < full["h"] - 1 and box["canvas"]["y"] >= SAFE["top"] and box["canvas"]["b"] <= h - SAFE["bottom"],
              f"{w} × {h} : carte agrandie entière ({full['box']} dans {full['w']} × {full['h']})", failures)
        snap(page, args, f"m7-carte-{w}x{h}")
        tap_at(page, touch, w / 2, h * 0.3)
        page.wait_for_timeout(150)
    browser.close()

    # Au camp : ni carte ni toucher qui l'ouvre.
    browser, page, touch = at_camp(pw, base, args, errors)
    camp = map_shown(page)
    tap_at(page, touch, 50, H * 0.45)
    page.wait_for_timeout(150)
    check(camp == [False, False] and map_shown(page) == [False, False], f"au camp : pas de carte ({camp})", failures)
    browser.close()


# À chaque image : le chevalier porte une arme et une seule, du jeu de planches chargé, jamais avec un bouclier si elle est à deux mains.
OUTFIT_WATCH = """(() => { const e = window.__essai, two = { epee_longue: 'epee2', hache_double: 'hache2' }; window.__tenues = { n: 0, bad: [], seen: [] };
    (function look() { const on = Object.entries(e.hero.layers).filter(([, l]) => l.mesh.visible).map(([n]) => n), arms = on.filter(n => /^(epee|hache)_/.test(n));
        const set = e.hero.source.id, text = `${set} ${on}`;
        if (!on.includes('corps') || arms.length !== 1 || (two[arms[0]] ?? 'bouclier') !== set || (set !== 'bouclier' && on.includes('bouclier_1'))) __tenues.bad.push(text);
        if (__tenues.seen.at(-1) !== text) __tenues.seen.push(text);
        __tenues.n++; requestAnimationFrame(look); })(); })()"""


def check_styles(pw, base: str, args, failures: list, errors: list) -> None:
    """Styles d'armes, sans juger la prise de vue : au sac, dans les deux sens (jeu de planches changé d'un coup, même quand un
    fichier tarde ou manque) ; mémoire de chaque style, en exploration et en combat ; tournoiement et riposte à l'écran."""
    browser, page, touch = open_page(pw, base, args, f"sans-monstre&graine=1&tenue={OUTFIT},plastron_1", errors)
    worn = lambda: page.evaluate(f"[[...{E}.partie.worn].sort(), [...{E}.hero.worn].sort()]")
    page.wait_for_function(f"{E}.hero.worn.length === 4", timeout=15000)
    page.evaluate(OUTFIT_WATCH)
    page.evaluate(f"for (const p of {json.dumps(ALL_PIECES.split(','))}) {E}.partie.owned.add(p)")
    folders = lambda: sorted({u.split('/assets/')[1].split('/')[0] for u in page.evaluate("performance.getEntriesByType('resource').map(e => e.name)") if '/assets/hero' in u})
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(300)
    snap(page, args, "s0-sac-au-bouclier")
    notes = page.evaluate("Object.fromEntries([...document.querySelectorAll('.s-piece')].map(b => [b.dataset.piece, b.querySelector('.s-mains')?.textContent ?? '']))")
    cut = page.evaluate("[...document.querySelectorAll('.s-piece')].filter(b => b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight).map(b => b.dataset.piece)")
    check(notes["epee_longue"] == notes["hache_double"] == "À deux mains : retire le bouclier" and not notes["epee_1"] and not cut,
          f"sac, bouclier au bras : les armes à deux mains le disent avant d'être touchées ({notes['epee_longue']!r}), rien de coupé ({cut})", failures)
    # Écran étroit : tout le sac, sans défiler ni couper un mot, quel que soit le style porté.
    page.set_viewport_size({"width": 360, "height": 780})
    narrow = {}
    for n in ("epee_1", "epee_longue", "hache_double", "bouclier_1"):
        tap_el(page, touch, f"[data-piece={n}]")
        page.wait_for_function(f"{E}.hero.worn.includes('{n}')", timeout=20000)
        narrow[n] = page.evaluate("""[document.getElementById('inventaire').scrollHeight - document.getElementById('inventaire').clientHeight,
            [...document.querySelectorAll('.s-piece')].filter(b => b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight).map(b => b.dataset.piece)]""")
    page.set_viewport_size({"width": W, "height": H})
    check(all(v == [0, []] for v in narrow.values()), f"sac à 360 px, onze pièces : rien à faire défiler, rien de coupé ({narrow})", failures)
    before = page.evaluate(f"{E}.gpu.bytes") / MB
    memory = {"bouclier": round(before, 1)}
    for style, (weapon, folder, combat) in TWO_HANDED.items():
        page.evaluate(f"(() => {{ __mem.peak = __mem.live; {E}.hero.source.id; }})()")
        start = page.evaluate("__mem.live") / MB
        tap_el(page, touch, f"[data-piece={weapon}]")
        page.wait_for_function(f"{E}.hero.worn.includes('{weapon}')", timeout=20000)
        page.wait_for_timeout(400)
        snap(page, args, f"s1-{style}-au-sac")
        want = sorted(["casque_1", "plastron_1", weapon])
        memory[style] = round(page.evaluate(f"{E}.gpu.bytes") / MB, 1)
        peak = page.evaluate("__mem.peak") / MB
        check(worn() == [want, want] and memory[style] <= before and peak <= start + 1,
              f"{style} au sac : tenue {want}, sans bouclier, {memory[style]} Mo contre {before:.1f} au bouclier, sans pic en changeant ({start:.1f} → {peak:.1f} Mo)", failures)
        page.wait_for_function(f"performance.getEntriesByType('resource').some(e => e.name.includes('/{combat}/corps.png'))", timeout=15000)
        check(combat in folders(), f"{style} : ses planches de combat partent d'avance", failures)
        note = page.evaluate("document.querySelector('[data-piece=bouclier_1] .s-mains')?.textContent")
        check(note == "Reprend l’Épée rouillée", f"{style} : le bouclier dit quelle arme il remet ({note!r})", failures)
        tap_el(page, touch, "[data-piece=bouclier_1]")
        page.wait_for_function(f"{E}.hero.worn.includes('bouclier_1')", timeout=20000)
        want = sorted(["casque_1", "plastron_1", "epee_1", "bouclier_1"])
        check(worn() == [want, want], f"{style} → bouclier : l'épée à une main revient avec lui ({worn()[1]})", failures)
    # La dernière arme à une main, pas la première.
    for n in ("hache_bucheron", "hache_double", "bouclier_1"):
        tap_el(page, touch, f"[data-piece={n}]")
        page.wait_for_function(f"{E}.hero.worn.includes('{n}')", timeout=20000)
    check("hache_bucheron" in worn()[1], f"le bouclier remet la dernière arme à une main portée ({worn()[1]})", failures)
    # Le corps du jeu tarde (la page a oublié ce jeu en le quittant) : l'ancienne tenue reste entière ; perdu : elle est gardée.
    page.evaluate("""(() => { const f = window.fetch; window.__fetch = f; window.fetch = async (u, o) => {
        if (String(u).includes('hero-epee2/corps.png')) { await new Promise(r => { window.__laisse = r; }); if (window.__perdu) return new Response('absent', { status: 404 }); } return f(u, o); }; })()""")
    tap_el(page, touch, "[data-piece=epee_longue]")
    page.wait_for_timeout(1200)
    waiting = worn()
    page.evaluate("window.__laisse()")
    page.wait_for_function(f"{E}.hero.worn.includes('epee_longue')", timeout=15000)
    check("bouclier_1" in waiting[1] and "hache_bucheron" in waiting[1], f"jeu en retard : l'ancienne tenue reste entière ({waiting[1]}), puis tout change", failures)
    tap_el(page, touch, "[data-piece=bouclier_1]")
    page.wait_for_function(f"{E}.hero.worn.includes('bouclier_1')", timeout=20000)
    page.evaluate("window.__perdu = true; window.__laisse = null")
    known = len(errors)
    tap_el(page, touch, "[data-piece=epee_longue]")
    page.wait_for_function("!!window.__laisse", timeout=10000)
    page.evaluate("window.__laisse()")
    page.wait_for_function("document.getElementById('indice').textContent.includes('Épée longue : chargement impossible')", timeout=10000)
    page.wait_for_timeout(500)
    a, b = worn()
    check(a == b and "bouclier_1" in a and "hache_bucheron" in a, f"jeu perdu : arme et bouclier d'avant gardés, sur le chevalier et dans la partie ({a})", failures)
    errors[known:] = [e for e in errors[known:] if "hero-epee2/corps.png introuvable (404)" not in e]      # l'échec voulu, lui seul
    page.evaluate("window.fetch = window.__fetch; 0")      # 0 : Playwright appellerait la fonction renvoyée
    w = page.evaluate("window.__tenues")
    check(w["n"] > 50 and not w["bad"], f"{w['n']} images : jamais deux jeux mêlés, ni d'arme absente, ni de bouclier à deux mains ({w['bad'][:3]})", failures)
    # Allures d'exploration de chaque style, dans huit directions.
    tap_el(page, touch, "#sac")
    for style, (weapon, _, _) in TWO_HANDED.items():
        page.evaluate(f"{E}.setWorn(['casque_1', 'plastron_1', '{weapon}'])")
        page.wait_for_function(f"{E}.hero.worn.includes('{weapon}')", timeout=20000)
        # Penché sur son épée longue, il cache de dos le bas du heaume derrière ses épaules : l'image entière tombe à 84 %. Un
        # crâne qui perce se voit, lui, dans la moitié haute : elle garde le seuil de check_page.
        for helmet in ("casque_1", "casque_2", "casque_capuche"):
            seen = [page.evaluate(f"{E}.layerCoverage('{helmet}', {d})") for d in range(8)]
            check(min(c["upper"] for c in seen) >= 0.95, f"{style}, étage : {helmet} couvre la tête dans les 8 directions "
                  f"(moitié haute {[round(c['upper'], 2) for c in seen]}, en entier {[round(c['ratio'], 2) for c in seen]})", failures)
        for k, (dx, dy) in enumerate(((50, 0), (0, 50), (-50, 0), (0, -50))):
            page.evaluate(f"{E}.teleport({E}.floor.start.gx, {E}.floor.start.gy)")
            touch("touchStart", [{"x": STICK_AT[0], "y": STICK_AT[1], "id": 1}])
            touch("touchMove", [{"x": STICK_AT[0] + dx, "y": STICK_AT[1] + dy, "id": 1}])
            page.wait_for_timeout(350)
            snap(page, args, f"s2-{style}-marche-{k}")
            touch("touchEnd", [])
    browser.close()

    # Combat : mémoire, tournoiement sur trois créatures, riposte.
    fights = {}
    for style, (weapon, _, combat) in {"bouclier": ("hache_bucheron,bouclier_1", "", "hero-combat"), **TWO_HANDED}.items():
        browser, page = open_battle(pw, base, args, f"combat=ghoul,skeleton,jailer&etage=1&tenue=casque_1,plastron_2,{weapon}", errors)
        page.wait_for_function(f"{BATTLE}.mode === 'choose'", timeout=60000)
        b = page.evaluate(BATTLE)
        fights[style] = round(b["gpu"]["bytes"] / 2 ** 20, 1)
        subs = page.evaluate("[...document.querySelectorAll('#combat .c-actions small')].map(e => e.textContent)")
        over = page.evaluate("[...document.querySelectorAll('#combat .c-actions button')].some(e => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight)")
        check(fights[style] < GPU_BUDGET_MB and b["gpu"]["maxSide"] <= MAX_TEXTURE and sorted(b["worn"]) == sorted(["casque_1", "plastron_2", *weapon.split(",")]) and not over,
              f"combat {style} : {fights[style]} Mo, tenue {b['worn']}, boutons {subs}", failures)
        battle_shot(page, args, f"s3-{style}-combat")
        # « Garde » : la pose change (bouclier levé, arme en travers) et tient jusqu'à l'attaque.
        page.evaluate("(() => { const c = window.__essai.combat; c.auto = { pick: () => 'rien' }; c.act('guard'); })()")
        page.wait_for_timeout(600)
        pose = page.evaluate(f"{BATTLE}.clips.hero")
        battle_shot(page, args, f"s6-{style}-garde")
        check(pose == "block", f"{style} : « Garde » lève la garde à l'écran ({pose})", failures)
        page.wait_for_function(f"{BATTLE}.mode === 'choose'", timeout=60000)
        if style == "hache2":
            page.evaluate("""(() => { const c = window.__essai.combat; window.__vie = c.list.map((f, i) => (i === c.cur ? c.s.ehp : f.ehp));
                c.auto = { pick: () => 'rien' }; c.act('heavy'); })()""")
            page.wait_for_function("(() => { const c = window.__essai.combat; return c.list.every((f, i) => (i === c.cur ? c.s.ehp : f.ehp) < window.__vie[i]); })()", timeout=30000, polling=16)
            labels = page.evaluate(f"{BATTLE}.effects.labels")
            battle_shot(page, args, "s4-tournoiement")
            check(labels >= 3, f"tournoiement : les trois créatures touchées, un chiffre sur chacune ({labels})", failures)
        if style == "epee2":
            page.evaluate("(() => { const c = window.__essai.combat; c.auto = { pick: () => 'light' }; c.act('light'); })()")
            page.wait_for_function(f"{BATTLE}.message === 'Riposte' && {BATTLE}.clips.hero === 'tap'", timeout=60000, polling=16)
            battle_shot(page, args, "s5-riposte")
            check(True, "parade parfaite à l'épée longue : riposte à l'écran", failures)
        browser.close()
    print(f"     mémoire par style (Mo) : étage {memory}, combat goule + squelette + geôlier {fights}")


def check_piece_failure(pw, base: str, args, failures: list) -> None:
    """Pièce de tenue introuvable : la précédente reste portée, dans la partie aussi, avec un mot bref."""
    errs: list = []
    browser, page, touch = open_page(pw, base, args, "sans-monstre&graine=1&tenue=casque_1,epee_1", errs)
    page.route("**/assets/hero/casque_2.png", lambda r: r.fulfill(status=404, body="absent"))
    page.evaluate(f"{E}.partie.owned.add('casque_2')")
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(200)
    tap_el(page, touch, "[data-piece=casque_2]")
    page.wait_for_function("document.getElementById('indice').textContent.includes('impossible')", timeout=10000)
    page.wait_for_timeout(300)
    st = page.evaluate(f"[[...{E}.partie.worn].sort(), [...{E}.hero.worn].sort(), document.querySelector('.casque [aria-pressed=true]').dataset.piece]")
    snap(page, args, "h8-piece-introuvable")
    check(st == [["casque_1", "epee_1"], ["casque_1", "epee_1"], "casque_1"], f"casque introuvable : le précédent reste porté, au sac et sur le chevalier ({st})", failures)
    page.unroute("**/assets/hero/casque_2.png")
    tap_el(page, touch, "[data-piece=casque_2]")
    page.wait_for_function(f"{E}.hero.worn.includes('casque_2')", timeout=15000)
    check(True, "réseau revenu : retoucher la pièce la porte", failures)
    # La seule arme ne se charge pas : elle reste portée dans la partie, et on réessaie.
    page.route("**/assets/hero/epee_1.png", lambda r: r.fulfill(status=404, body="absent"))
    page.goto(f"{base}/essai/index.html#sans-monstre&graine=2")
    page.reload()
    page.wait_for_function("window.__essai && window.__essai.ready", timeout=30000)
    st = page.evaluate(f"[{E}.partie.worn, {E}.hero.worn]")
    page.unroute("**/assets/hero/epee_1.png")
    page.wait_for_function(f"{E}.hero.worn.includes('epee_1')", timeout=15000)
    check(st == [["epee_1"], []], f"seule arme introuvable : gardée dans la partie, montrée dès que le réseau revient ({st})", failures)
    check(not [e for e in errs if "404" not in e and "introuvable" not in e], f"pièce introuvable : aucune autre erreur ({errs})", failures)
    browser.close()


def check_outfit_budget(pw, base: str, args, failures: list, errors: list) -> None:
    """Pire cas : roi, goule et squelette en place, tenue la plus lourde, une armure qui tarde, et l'on essaie armes et
    casques en l'attendant : chacun se montre aussitôt, le pic réel reste sous le budget."""
    browser, page, touch = open_page(pw, base, args, f"graine=1&etage=2&tenue={HEAVIEST}", errors)
    page.evaluate(f"""(() => {{ const e = {E}, g = e.floor.guard, r = e.floor.rooms[g.room];
        for (const n of {json.dumps(ALL_PIECES.split(','))}) e.partie.owned.add(n);
        e.partie.monsters.forEach(m => {{ m.ai = {{ ...m.ai, calm: 999, gx: g.gx, gy: g.gy, patrol: [{{ gx: g.gx, gy: g.gy }}], wp: 0 }}; }});
        e.partie.guard.ai = {{ ...e.partie.guard.ai, calm: 999 }};
        for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (!e.blocked(x, y) && Math.hypot(x - g.gx, y - g.gy) > 1) return e.teleport(x, y); }})()""")
    page.wait_for_function(f"{E}.sheets.length === 3", timeout=30000)
    page.evaluate("""(() => { const f = window.fetch; window.fetch = async (u, o) => {
        if (String(u).includes('hero/plastron_templier.png')) await new Promise(r => { window.__laisse = r; }); return f(u, o); }; })()""")
    page.evaluate("__mem.peak = __mem.live")
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(200)
    tap_el(page, touch, "[data-piece=plastron_templier]")
    shown = []
    for n in ("epee_1", "hache_bucheron", "epee_1", "casque_2", "casque_capuche"):
        tap_el(page, touch, f"[data-piece={n}]")
        page.wait_for_function(f"{E}.hero.worn.includes('{n}')", timeout=10000)
        shown.append(len(page.evaluate(f"{E}.gpu.layers")))
    late = page.evaluate(f"{E}.hero.worn.includes('plastron_2')")
    page.evaluate("window.__laisse()")
    page.wait_for_function(f"{E}.hero.worn.includes('plastron_templier')", timeout=10000)
    peak = page.evaluate("__mem.peak") / MB
    check(late and shown == [5] * 5, f"armure en retard : l'ancienne reste, chaque arme ou casque touché se montre aussitôt ({shown} calques, corps compris)", failures)
    check(peak < GPU_BUDGET_MB, f"mémoire GPU réelle, roi + goule + squelette, essayage avec une planche en retard : pic {peak:.1f} Mo < {GPU_BUDGET_MB}", failures)
    browser.close()


def check_slow_sheet(pw, base: str, args, failures: list) -> None:
    """Planche du geôlier (3,8 Mo) à 80 Ko/s : plus longue que le délai de 30 s, mais vivante ; le gardien arrive, sans échec."""
    errs: list = []
    browser, page, touch = open_page(pw, base, args, "graine=1", errs)
    page.evaluate("""(() => { const f = window.fetch, RATE = 80 * 1024; window.__requetes = 0;
        window.fetch = async (u, o) => { const res = await f(u, o); if (!String(u).includes('jailer/exploration/corps.png')) return res;
          window.__requetes++; const all = new Uint8Array(await res.arrayBuffer()); let at = 0;
          return new Response(new ReadableStream({ async pull(c) { await new Promise(r => setTimeout(r, 500));
            if (at >= all.length) return c.close(); c.enqueue(all.slice(at, at += RATE / 2)); } }), { headers: { 'content-type': 'image/png' } }); }; })()""")
    page.evaluate(f"""(() => {{ const e = {E}, g = e.floor.guard, r = e.floor.rooms[g.room]; e.partie.monsters.forEach(m => {{ m.alive = false; }});
        e.partie.guard.ai = {{ ...e.partie.guard.ai, calm: 999 }};
        for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (!e.blocked(x, y) && Math.hypot(x - g.gx, y - g.gy) > 1) return e.teleport(x, y); }})()""")
    t0 = time.monotonic()
    page.wait_for_function(f"{E}.monsters.find(m => m.index === -1).awake", timeout=120000)
    took, n = time.monotonic() - t0, page.evaluate("window.__requetes")
    shown = page.evaluate("getComputedStyle(document.getElementById('erreur')).display")
    check(took > 31 and n == 1 and shown == "none" and not errs, f"planche du gardien à 80 Ko/s : en place après {took:.0f} s, une seule requête, aucun échec ({n}, {errs})", failures)
    browser.close()


def check_missing_sheet(pw, base: str, args, failures: list) -> None:
    """Planche de la goule introuvable (404) : elle dort (aucune rencontre), message ; puis le réseau revient."""
    errs404: list = []
    browser, page, touch = open_page(pw, base, args, "auto&graine=11", errs404)
    page.route("**/monstres/ghoul/exploration/corps.png", lambda r: r.fulfill(status=404, body="absent"))
    page.evaluate(f"(() => {{ const p = {E}.monsters[0].patrol; {E}.teleport((p[0].gx + p[1].gx) / 2, (p[0].gy + p[1].gy) / 2); }})()")
    page.wait_for_function("getComputedStyle(document.getElementById('erreur')).display !== 'none'", timeout=10000)
    f0 = page.evaluate(f"{E}.frames")
    page.wait_for_timeout(3500)
    st = page.evaluate(f"""({{ foe: {E}.monsters[0], paused: {E}.paused, ui: !document.getElementById('ui').hidden,
        erreur: document.getElementById('erreur').textContent, frames: {E}.frames }})""")
    check(not st["foe"]["awake"] and not st["foe"]["drawn"] and not st["paused"] and st["ui"] and st["frames"] > f0 + 3
          and "pas pu être chargé" in st["erreur"] and "ghoul/exploration/corps.png introuvable" in st["erreur"] and "Impossible de lancer" not in st["erreur"],
          f"planche de la goule en 404 : elle dort, aucune rencontre, message affiché ({st['erreur']!r})", failures)
    page.unroute("**/monstres/ghoul/exploration/corps.png")
    tap_at(page, touch, W / 2, H * 0.25)
    page.wait_for_function(f"{E}.monsters[0].awake", timeout=15000)
    m = foe(page, 0)
    page.wait_for_timeout(200)
    gone = page.evaluate("getComputedStyle(document.getElementById('erreur')).display === 'none'")
    check(gone and m["calm"] > 1.5 and m["mode"] == "patrol",
          f"réseau revenu : toucher la salle recharge la goule, message effacé, calme {m['calm']:.1f} s", failures)
    page.wait_for_function(f"{E}.battle && {E}.battle.mode !== 'end'", timeout=60000)
    check(sorted(page.evaluate(f"{E}.battle.clips")) == ["0", "hero"], "après le nouvel essai, la goule engage et le combat s'ouvre", failures)
    check(not [e for e in errs404 if "404" not in e and "monstre" not in e and "ghoul" not in e],
          f"404 : aucune autre erreur ({errs404})", failures)
    browser.close()


def check_silent_network(pw, base: str, args, failures: list) -> None:
    """Planches dont la requête ne reçoit jamais de réponse : après un combat, l'écran se découvre quand même (3 s au
    plus d'attente), le jeu continue, un message le dit ; la requête abandonnée (30 s), le réseau revenu, tout reprend.
    Puis une planche de combat introuvable : message clair, effacé au combat suivant."""
    errs: list = []
    browser, page, touch = open_page(pw, base, args, "auto&graine=11", errs)
    stand_near(page, 0)
    # Le monstre 1 attend dans la même salle, à plus de 3 cases : sa planche sera demandée après le combat.
    page.evaluate(f"""(() => {{ const e = {E}, [a, b] = e.partie.monsters, p = a.ai.patrol[0], f = e.floor;
        const r = f.rooms.find(r => p.gx >= r.x && p.gx < r.x + r.w && p.gy >= r.y && p.gy < r.y + r.h);
        const free = []; for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (!e.blocked(x, y)) free.push({{ gx: x, gy: y }});
        const far = free.sort((m, n) => Math.hypot(n.gx - p.gx, n.gy - p.gy) - Math.hypot(m.gx - p.gx, m.gy - p.gy))[0];
        a.ai = {{ ...a.ai, gx: p.gx, gy: p.gy, calm: 0 }}; b.ai = {{ ...b.ai, ...far, patrol: [far], wp: 0, calm: 999 }};
        const q = free.find(c => Math.hypot(c.gx - p.gx, c.gy - p.gy) === 1); e.teleport(q.gx, q.gy); }})()""")
    page.wait_for_function(f"{E}.battle && {E}.battle.mode !== 'intro'", timeout=60000)
    held: list = []
    page.route("**/monstres/*/exploration/corps.png", lambda r: held.append(r))        # jamais de réponse
    page.evaluate(f"window.__noir = 0; (function c(t) {{ const n = performance.now(), v = {E}.transition; if (v.cover >= 1) __noir += n - t; requestAnimationFrame(() => c(n)); }})(performance.now())")
    finish_fight(page, touch, args, quick=True, timeout_s=30)
    page.wait_for_timeout(300)
    st = page.evaluate(f"({{ paused: {E}.paused, cover: {E}.transition.visible, noir: __noir, foe: {E}.monsters.find(m => m.index === 1), texte: document.getElementById('erreur').textContent, ui: !document.getElementById('ui').hidden }})")
    snap(page, args, "g1-reseau-muet")
    check(held and not st["paused"] and not st["cover"] and st["ui"] and st["noir"] < 6000 and not st["foe"]["awake"] and "tarde à charger" in st["texte"],
          f"requête sans réponse : écran découvert après {st['noir'] / 1000:.1f} s de noir, monstre endormi, message ({st['texte']!r})", failures)
    page.wait_for_function("document.getElementById('erreur').textContent.includes('pas de réponse')", timeout=45000)
    for route in held:                       # déjà abandonnées par la page : on les ferme côté Playwright
        with contextlib.suppress(Exception):
            route.abort()
    page.unroute("**/monstres/*/exploration/corps.png")
    tap_at(page, touch, W / 2, H * 0.25)
    page.wait_for_function(f"{E}.monsters.find(m => m.index === 1).awake && getComputedStyle(document.getElementById('erreur')).display === 'none'", timeout=15000)
    check(True, "requête abandonnée après 30 s, réseau revenu : le monstre arrive, message effacé", failures)
    # Planche de combat introuvable (le roi, absent de cet étage : celles de l'étage sont chargées d'avance).
    page.evaluate(f"{E}.partie.monsters[1].encounter = {{ foes: [{{ id: 'king' }}], floorIndex: 0 }}")
    page.route("**/monstres/*/corps.png", lambda r: r.fulfill(status=404, body="absent"))
    meet = f"""(() => {{ const e = {E}, b = e.partie.monsters[1], c = b.ai.patrol[0];
        b.ai = {{ ...b.ai, gx: c.gx, gy: c.gy, calm: 0 }};
        const q = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(d => [c.gx + d[0], c.gy + d[1]]).find(q => !e.blocked(...q)); e.teleport(...q); }})()"""
    page.evaluate(meet)
    page.wait_for_function("document.getElementById('erreur').textContent.includes('Le combat')", timeout=30000)
    page.wait_for_function(f"!{E}.paused", timeout=30000)
    text = page.evaluate("document.getElementById('erreur').textContent")
    check("introuvable" in text and "undefined" not in text and "Impossible de lancer" not in text, f"planche de combat introuvable : retour à l'étage, message ({text!r})", failures)
    page.wait_for_function("!document.getElementById('erreur').textContent.includes('Le combat') || getComputedStyle(document.getElementById('erreur')).display === 'none'", timeout=9000)
    check(True, "« Le combat n'a pas pu s'ouvrir » s'efface seul en quelques secondes", failures)
    page.unroute("**/monstres/*/corps.png")
    page.wait_for_function(f"{E}.sheets.length > 0 || {E}.monsters.every(m => !m.awake)", timeout=10000)
    page.evaluate(meet)
    page.wait_for_function(f"!!{E}.battle", timeout=60000)
    check(page.evaluate("getComputedStyle(document.getElementById('erreur')).display === 'none'"), "combat suivant ouvert : message effacé", failures)
    bad = [e for e in errs if "404" not in e and "pas de réponse" not in e and "introuvable" not in e]
    check(not bad, f"réseau muet : aucune autre erreur ({bad})", failures)
    browser.close()


def check_direct_fights(pw, base: str, args, failures: list, errors: list) -> None:
    # Pièce de tenue d'exploration encore en chargement quand le combat commence : il ne l'attend pas ; arrivée
    # pendant le combat, elle reste hors du GPU jusqu'à la fin, puis se montre. Même chose si elle échoue : la tenue du
    # combat est celle de la partie jusqu'au bout, la pièce d'avant est reprise ensuite.
    for lost in (False, True):
        errs: list = []
        browser, page, touch = open_page(pw, base, args, f"sans-monstre&tenue={OUTFIT},plastron_1", errs)
        page.wait_for_timeout(500)
        meta = page.evaluate("fetch('../assets/hero/plastron_2.json').then(r => r.json())")
        piece = meta["atlas"][0] * meta["atlas"][1] * 4
        page.evaluate("""lost => { const f = window.fetch; window.__arrive = false; window.fetch = async (u, o) => {
            if (!String(u).includes('/hero/plastron_2.png')) return f(u, o);
            await new Promise(r => setTimeout(r, 12000)); window.__arrive = true;
            return lost ? new Response('absent', { status: 404 }) : f(u, o); }; }""", lost)
        page.evaluate(f"void {E}.setWorn([...{E}.hero.worn.filter(n => !n.startsWith('plastron')), 'plastron_2'])")
        page.evaluate(f"void {E}.openBattle({{ foes: ['ghoul'] }})")
        page.wait_for_function(f"!!{E}.battle", timeout=11000)
        early = not page.evaluate("window.__arrive")
        page.wait_for_function("window.__arrive", timeout=30000)
        page.wait_for_timeout(1500)
        during = [e for e in page.evaluate("__mem.log") if e["battle"] and e["bytes"] == piece]
        st = page.evaluate(f"({{ battle: [...{E}.battle.worn].sort(), game: [...{E}.partie.worn].sort(), layer: !!{E}.hero.layers.plastron_2 }})")
        check(early and not during and st["battle"] == st["game"] and "plastron_2" in st["game"] and not st["layer"],
              f"pièce {'perdue' if lost else 'arrivée'} pendant le combat : combat ouvert sans l'attendre, rien envoyé au GPU "
              f"({len(during)}), même tenue au combat et dans la partie ({st})", failures)
        page.evaluate(f"{E}.combat.finish(true)")
        want = "plastron_1" if lost else "plastron_2"
        page.wait_for_function(f"!{E}.battle && {E}.hero.worn.includes('{want}') && {E}.partie.worn.includes('{want}') && {E}.partie.worn.length === 4", timeout=20000)
        check(sorted(page.evaluate(f"{E}.gpu.layers")) == sorted(["corps", *OUTFIT.split(","), want]), f"après le combat : {want} sur le chevalier et dans la partie", failures)
        check(not [e for e in errs if "404" not in e and "introuvable" not in e], f"aucune autre erreur ({errs})", failures)
        browser.close()

    # `#combat=skeleton` : un combat s'ouvre directement, hors de la partie.
    browser, page, touch = open_page(pw, base, args, "combat=skeleton&graine=2", errors)
    page.wait_for_function(f"{E}.battle && {E}.battle.mode === 'choose'", timeout=60000)
    # Son : aucun toucher avant le combat, donc les tambours du premier bars() sont demandés sans contexte
    # audio ; ils démarrent au premier toucher de la couche de combat.
    a0 = page.evaluate("__audio")
    tap_at(page, touch, W / 2, H * 0.3)
    page.wait_for_timeout(4000)
    a1 = page.evaluate("__audio")
    # Coups graves aux battements 0, 3, 6 et 8 (300 ms chacun), relevés dans la page. Une machine chargée retarde
    # tel ou tel coup, mais l'écart au rythme ne dépasse pas un battement (à 230 ms, il atteindrait 560 ms).
    gaps = [b - a for a, b in zip(a1["drums"], a1["drums"][1:])][:3]
    late = [t - 300 * beat for t, beat in zip(a1["drums"], (0, 3, 6, 8))]
    rhythm = len(late) == 4 and max(late) - min(late) <= 300
    check(a0["made"] == 0 and a1["made"] == 1 and a1["by"][0] in ("pointerup", "click") and rhythm,
          f"son débloqué au premier toucher du combat, tambours démarrés ensuite, au bon rythme (écarts {gaps} ms ; {a0} → {a1})", failures)
    name = page.inner_text("#combat .c-nom")
    check("quelette" in name, f"#combat=skeleton : combat ouvert directement ({name})", failures)
    browser.close()


# --- camp --------------------------------------------------------------------------------------------------------------

SAVE_KEY = "donjon.sauvegarde"
BEFORE_CAMP = "8fec1a4"             # dernier jeu qui s'ouvre sur l'étage
PIECES = ALL_PIECES.split(",")


def a_save(**more) -> dict:
    """Sauvegarde valable : épée rouillée seule, sans partie en cours ; `more` : ce qui change."""
    return {"v": 1, "gold": 0, "owned": ["epee_1"], "levels": {"epee_1": 1}, "worn": ["epee_1"], "oneHanded": "epee_1", "cycle": 0, "run": None, **more}


def at_camp(pw, base: str, args, errors: list, save=None, hash_: str = "sans-monstre", size: tuple = (W, H, DPR), setup=lambda page: None):
    """Le jeu comme le joueur l'ouvre, au camp ; `save` : sauvegarde déjà là (objet, ou texte brut). Une seule fois : une page
    rechargée retrouve la sienne."""
    browser, page, touch = new_page(pw, args, errors)
    if size != (W, H, DPR):
        page.set_viewport_size({"width": size[0], "height": size[1]})
    if save is not None:
        text = save if isinstance(save, str) else json.dumps(save)
        page.add_init_script(f"if (!localStorage.getItem('pose')) {{ localStorage.setItem('pose', '1'); localStorage.setItem('{SAVE_KEY}', {json.dumps(text)}); }}")
    setup(page)
    page.goto(f"{base}/essai/index.html#{hash_}")
    page.wait_for_function(READY, timeout=60000)
    return browser, page, touch


def saved(page) -> dict:
    return page.evaluate(f"JSON.parse(localStorage.getItem('{SAVE_KEY}'))")


def leave_camp(page, touch) -> None:
    tap_el(page, touch, ".k-go")
    page.wait_for_function(f"!{E}.atCamp && !{E}.paused && !{E}.transition.visible", timeout=60000)


def reopen(page) -> None:
    """Page fermée, puis rouverte."""
    page.reload()
    page.wait_for_function(READY, timeout=60000)


def check_camp(pw, base: str, args, failures: list) -> None:
    """Le camp, la forge et le sac à six tailles d'écran : premier écran, tout dans la zone sûre et sous le pouce, rien de coupé."""
    errs: list = []
    levels = {**{p: 1 for p in PIECES}, "casque_1": 3, "epee_longue": 2, "plastron_2": 5}
    run = {"seed": 8, "floorIndex": 1, "hp": 64, "level": 4, "xp": 3, "skills": {}, "taken": []}
    rich = a_save(gold=60, owned=PIECES, levels=levels, worn=HEAVIEST.split(","), cycle=1, run=run)
    for w, h in ((320, 568), (360, 640), (393, 659), (393, 852), (412, 915), (430, 932)):
        browser, page, touch = at_camp(pw, base, args, errs, rich, size=(w, h))
        name = f"{w}×{h}"
        page.wait_for_function(f"{E}.floorLoaded", timeout=60000)
        page.wait_for_timeout(300)
        img = snap(page, args, f"k1-camp-{w}x{h}")
        # Rien de noir entre le chevalier et les boutons : les dalles se voient jusqu'à 60 px (CSS) d'eux au moins.
        top = page.evaluate("document.querySelector('.k-go').getBoundingClientRect().top")
        strip = img[round((top - 90) * DPR):round((top - 60) * DPR)].max(axis=2)
        check((strip > 40).mean() > 0.3, f"{name} : dalles jusqu'aux boutons ({(strip > 40).mean():.0%} de pixels éclairés juste au-dessus)", failures)
        st = page.evaluate(f"""({{ camp: {E}.atCamp, go: document.querySelector('.k-go').innerText, cycle: document.querySelector('.k-cycle').textContent, gold: document.querySelector('.h-or').innerText.trim(),
            life: getComputedStyle(document.querySelector('.h-vie')).display, seen: document.querySelector('.h-vie').getBoundingClientRect().width, game: [{E}.game.w, {E}.game.h], gpu: {E}.gpu.bytes }})""")
        check(st["camp"] and st["go"].split("\n")[0] == "Reprendre l’étage 2" and "64 / " in st["go"] and st["cycle"] == "Cycle 2" and st["gold"] == "60" and st["seen"] == 0,
              f"{name} : camp d'abord, reprise, or et cycle ({st})", failures)
        check(st["gpu"] < GPU_BUDGET_MB * MB, f"{name} : mémoire au camp, étage chargé derrière, tenue la plus lourde : {st['gpu'] / MB:.1f} Mo", failures)
        boxes = page.evaluate("[...document.querySelectorAll('#camp button, #sac')].map(b => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom, b.id !== 'sac' && b.scrollWidth > b.clientWidth]; })")
        check(len(boxes) == 3 and all(b[2] - b[0] >= 44 and b[3] - b[1] >= 44 and b[0] >= 0 and b[2] <= w and b[1] >= h * 0.6 and b[3] <= h - SAFE["bottom"] and not b[4] for b in boxes),
              f"{name} : trois boutons dans le bas de la zone sûre ({[[round(v) for v in b[:4]] for b in boxes]})", failures)
        cut = """sel => { const root = document.querySelector(sel).getBoundingClientRect(), out = [...document.querySelectorAll(sel + ' button, ' + sel + ' li')].filter(b => b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight);
            return { y: root.y, b: root.bottom, cut: out.map(b => b.innerText), camp: [...document.querySelectorAll('#camp button')].filter(b => b.offsetParent).length }; }"""
        tap_el(page, touch, ".k-forge")
        page.wait_for_timeout(300)
        snap(page, args, f"k2-forge-{w}x{h}")
        f = page.evaluate(cut, "#forge")
        rows = page.evaluate("[...document.querySelectorAll('#forge li')].map(l => [l.querySelector('.f-nom').textContent, l.querySelector('button').innerText.replace('\\n', ' '), l.querySelector('button').disabled])")
        check(f["y"] > h * 0.2 and f["b"] <= h - SAFE["bottom"] + 0.5 and not f["cut"] and f["camp"] == 0 and len(rows) == len(PIECES) and rows[1][1].startswith("Niveau max") and ["Plaques runiques", "Il manque 10 or 70 or", True] in rows,
              f"{name} : forge entière, rien de coupé ({f}, {rows[:3]})", failures)
        tap_el(page, touch, "#sac")
        page.wait_for_timeout(300)
        snap(page, args, f"k3-sac-{w}x{h}")
        b = page.evaluate(cut, "#inventaire")
        check(not b["cut"] and b["camp"] == 0 and not page.evaluate(f"{E}.forgeOpen"), f"{name} : le sac remplace la forge, rien de coupé ({b})", failures)
        tap_at(page, touch, w / 2, h * 0.12)
        page.wait_for_timeout(200)
        check(page.evaluate(f"document.getElementById('inventaire').hidden && {E}.atCamp"), f"{name} : toucher dehors ferme le sac, on reste au camp", failures)
        browser.close()
    # Rendu net et feu qui vacille.
    browser, page, touch = at_camp(pw, base, args, errs)
    page.wait_for_timeout(500)
    page.evaluate("document.getElementById('ui').style.visibility = 'hidden'")
    shots = [snap(page, args, "k4-camp-neuf-jeu")]
    for _ in range(4):
        page.wait_for_timeout(180)
        shots.append(snap(page, args, "k4-camp-neuf-jeu"))
    page.evaluate("document.getElementById('ui').style.visibility = ''")
    sharp = blocks_uniform(shots[0], SCALE)
    ground = [float(s[1350:1450, 230:480].mean()) for s in shots]
    check(sharp == 1.0, f"camp net : {sharp:.4%} des pixels de jeu en blocs uniformes", failures)
    check(max(ground) - min(ground) > 0.5, f"le feu vacille sur les dalles (lumière moyenne {[round(g, 1) for g in ground]})", failures)
    snap(page, args, "k4-camp-neuf")
    check(page.inner_text(".k-go b") == "Descendre" and page.inner_text(".k-cycle") == "" and page.evaluate(f"localStorage.getItem('{SAVE_KEY}')") is None,
          "première visite : « Descendre », pas de cycle, rien d'enregistré avant de jouer", failures)
    browser.close()
    check(not errs, f"camp : aucune erreur console ({errs})", failures)


def check_camp_save(pw, base: str, args, failures: list) -> None:
    """Camp → étage → page fermée à tout moment → reprise au début de l'étage : ni pièce ni or perdus ou doublés. Mort et roi → camp."""
    errs: list = []
    browser, page, touch = at_camp(pw, base, args, errs, hash_="auto&camp&graine=11")
    leave_camp(page, touch)
    s = saved(page)
    check(s["run"]["floorIndex"] == 0 and s["run"]["hp"] == 100 and s["run"]["taken"] == [], f"départ : début de l'étage enregistré ({s['run']})", failures)
    page.evaluate(f"{E}.partie.monsters.forEach(m => {{ m.ai = {{ ...m.ai, calm: 999 }}; }})")
    open_chest(page, touch, 0)
    touch("touchEnd", [])
    after = saved(page)
    check(after["run"]["taken"] == [0] and (after["gold"] > 0 or len(after["owned"]) > 1), f"coffre ouvert : son butin et le coffre enregistrés ({after['gold']} or, {after['owned']})", failures)
    # Trois reprises de suite : toujours le même butin, le coffre reste ouvert.
    for _ in range(3):
        reopen(page)
        label = page.inner_text(".k-go b")
        leave_camp(page, touch)
    again = saved(page)
    check(label == "Reprendre l’étage 1" and again == after and page.evaluate(f"{E}.floor.chests[0].open && {E}.partie.seed") == after["run"]["seed"],
          "trois reprises : même donjon, coffre vide, rien de perdu ni de doublé", failures)

    # Page fermée en plein combat : le monstre et la vie reviennent, l'or reste.
    page.evaluate(f"{E}.partie.monsters.forEach(m => {{ m.ai = {{ ...m.ai, calm: 0 }}; }})")
    meet = f"""(i => {{ const e = {E}, m = i < 0 ? e.partie.guard : e.partie.monsters[i], c = m.ai.patrol[0]; m.ai = {{ ...m.ai, gx: c.gx, gy: c.gy, calm: 0 }};
        const q = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(d => [c.gx + d[0], c.gy + d[1]]).find(q => !e.blocked(...q)); e.teleport(...q); }})"""
    page.evaluate(f"{meet}(0)")
    page.wait_for_function(f"!!{E}.battle && {E}.battle.mode !== 'intro'", timeout=60000)
    reopen(page)
    check(saved(page) == after and page.evaluate(f"{E}.atCamp"), "page fermée en plein combat : reprise au début de l'étage, rien de perdu", failures)
    # Page fermée sur l'écran de victoire du gardien, puis pendant le volet.
    leave_camp(page, touch)
    page.evaluate(f"{meet}(-1)")
    page.wait_for_function(f"!!{E}.battle && {E}.battle.mode !== 'intro'", timeout=60000)
    page.evaluate(f"{E}.combat.finish(true)")
    page.wait_for_function(f"{E}.endScreen === 'victoire'", timeout=30000)
    won = saved(page)
    count = lambda s: sum(s["levels"].values())
    reopen(page)
    back = saved(page)
    leave_camp(page, touch)
    opened = page.evaluate(f"!{E}.partie.guardAlive && !{E}.blocked({E}.floor.stairs.gx, {E}.floor.stairs.gy) && !{E}.monsters.some(m => m.index === -1)")
    check(won == back and set(won["run"]["taken"]) == {0, "guard"} and won["gold"] >= after["gold"] and count(won) == count(after) + 1 and opened,
          f"page fermée sur la victoire du gardien : sa pièce gardée une fois ({count(after)} → {count(back)} niveaux de pièces), escalier ouvert à la reprise", failures)
    s = page.evaluate(f"{E}.floor.stairs")
    page.evaluate(f"{E}.partie.monsters.forEach(m => {{ m.alive = false; }})")
    page.evaluate(f"{E}.run.hp = 57")
    page.evaluate(f"{E}.teleport({s['gx']}, {s['gy']})")
    page.wait_for_function(f"{E}.partie.floorIndex === 1", timeout=20000)
    reopen(page)                                            # dès l'arrivée, planches en route
    check(page.inner_text(".k-go").startswith("Reprendre l’étage 2") and "57 / " in page.inner_text(".k-go"), f"page fermée en arrivant à l'étage 2 : c'est lui qui reprend ({page.inner_text('.k-go')!r})", failures)

    # Mort : la partie est finie dès l'écran de mort, même page fermée là.
    leave_camp(page, touch)
    gold = saved(page)["gold"]
    page.evaluate(f"{meet}(0)")
    page.wait_for_function(f"!!{E}.battle && {E}.battle.mode !== 'intro'", timeout=60000)
    page.evaluate(f"{E}.combat.finish(false)")
    page.wait_for_function(f"{E}.endScreen === 'mort'", timeout=30000)
    dead = saved(page)
    reopen(page)
    check(dead["run"] is None and dead["gold"] == gold and page.inner_text(".k-go b") == "Descendre" and page.inner_text(".h-or").strip() == str(gold),
          f"page fermée sur l'écran de mort : camp, « Descendre », {gold} or gardés", failures)
    browser.close()

    # Roi vaincu : cycle 2, au camp ; ses ennemis sont plus forts.
    king = a_save(gold=10, owned=PIECES, levels={p: 1 for p in PIECES}, worn=OUTFIT.split(","), run={"seed": 5, "floorIndex": 2, "hp": 90, "level": 5, "xp": 0, "skills": {}, "taken": []})
    browser, page, touch = at_camp(pw, base, args, errs, king, hash_="auto")
    leave_camp(page, touch)
    page.evaluate(f"{meet}(-1)")
    page.wait_for_function(f"!!{E}.battle && {E}.battle.mode !== 'intro'", timeout=60000)
    page.evaluate(f"{E}.combat.finish(true)")
    page.wait_for_function(f"{E}.endScreen === 'victoire'", timeout=30000)
    s = saved(page)
    finish_fight(page, touch, args, timeout_s=60)
    page.wait_for_timeout(300)
    snap(page, args, "k5-camp-cycle-2")
    check(s["run"] is None and s["cycle"] == 1 and page.evaluate(f"{E}.atCamp") and page.inner_text(".k-cycle") == "Cycle 2" and saved(page) == s,
          f"roi vaincu : enregistré avant l'écran de fin, puis camp, « Cycle 2 »", failures)
    leave_camp(page, touch)
    check(saved(page)["run"]["floorIndex"] == 0 and saved(page)["cycle"] == 1, "cycle 2 : la partie suivante commence à l'étage 1", failures)
    browser.close()

    # Sauvegardes abîmées : réparées, jamais d'écran noir.
    wild = {"v": 99, "gold": -5, "owned": ["epee_1", "casque_9", "plastron_1", 4], "levels": {"plastron_1": 77}, "worn": ["casque_9", "plastron_1"], "cycle": "x", "run": {"seed": 1.5, "floorIndex": 9}}
    for label, bad, pieces in (("illisible", "{oups", ["epee_1"]), ("absurde", wild, ["epee_1", "plastron_1"]), ("vide", "null", ["epee_1"])):
        browser, page, touch = at_camp(pw, base, args, errs, bad)
        leave_camp(page, touch)
        s = saved(page)
        check(sorted(s["worn"]) == pieces and s["gold"] == 0 and s["run"]["floorIndex"] == 0, f"sauvegarde {label} : réparée ({s['worn']}, {s['levels']}), le jeu commence", failures)
        browser.close()
    # Stockage interdit, puis plein.
    for label, script in (("interdit", "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('interdit', 'SecurityError'); } })"),
                          ("plein", "Storage.prototype.setItem = () => { throw new DOMException('plein', 'QuotaExceededError'); }")):
        browser, page, touch = at_camp(pw, base, args, errs, setup=lambda page: page.add_init_script(script))
        page.wait_for_function("document.getElementById('indice').textContent === 'Sauvegarde impossible sur ce téléphone' && !document.getElementById('indice').hidden", timeout=5000)
        snap(page, args, f"k5b-stockage-{label}")
        page.evaluate("window.__dit = 0; new MutationObserver(() => { if (document.getElementById('indice').textContent.startsWith('Sauvegarde')) __dit++; }).observe(document.getElementById('indice'), { childList: true })")
        page.wait_for_function("document.getElementById('indice').hidden", timeout=8000)
        leave_camp(page, touch)
        page.wait_for_timeout(5000)
        check(page.evaluate(f"{E}.partie.floorIndex") == 0 and page.evaluate("__dit") == 0, f"stockage {label} : dit une seule fois, au camp ; le jeu marche sans sauvegarde", failures)
        browser.close()
    check(not errs, f"sauvegarde : aucune erreur console ({errs})", failures)


def second_tab(page, args, errors: list, base: str):
    """Un autre onglet du même navigateur, au camp : même sauvegarde."""
    tab = page.context.new_page()
    if args.three:
        tab.route(CDN, lambda r: r.fulfill(path=str(args.three), content_type="text/javascript"))
    tab.on("pageerror", lambda e: errors.append(str(e)))
    tab.goto(f"{base}/essai/index.html#sans-monstre")
    tab.wait_for_function(READY, timeout=60000)
    cdp = page.context.new_cdp_session(tab)
    return tab, lambda kind, pts: cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": pts})


def check_camp_tabs(pw, base: str, args, failures: list) -> None:
    """Deux vrais onglets : la sauvegarde la plus récente n'est jamais écrasée, même par un onglet qui n'a pas reçu l'évènement."""
    errs: list = []
    for frozen in (False, True):
        how = "onglet gelé, sans évènement" if frozen else "évènement reçu"
        a_setup = (lambda page: page.add_init_script("addEventListener('storage', e => e.stopImmediatePropagation(), true)")) if frozen else (lambda page: None)
        browser, a, touch_a = at_camp(pw, base, args, errs, a_save(gold=100), setup=a_setup)
        b, touch_b = second_tab(a, args, errs, base)
        tap_el(b, touch_b, ".k-forge")
        b.wait_for_timeout(500)
        tap_el(b, touch_b, "[data-forge=epee_1]")
        b.wait_for_timeout(300)
        bought = saved(b)
        tap_el(b, touch_b, "[data-fermer]")
        b.wait_for_timeout(200)
        a.bring_to_front()
        a.wait_for_timeout(300)
        if not frozen:
            check(a.inner_text(".h-or").strip() == "70" and a.evaluate(f"{E}.partie.levels.epee_1") == 2, f"deux onglets, {how} : l'achat de l'un apparaît au camp de l'autre", failures)
        leave_camp(a, touch_a)
        s = saved(a)
        check(bought["gold"] == 70 and s["gold"] == 70 and s["levels"]["epee_1"] == 2 and s["run"] is not None, f"deux onglets, {how} : descendre dans l'un garde l'achat fait dans l'autre ({s['gold']} or, niveau {s['levels']['epee_1']})", failures)
        # L'autre onglet, resté au camp, reprend la partie : le premier s'arrête, n'écrit plus, et propose de la reprendre ici.
        b.bring_to_front()
        b.wait_for_timeout(300)
        label = b.inner_text(".k-go b")
        leave_camp(b, touch_b)
        open_chest(b, touch_b, 0)
        touch_b("touchEnd", [])
        newest = saved(b)
        a.bring_to_front()
        a.evaluate(f"{E}.partie.gold = 5000")
        a.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        a.wait_for_function("!document.getElementById('recharger').hidden", timeout=5000)
        a.wait_for_timeout(300)
        snap(a, args, f"k10-reprendre-ici{'-gele' if frozen else ''}")
        text = a.inner_text("#recharger")
        check(label == "Reprendre l’étage 1" and text.startswith("Reprendre ici") and saved(a) == newest, f"deux onglets, {how} : la partie reprise ailleurs arrête celle d'ici ({text!r}), rien d'écrasé", failures)
        tap_at(a, touch_a, W / 2, H / 2)
        a.wait_for_function(f"{READY} && document.getElementById('recharger').hidden", timeout=60000)
        leave_camp(a, touch_a)
        check(saved(a) == newest and a.evaluate(f"{E}.floor.chests[0].open"), f"deux onglets, {how} : « Reprendre ici » repart de la plus récente", failures)
        browser.close()
    check(not errs, f"deux onglets : aucune erreur console ({errs})", failures)


def check_camp_forge(pw, base: str, args, failures: list) -> None:
    """Forge : double toucher, or, sauvegarde, dégâts plus forts au combat ; tenue changée pendant qu'une planche se charge."""
    errs: list = []
    browser, page, touch = at_camp(pw, base, args, errs, a_save(gold=200, owned=PIECES, levels={p: 1 for p in PIECES}), hash_="auto")
    atk0 = page.evaluate("import('./combat/styles.js').then(m => m.statsFor(['epee_1'], { epee_1: 1 }).atk)")
    tap_el(page, touch, ".k-forge")
    page.wait_for_timeout(200)
    tap_el(page, touch, "[data-forge=epee_1]")
    tap_el(page, touch, "[data-forge=epee_1]")
    page.wait_for_timeout(100)
    snap(page, args, "k6-forge-achat")
    s = saved(page)
    check(s["levels"]["epee_1"] == 2 and s["gold"] == 170 and page.inner_text(".h-or").strip() == "170", f"double toucher sur « Améliorer » : un seul achat, enregistré ({s['gold']} or, niveau {s['levels']['epee_1']})", failures)
    page.wait_for_timeout(900)
    for _ in range(4):                                       # tant que l'or suffit, un achat par toucher
        tap_el(page, touch, "[data-forge=epee_1]")
        page.wait_for_timeout(900)
    s = saved(page)
    text = page.inner_text("[data-forge=epee_1]")
    check(s["levels"]["epee_1"] == 3 and s["gold"] == 80 and "Il manque" in text, f"plus assez d'or : bouton inactif, il dit ce qui manque ({text!r}, {s['gold']} or)", failures)
    tap_el(page, touch, "[data-fermer]")
    page.wait_for_timeout(200)
    check(page.evaluate(f"!{E}.forgeOpen && {E}.atCamp"), "« Fermer la forge » : retour aux choix du camp", failures)
    leave_camp(page, touch)
    page.evaluate(f"""(() => {{ const e = {E}, m = e.partie.monsters[0], c = m.ai.patrol[0]; m.ai = {{ ...m.ai, gx: c.gx, gy: c.gy, calm: 0 }};
        const q = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(d => [c.gx + d[0], c.gy + d[1]]).find(q => !e.blocked(...q)); e.teleport(...q); }})()""")
    page.wait_for_function(f"!!{E}.battle && {E}.battle.mode !== 'intro'", timeout=60000)
    atk = page.evaluate(f"{E}.combat.stats?.atk ?? {E}.combat.hero?.stats?.atk ?? null")
    check(atk is not None and atk > atk0 * 1.1, f"épée au niveau 3 : dégâts du combat ×{atk} (niveau 1 : ×{atk0})", failures)
    browser.close()

    # Double hache choisie au camp, sa planche en route : on descend quand même ; elle arrive sur l'étage, d'un coup.
    held: list = []
    browser, page, touch = at_camp(pw, base, args, errs, a_save(gold=500, owned=PIECES, levels={p: 1 for p in PIECES}, worn=OUTFIT.split(",")),
                                   setup=lambda page: page.route("**/hero-hache2/corps.png", lambda r: held.append(r)))
    page.evaluate(OUTFIT_WATCH)
    tap_el(page, touch, "#sac")
    page.wait_for_timeout(200)
    tap_el(page, touch, "[data-piece=hache_double]")
    page.wait_for_timeout(300)
    check(saved(page)["worn"] == ["casque_1", "hache_double"] and saved(page)["oneHanded"] == "epee_1", f"tenue changée au camp : enregistrée aussitôt ({saved(page)['worn']})", failures)
    tap_at(page, touch, W / 2, H * 0.2)
    page.wait_for_timeout(200)
    tap_el(page, touch, ".k-forge")
    page.wait_for_timeout(200)
    tap_el(page, touch, "[data-forge=hache_double]")
    page.wait_for_timeout(200)
    tap_el(page, touch, "[data-fermer]")
    page.wait_for_timeout(200)
    leave_camp(page, touch)
    before = page.evaluate(f"{E}.hero.worn")
    for r in held:
        r.continue_()
    page.unroute("**/hero-hache2/corps.png")
    page.wait_for_function(f"{E}.hero.worn.includes('hache_double')", timeout=20000)
    page.wait_for_timeout(300)
    snap(page, args, "k7-hache-arrivee-a-l-etage")
    w = page.evaluate("window.__tenues")
    check("hache_double" not in before and not w["bad"] and saved(page)["levels"]["hache_double"] == 2 and saved(page)["gold"] == 450,
          f"planche en route pendant la forge et la descente : tenue d'avant gardée, puis la hache d'un coup ({w['n']} images, {w['bad'][:2]})", failures)
    reopen(page)
    page.wait_for_function(f"{E}.hero.worn.includes('hache_double')", timeout=20000)
    page.wait_for_timeout(300)
    snap(page, args, "k8-camp-hache")
    check(page.evaluate(f"{E}.atCamp && {E}.hero.source.id") == "hache2", "au camp, le chevalier dans sa tenue à deux mains", failures)
    browser.close()
    check(not errs, f"forge : aucune erreur console ({errs})", failures)


def check_camp_network(pw, base: str, args, failures: list) -> None:
    """Étage ou image du camp perdus ; premier affichage à 10 Mbit/s, au camp et droit sur l'étage, même tenue."""
    errs: list = []
    browser, page, touch = at_camp(pw, base, args, errs, setup=lambda page: page.route("**/decor/tonneau.png", lambda r: r.abort()))
    page.wait_for_timeout(500)
    tap_el(page, touch, ".k-go")
    page.wait_for_function("document.getElementById('erreur').textContent.includes('L’étage n’a pas pu être chargé')", timeout=30000)
    page.wait_for_function(f"!{E}.transition.visible", timeout=10000)
    page.wait_for_timeout(200)
    snap(page, args, "k9-etage-perdu")
    st = page.evaluate(f"[{E}.atCamp, !document.getElementById('ui').hidden, localStorage.getItem('{SAVE_KEY}')]")
    page.unroute("**/decor/tonneau.png")
    leave_camp(page, touch)
    check(st == [True, True, None] and page.evaluate("getComputedStyle(document.getElementById('erreur')).display") == "none",
          f"fichier de l'étage perdu : retour au camp, message, aucune partie entamée ({st}) ; nouvel essai : l'étage s'ouvre, message effacé", failures)
    browser.close()
    browser, page, touch = at_camp(pw, base, args, errs, setup=lambda page: page.route("**/fonds/camp.png", lambda r: r.abort()))
    check(page.evaluate(f"{E}.atCamp"), "image du camp perdue : le camp s'ouvre sur un fond uni", failures)
    leave_camp(page, touch)
    browser.close()
    bad = [e for e in errs if "ERR_FAILED" not in e and "connexion coupée" not in e]
    check(not bad, f"fichiers perdus : aucune autre erreur ({bad})", failures)

    def first(base: str, hash_: str, worn: list) -> float:
        """Secondes jusqu'à la première image, cache vide (médiane de 3)."""
        times = []
        for _ in range(3):
            browser, page, _touch = new_page(pw, args, errs)
            cdp = page.context.new_cdp_session(page)
            cdp.send("Network.enable")
            cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 60, "downloadThroughput": 1.25e6, "uploadThroughput": 5e5})
            page.add_init_script(f"localStorage.setItem('{SAVE_KEY}', {json.dumps(json.dumps(a_save(owned=worn, worn=worn, levels={p: 1 for p in worn})))})")
            page.add_init_script("""addEventListener('DOMContentLoaded', () => { const l = document.getElementById('lancement');
                new MutationObserver(() => { if (l.hidden) window.__vu ??= performance.now(); }).observe(l, { attributes: true }); });""")
            page.goto(f"{base}/essai/index.html#{hash_}")
            page.wait_for_function("window.__vu", timeout=90000)
            times.append(page.evaluate("window.__vu") / 1000)
            browser.close()
        return sorted(times)[1]

    # Référence : l'étage du jeu d'avant le camp, servi et mesuré ici même, aux mêmes conditions (une durée notée une fois
    # dépendrait de la machine et de sa charge du jour).
    with tempfile.TemporaryDirectory() as old:
        tree = subprocess.run(["git", "-C", str(ROOT), "archive", BEFORE_CAMP, "essai", "assets"], capture_output=True)
        if tree.returncode:
            check(False, f"référence du premier affichage : commit {BEFORE_CAMP} introuvable ({tree.stderr.decode().strip()})", failures)
            return
        subprocess.run(["tar", "x", "-C", old], input=tree.stdout, check=True)
        with serve(Path(old)) as before:
            for label, worn in (("première visite", ["epee_1"]), ("tenue la plus lourde", HEAVIEST.split(",")), ("double hache", ["casque_1", "plastron_2", "hache_double"])):
                camp, floor = first(base, "sans-monstre", worn), first(before, f"sans-monstre&tenue={','.join(worn)}", worn)
                check(camp <= floor, f"10 Mbit/s, cache vide, {label} : camp en {camp:.1f} s, étage d'avant le camp ({BEFORE_CAMP}) en {floor:.1f} s", failures)


if __name__ == "__main__":
    sys.exit(main())
