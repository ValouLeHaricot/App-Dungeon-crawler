"""Rend le paquet `pixel` importable depuis `tools/` quelle que soit la façon de lancer pytest."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
