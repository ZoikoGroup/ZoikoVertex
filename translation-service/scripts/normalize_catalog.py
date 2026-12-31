#!/usr/bin/env python3
"""Apply draft_ui_catalog.script_normalize to an existing UI catalogue (report §30): Thai SARA AM
composition and the Urdu full stop. Deterministic; no wording changes. Records the count in _meta.

Usage: python scripts/normalize_catalog.py [--check] th-TH ur-PK
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from draft_ui_catalog import flatten, script_normalize, unflatten  # noqa: E402

MESSAGES = Path(__file__).resolve().parents[2] / "frontend" / "messages"


def normalize(locale: str, check_only: bool) -> int:
    path = MESSAGES / f"{locale}.json"
    cat = json.loads(path.read_text("utf-8"))
    lang = locale.split("-")[0]
    n = 0
    for ns, nested in list(cat.items()):
        if ns.startswith("_") or not isinstance(nested, dict):
            continue
        flat = flatten(nested)
        for k, v in flat.items():
            if isinstance(v, str) and (nv := script_normalize(v, lang)) != v:
                flat[k] = nv
                n += 1
        cat[ns] = unflatten(flat)
    if n and not check_only:
        cat["_meta"].setdefault("normalized", []).append(
            {"script": "scripts/normalize_catalog.py", "entries": n,
             "rule": "Thai SARA AM U+0E4D U+0E32 -> U+0E33" if lang == "th" else "Urdu full stop '.' -> U+06D4 after Urdu text"})
        path.write_text(json.dumps(cat, ensure_ascii=False, indent=2) + "\n", "utf-8")
    return n


if __name__ == "__main__":
    chk = "--check" in sys.argv
    for loc in [a for a in sys.argv[1:] if not a.startswith("--")]:
        print(loc, normalize(loc, chk), "entries" + (" would change" if chk else " normalized"))
