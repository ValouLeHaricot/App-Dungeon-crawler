"""Planches de héros provisoires pour la page d'essai (ruling R12), en attendant le vrai héros Meshy.

Rend le personnage de test des fixtures (action `bend` seulement) avec casque, épée et bouclier de
test, par la ligne de commande de la fabrique, dans `assets/hero/`. Ne fait rien si une planche
`corps` existe déjà (un vrai héros n'est jamais écrasé), sauf avec `--force`.

    cd tools && python hero_placeholders.py [--force]

Les vraies planches (idle, walk, attack, hit) les remplacent sans changer la page : relancer
`python -m factory --body ... --items ... --anims idle,walk,attack,hit --out ../assets/hero/`
après avoir supprimé les fichiers `*_test.*` et `corps.*` provisoires.
"""
from __future__ import annotations

import sys
from pathlib import Path

from factory.__main__ import main as factory_main
from tests.fixtures import make_test_character, make_test_helmet, make_test_shield, make_test_sword, reset_scene

OUT = Path(__file__).resolve().parent.parent / "assets" / "hero"


def main(argv: list) -> int:
    if (OUT / "corps.json").exists() and "--force" not in argv:
        print(f"{OUT / 'corps.json'} existe déjà : rien à faire (--force pour régénérer).")
        return 0
    reset_scene()
    body = make_test_character()
    items = [make_test_helmet(), make_test_sword(), make_test_shield()]
    return factory_main(["--body", str(body), "--items", *map(str, items),
                         "--anims", "bend", "--out", str(OUT)])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
