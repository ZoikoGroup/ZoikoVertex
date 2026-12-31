#!/usr/bin/env python3
"""Exact-match translation memory inside one UI catalogue (report §30).

A key that has no entry (missing, or withheld) gets the translation that the SAME locale already
uses for the IDENTICAL en-US string elsewhere, so one English string reads the same everywhere.
Conservative, because one English word can need different translations by context ("Post" the
verb vs the noun):
  * the source must be at least 3 words, OR at least two existing entries for it must agree;
  * every existing entry for that source must be identical (no conflicting translations);
  * the reused entry must pass the full automated audit for the locale (audit_ui_catalogs.py);
  * a key withheld at LOCAL REVIEW is never filled (its sense was judged wrong in context);
  * a key the acceptance policy keeps in English (quality_policy.preview_block) is never filled;
  * a key withheld by the audit is filled only if the reused text differs from the withheld output.
Filled keys are recorded in _meta.partial_drafts (method "translation memory (exact match)") and stay
MACHINE_DRAFT_UNREVIEWED. Nothing is translated or rewritten here.

Usage: python scripts/tm_fill.py [--check] [--only-keys FILE] locale [locale ...]
  --only-keys FILE: consider only the keys listed in FILE (one per line), e.g. the keys a merge added.
  Without it every missing key of the locale is considered.
"""
from __future__ import annotations

import collections
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit_ui_catalogs import MESSAGES, audit  # noqa: E402
from draft_ui_catalog import flatten, unflatten  # noqa: E402
import quality_policy as qp  # noqa: E402


def fill(locale: str, check: bool, only: set[str] | None = None) -> list[dict]:
    path = MESSAGES / f"{locale}.json"
    cat = json.loads(path.read_text("utf-8"))
    meta = cat.setdefault("_meta", {})
    if meta.get("overlay_of") or meta.get("status") == "NOT_STARTED":
        return []
    src = {f"{ns}.{k}": v for ns, m in json.loads((MESSAGES / "en-US.json").read_text("utf-8")).items()
           if not ns.startswith("_") for k, v in flatten(m).items() if isinstance(v, str)}
    have = {f"{ns}.{k}": v for ns, m in cat.items() if not ns.startswith("_") and isinstance(m, dict)
            for k, v in flatten(m).items()}
    withheld = {w["key"]: w for w in meta.get("withheld_keys", [])}
    by_source: dict[str, list[str]] = collections.defaultdict(list)
    for k, v in have.items():
        if k in src:
            by_source[src[k]].append(v)
    filled = []
    for k, s in src.items():
        if k in have or not by_source.get(s) or (only is not None and k not in only):
            continue
        w = withheld.get(k)
        if w and str(w.get("reason", "")).startswith("withheld at local"):
            continue
        if w and str(w.get("reason", "")).startswith(qp.RISK_PREFIX) or qp.preview_block(locale, k, s):
            continue
        outs = by_source[s]
        if len(set(outs)) != 1:
            continue
        if len(s.split()) < 3 and len(outs) < 2:
            continue
        if w and w.get("output") == outs[0]:
            continue
        filled.append({"key": k, "output": outs[0], "reused_from_source": s})
    if check or not filled:
        return filled
    flat = {ns: flatten(m) for ns, m in cat.items() if not ns.startswith("_") and isinstance(m, dict)}
    for f in filled:
        ns, key = f["key"].split(".", 1)
        flat.setdefault(ns, {})[key] = f["output"]
    gone = {f["key"] for f in filled}
    meta["withheld_keys"] = [w for w in meta.get("withheld_keys", []) if w["key"] not in gone]
    meta.setdefault("partial_drafts", []).append({
        "method": "translation memory (exact match within the locale, scripts/tm_fill.py)",
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "keys": sorted(gone),
    })
    path.write_text(json.dumps({"_meta": meta, **{ns: unflatten(v) for ns, v in flat.items()}}, ensure_ascii=False, indent=2) + "\n", "utf-8")
    # The reused text must pass the audit in its new place too (e.g. regional rules); anything that
    # fails is withheld again by the audit itself.
    audit(locale, False)
    return filled


def main() -> None:
    args = sys.argv[1:]
    check = "--check" in args
    only = None
    if "--only-keys" in args:
        i = args.index("--only-keys")
        only = {ln.strip() for ln in Path(args[i + 1]).read_text("utf-8").splitlines() if ln.strip()}
        del args[i:i + 2]
    total = 0
    for loc in [a for a in args if not a.startswith("--")]:
        f = fill(loc, check, only)
        total += len(f)
        print(f"{loc}: {len(f)} key(s) {'would be ' if check else ''}filled from translation memory")
    print(f"total: {total}")


if __name__ == "__main__":
    main()
