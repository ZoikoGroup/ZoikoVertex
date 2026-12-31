#!/usr/bin/env python3
"""Derive frontend/messages/en-GB.json from en-US by deterministic British spelling only.

No machine translation and no rewording: a fixed list of US -> British spellings (-ize/-yze -> -ise/-yse,
-or -> -our, -er -> -re, catalog -> catalogue, defense -> defence) applied to whole words, case kept.
Protected and never changed: ICU argument names and selectors, <code>...</code> content (e.g. the HTTP
"Authorization: Bearer" header), URLs. Only messages that actually change are written; every other key
falls back to en-US through the loader's deep merge. The result stays MACHINE_DRAFT_UNREVIEWED until a
British English reviewer signs it off.

Usage: python scripts/derive_en_gb.py [--check]
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from draft_ui_catalog import flatten, placeholder_signature, unflatten  # noqa: E402

MESSAGES = Path(__file__).resolve().parents[2] / "frontend" / "messages"

# -ize/-yze words that are NOT spelling variants.
_IZE_KEEP = {"size", "sizes", "sized", "sizing", "resize", "resizes", "resized", "resizing", "seize", "seized",
             "prize", "prizes", "capsize", "downsize", "downsized", "oversize", "oversized", "upsize", "outsize"}
_FIXED = {
    "behavior": "behaviour", "behaviors": "behaviours", "behavioral": "behavioural",
    "color": "colour", "colors": "colours", "colored": "coloured", "favorite": "favourite", "favorites": "favourites",
    "honor": "honour", "labor": "labour", "neighbor": "neighbour", "neighbors": "neighbours",
    "center": "centre", "centers": "centres", "centered": "centred", "meter": "metre", "meters": "metres",
    "catalog": "catalogue", "catalogs": "catalogues", "defense": "defence", "offense": "offence",
    "canceled": "cancelled", "canceling": "cancelling", "modeling": "modelling", "modeled": "modelled",
    "labeled": "labelled", "labeling": "labelling", "traveled": "travelled", "traveling": "travelling",
    "fulfill": "fulfil", "enrollment": "enrolment", "gray": "grey",
}
_WORD = re.compile(r"[A-Za-z]+")
_PROTECT = re.compile(r"<code>.*?</code>|https?://\S+|\{\s*[\w.]+|\b\w+(?=\s*\{)")


def _case(src: str, gb: str) -> str:
    if src.isupper():
        return gb.upper()
    if src[0].isupper():
        return gb[0].upper() + gb[1:]
    return gb


def british_word(w: str) -> str:
    lw = w.lower()
    if lw in _FIXED:
        return _case(w, _FIXED[lw])
    if lw not in _IZE_KEEP:
        m = re.fullmatch(r"([a-z]{3,})(iz|yz)(e|es|ed|ing|ation|ations|er|ers|able)", lw)
        if m:
            return _case(w, m.group(1) + ("is" if m.group(2) == "iz" else "ys") + m.group(3))
    return w


def british(msg: str) -> str:
    out, pos = [], 0
    for m in _PROTECT.finditer(msg):
        out.append(_WORD.sub(lambda x: british_word(x.group(0)), msg[pos:m.start()]))
        out.append(m.group(0))
        pos = m.end()
    out.append(_WORD.sub(lambda x: british_word(x.group(0)), msg[pos:]))
    return "".join(out)


def main() -> None:
    check = "--check" in sys.argv
    src = json.loads((MESSAGES / "en-US.json").read_text("utf-8"))
    path = MESSAGES / "en-GB.json"
    meta = json.loads(path.read_text("utf-8")).get("_meta", {})
    cat, changes = {}, []
    for ns, msgs in src.items():
        if ns.startswith("_") or not isinstance(msgs, dict):
            continue
        gb = {}
        for k, v in flatten(msgs).items():
            if not isinstance(v, str):
                continue
            b = british(v)
            if b != v:
                assert placeholder_signature(b) == placeholder_signature(v), f"{ns}.{k}"
                gb[k] = b
                changes.append({"key": f"{ns}.{k}", "en_US": v, "en_GB": b})
        if gb:
            cat[ns] = unflatten(gb)
    print(f"en-GB: {len(changes)} messages differ from en-US")
    for c in changes[:12]:
        print(f"   {c['key']}: {c['en_US'][:60]!r} -> {c['en_GB'][:60]!r}")
    if check:
        return
    meta.update({
        "status": meta.get("status", "MACHINE_DRAFT_UNREVIEWED"),
        "method": "Derived from en-US by scripts/derive_en_gb.py: deterministic British spelling of whole words only "
                  "(-ize/-yze -> -ise/-yse, -or -> -our, -er -> -re, catalog -> catalogue, defense -> defence). No machine "
                  "translation, no rewording; ICU arguments, <code> content and URLs are never changed. Every other key "
                  "falls back to en-US. Dates, numbers and currency follow en-GB through Intl.",
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "overrides": len(changes),
        "note": "Unreviewed. A British English reviewer must confirm spelling, wording and tone (e.g. whether feature "
                "names such as 'Command Center' are kept as product names) before this locale is enabled.",
    })
    path.write_text(json.dumps({"_meta": meta, **cat}, ensure_ascii=False, indent=2) + "\n", "utf-8")


if __name__ == "__main__":
    main()
