"""Vérification headless de la page d'essai (iPhone 15 : 393 × 852, dpr 3, encoche simulée).

    python3 essai/verifier.py [--pixels gros|fin|tout] [--three CHEMIN/three.module.js] [--captures DOSSIER]

Sert la racine du dépôt (`python3 -m http.server`, file:// bloque les modules ES), ouvre la page dans
Chrome (/usr/bin/google-chrome) pour chaque densité de pixels (ruling R19 : « gros » 170 × 370 au
facteur 6, « fin » 340 × 740 au facteur 3) et vérifie : aucune erreur console, facteur entier attendu,
rien sous l'encoche, rendu net (chaque pixel de jeu = un bloc uniforme), casque au-dessus du corps dans
les 8 directions, flammes cuites visibles et émissives, boutons ≥ 44 px dans le tiers bas, marche au
toucher, équipement, attaque, bascule de densité. `--three` sert Three.js depuis un fichier local quand
le CDN n'est pas joignable.
"""
from __future__ import annotations

import argparse
import contextlib
import functools
import http.server
import json
import sys
import threading
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CDN = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js"
SAFE = {"top": 59, "bottom": 34}   # iPhone 15 en portrait
W, H, DPR = 393, 852, 3
SCALE = {"gros": 6, "fin": 3}        # facteur entier attendu par densité
TARGET = (3, 3)                      # dalle libre touchée pour la marche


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
    ap.add_argument("--pixels", choices=["gros", "fin", "tout"], default="tout")
    args = ap.parse_args()
    args.captures.mkdir(parents=True, exist_ok=True)
    failures = []
    densities = ["gros", "fin"] if args.pixels == "tout" else [args.pixels]
    with serve(ROOT) as base, sync_playwright() as pw:
        for density in densities:
            print(f"\n=== pixels {density} ===")
            check_density(pw, base, density, args, failures)
    print("\n" + ("TOUT EST BON" if not failures else f"{len(failures)} échec(s)"))
    return 1 if failures else 0


def check_density(pw, base: str, density: str, args, failures: list) -> None:
    errors = []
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
    page.add_init_script(f"""document.addEventListener('DOMContentLoaded', () => {{
        document.documentElement.style.setProperty('--safe-top', '{SAFE['top']}px');
        document.documentElement.style.setProperty('--safe-bottom', '{SAFE['bottom']}px');
    }});""")
    page.goto(f"{base}/essai/index.html#pixels={density}")
    page.wait_for_function("window.__essai && window.__essai.ready", timeout=20000)
    page.wait_for_timeout(600)

    view = page.evaluate("window.__essai.view")
    game_size = page.evaluate("window.__essai.game")
    check(page.evaluate("window.__essai.density") == density, f"densité {density} chargée", failures)
    check(view["scale"] == SCALE[density], f"facteur entier {view['scale']} (attendu {SCALE[density]})", failures)
    canvas = page.evaluate("(() => { const c = document.getElementById('jeu'), r = c.getBoundingClientRect();"
                           " return {x: r.x, y: r.y, w: r.width, h: r.height, bw: c.width, bh: c.height}; })()")
    check(canvas["bw"] == round(canvas["w"] * DPR) and canvas["bh"] == round(canvas["h"] * DPR)
          and canvas["x"] == int(canvas["x"]) and canvas["y"] == int(canvas["y"]),
          f"canvas à la résolution physique exacte ({canvas['bw']}×{canvas['bh']})", failures)
    # Fenêtre de jeu, en pixels CSS de la page.
    rect = {"x": canvas["x"] + view["ox"] / DPR, "y": canvas["y"] + view["oy"] / DPR,
            "w": view["pw"] / DPR, "h": view["ph"] / DPR}
    check(rect["y"] >= SAFE["top"] and rect["y"] + rect["h"] <= H - SAFE["bottom"],
          f"rien sous l'encoche ni la barre d'accueil (jeu y {rect['y']:.1f}..{rect['y'] + rect['h']:.1f})", failures)

    def shot(name: str) -> np.ndarray:
        path = args.captures / f"{density}-{name}.png"
        page.screenshot(path=str(path))
        print(f"     capture : {path}")
        with Image.open(path) as im:
            full = np.array(im.convert("RGB"))
        x0, y0 = round(rect["x"] * DPR), round(rect["y"] * DPR)
        return full[y0:y0 + round(rect["h"] * DPR), x0:x0 + round(rect["w"] * DPR)]

    game = shot("1-salle")
    # Zone de jeu au-dessus du bandeau de commandes (les boutons HTML ne sont pas des pixels de jeu).
    scene = game[: game.shape[0] * 2 // 3 // view["scale"] * view["scale"]]
    sharp = blocks_uniform(scene, view["scale"])
    check(sharp == 1.0, f"rendu net : {sharp:.4%} des pixels de jeu en blocs {view['scale']}×{view['scale']} uniformes", failures)
    lit = scene.reshape(-1, 3).max(axis=1)
    check((lit > 40).mean() > 0.2, f"scène visible ({(lit > 40).mean():.0%} des pixels non noirs)", failures)

    layers = page.evaluate("Object.keys(window.__essai.hero.layers)")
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
    for f in page.evaluate("window.__essai.flames"):
        px = tuple(page.evaluate(f"window.__essai.gamePixel({f['x']}, {f['y']})"))
        check(px in flame_colors, f"flamme visible en ({f['x']}, {f['y']}) : {px}", failures)
    # Seules les pièces émissives échappent à la lumière : la crème de la palette (index 30)
    # est assombrie dans un coin non éclairé, sauf sur une torche.
    cream = [249, 227, 164]
    dark = page.evaluate(f"window.__essai.probe({cream}, 2, 2, false)")
    glow = page.evaluate(f"window.__essai.probe({cream}, 2, 2, true)")
    check(max(dark) < 0.6 * max(cream), f"pixel crème non émissif assombri hors lumière : {dark}", failures)
    check(glow == cream, f"pixel crème émissif (torche) intact : {glow}", failures)

    buttons = page.evaluate("""[...document.querySelectorAll('#ui button')].map(b => {
        const r = b.getBoundingClientRect(); return {t: b.textContent, w: r.width, h: r.height, y: r.y}; })""")
    third = rect["y"] + rect["h"] * 2 / 3
    for b in buttons:
        check(b["w"] >= 44 and b["h"] >= 44 and b["y"] >= third - 0.5,
              f"bouton « {b['t']} » {b['w']:.0f}×{b['h']:.0f} dans le tiers bas", failures)

    # Toucher une dalle libre : le héros doit y aller.
    c = page.evaluate(f"window.__essai.tileCenter({TARGET[0]}, {TARGET[1]})")
    page.touchscreen.tap(rect["x"] + c["x"] / game_size["w"] * rect["w"], rect["y"] + c["y"] / game_size["h"] * rect["h"])
    page.wait_for_timeout(350)
    shot("2-marche")
    page.wait_for_timeout(1500)
    pos = page.evaluate("[window.__essai.player.gx, window.__essai.player.gy, window.__essai.player.action]")
    check(pos == [*TARGET, "idle"], f"marche jusqu'à la dalle touchée : {pos}", failures)
    shot("3-arrivee")

    # Boutons d'équipement : un par pièce ; un seul casque porté ; retoucher la pièce portée l'enlève.
    labels = page.evaluate("[...document.querySelectorAll('#equipement button, #armes button')].map(b => b.textContent)")
    check(len(labels) == len(layers) - 1, f"un bouton par pièce : {labels}", failures)
    worn = page.evaluate("window.__essai.hero.worn")
    helmets = [n for n in layers if n.startswith("casque")]
    check(sum(n in worn for n in helmets) == 1, f"un seul casque porté au départ ({worn})", failures)
    if len(helmets) > 1:
        page.get_by_role("button", name="Casque 2", exact=True).click()
        page.wait_for_timeout(150)
        worn = page.evaluate("window.__essai.hero.worn")
        check(helmets[1] in worn and helmets[0] not in worn, f"Casque 2 remplace Casque 1 ({worn})", failures)
        shot("4-casque-2")
        page.get_by_role("button", name="Casque 2", exact=True).click()
    else:
        page.get_by_role("button", name="Casque", exact=True).click()
    page.wait_for_timeout(200)
    worn = page.evaluate("window.__essai.hero.worn")
    check(not any(n in worn for n in helmets), f"retoucher le casque porté l'enlève ({worn})", failures)
    shot("5-sans-casque")
    page.evaluate("window.__vu = new Set(); (function c() { __vu.add(__essai.player.action); requestAnimationFrame(c); })()")
    page.get_by_role("button", name="Attaque").click()
    page.wait_for_timeout(120)
    shot("6-attaque")
    page.wait_for_timeout(1200)
    seen = page.evaluate("[...window.__vu]")
    check("attack" in seen and page.evaluate("window.__essai.player.action") == "idle",
          f"bouton Attaque joue attack puis revient à idle ({seen})", failures)

    # Marche capturée en cours de route, vue de face (vers le bas de l'écran).
    page.evaluate("window.__essai.player.gx = 1; window.__essai.player.gy = 1;")
    end = page.evaluate("window.__essai.tileCenter(4, 4)")
    page.touchscreen.tap(rect["x"] + end["x"] / game_size["w"] * rect["w"], rect["y"] + end["y"] / game_size["h"] * rect["h"])
    page.wait_for_timeout(500)
    check(page.evaluate("window.__essai.player.action") == "walk", "marche vers l'avant en cours", failures)
    shot("7-marche-face")
    page.wait_for_timeout(1500)

    # Bascule de densité : le bouton recharge la page dans l'autre densité, même tenue.
    worn = page.evaluate("window.__essai.hero.worn")
    page.get_by_role("button", name="Pixels", exact=False).click()
    page.wait_for_function("window.__essai && window.__essai.ready", timeout=20000)
    other = "fin" if density == "gros" else "gros"
    check(page.evaluate("window.__essai.density") == other and page.evaluate("window.__essai.hero.worn") == worn,
          f"bouton Pixels : passe en « {other} » avec la même tenue", failures)
    # Nombre de flammes venu des données : 0 ou plus que de lumières, la page doit continuer à s'animer.
    for n in (0, 9):
        page.goto(f"{base}/essai/index.html#pixels={density}&flammes={n}")
        page.reload()          # un changement de fragment seul ne recharge pas la page
        page.wait_for_function("window.__essai && window.__essai.ready", timeout=20000)
        check(page.evaluate("window.__essai.flameCount") == n, f"{n} flamme(s) forcée(s) dans la salle", failures)
        before = page.evaluate("window.__essai.frames")
        page.wait_for_timeout(700)
        after = page.evaluate("window.__essai.frames")
        check(after > before + 3, f"{n} flamme(s) : la page s'anime ({before} → {after} images)", failures)
    check(not errors, f"aucune erreur console ({errors})", failures)
    browser.close()


if __name__ == "__main__":
    sys.exit(main())
