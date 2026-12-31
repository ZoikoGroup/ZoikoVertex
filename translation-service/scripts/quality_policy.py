#!/usr/bin/env python3
"""Translation acceptance policy v2 (report section 31): risk tiers, per-locale grades, batch rule.

The policy itself is data: translation-service/policy/acceptance_policy.json. This module reads it
and is shared by apply_drafts.py, tm_fill.py and the CLI below, so no drafting or reuse step can
bring back a string that the policy keeps in English.

  * high_risk(key, source)       -> sorted list of categories (financial, legal_privacy, ...)
  * locale_grade(locale)          -> "A".."D", "UNGRADED" or "SOURCE" (overlays use their parent)
  * preview_block(locale, key, s) -> reason string when the entry must fall back to English
  * batch_acceptable(n, errors, high_risk_errors) -> (bool, why)

CLI:
  python scripts/quality_policy.py apply [--check] [locale ...]
      withholds high-risk entries in locales whose grade is not allowed, never touching entries the
      translation memory marks human_reviewed, and writes the native/specialist review queue
      docs/i18n-fx/review-queue/<locale>.csv (exact English source, category, required review).
Nothing is translated or rewritten here.
"""
from __future__ import annotations

import csv
import datetime as dt
import functools
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
POLICY_PATH = ROOT / "policy" / "acceptance_policy.json"
RISK_PREFIX = "withheld by risk policy"


@functools.lru_cache(maxsize=None)
def policy(path: str | None = None) -> dict:
    return json.loads(Path(path or POLICY_PATH).read_text("utf-8"))


@functools.lru_cache(maxsize=None)
def _patterns() -> dict:
    return {c: (set(v["namespaces"]), re.compile(v["pattern"], re.I))
            for c, v in policy()["high_risk_categories"].items()}


def high_risk(key: str, source: str) -> list[str]:
    ns = key.split(".", 1)[0]
    return sorted(c for c, (nss, rx) in _patterns().items() if ns in nss or rx.search(source or ""))


def locale_grade(locale: str) -> str:
    p = policy()
    loc = p["overlays"].get(locale, locale)
    return p["locale_grades"].get(loc, {}).get("grade", "UNGRADED")


def preview_block(locale: str, key: str, source: str) -> str | None:
    """Reason to keep this entry in English for local preview, or None."""
    grade = locale_grade(locale)
    if grade == "SOURCE":
        return None
    cats = high_risk(key, source)
    if not cats or grade in policy()["high_risk_preview"]["allowed_grades"]:
        return None
    return (f"{RISK_PREFIX} {dt.date.today().isoformat()}: high-risk ({', '.join(cats)}) string in a locale "
            f"whose sample grade is {grade}; needs native and specialist review")


def batch_acceptable(n: int, errors: int, high_risk_errors: int) -> tuple[bool, str]:
    b = policy()["batch_acceptance"]
    if n < b["min_n"]:
        return False, f"sample n={n} < {b['min_n']}"
    if errors > b["max_meaning_errors"]:
        return False, f"{errors}/{n} meaning errors > {b['max_meaning_errors']} allowed"
    if high_risk_errors > b["max_high_risk_errors"]:
        return False, f"{high_risk_errors} high-risk errors"
    return True, f"{errors}/{n} meaning errors, no high-risk error"


def _flat(node: dict, pre: str = "") -> dict:
    out: dict = {}
    for k, v in node.items():
        if isinstance(v, dict):
            out.update(_flat(v, f"{pre}{k}."))
        elif isinstance(v, str):
            out[f"{pre}{k}"] = v
    return out


def _unflat(flat: dict) -> dict:
    out: dict = {}
    for k, v in flat.items():
        node = out
        parts = k.split(".")
        for p in parts[:-1]:
            node = node.setdefault(p, {})
        node[parts[-1]] = v
    return out


def human_reviewed_keys(locale: str, repo: Path = REPO) -> set[str]:
    tm = repo / "translation-service" / "tm" / f"{locale}.json"
    if not tm.exists():
        return set()
    raw = json.loads(tm.read_text("utf-8"))
    entries = {**raw.get("entries", {}), **raw.get("reviewed", {})}   # expanded or compact layout
    return {k for k, e in entries.items() if e.get("state") == "human_reviewed"}


def _nav_label(locale: str, key: str, value: str, source: str, repo: Path) -> bool:
    """A navigation key holding exactly its canonical glossary entry (report §34) is a menu label,
    not high-risk prose; it stays in Preview and is reviewed through navigation-terms.csv."""
    try:
        import nav_terms  # noqa: PLC0415
    except ImportError:
        return False
    return nav_terms.is_canonical(locale, key, value, source, repo)


def apply(locale: str, check: bool, repo: Path = REPO) -> dict:
    msgs = repo / "frontend" / "messages"
    en = {k: v for ns, m in json.loads((msgs / "en-US.json").read_text("utf-8")).items()
          if not ns.startswith("_") and isinstance(m, dict) for k, v in _flat(m, f"{ns}.").items()}
    path = msgs / f"{locale}.json"
    cat = json.loads(path.read_text("utf-8"))
    meta = cat.setdefault("_meta", {})
    flat = {k: v for ns, m in cat.items() if not ns.startswith("_") and isinstance(m, dict)
            for k, v in _flat(m, f"{ns}.").items()}
    keep = human_reviewed_keys(locale, repo)
    moved, queue = [], []
    for k, src in en.items():
        cats = high_risk(k, src)
        if not cats:
            continue
        reason = preview_block(locale, k, src)
        if k in flat and reason and k not in keep and not _nav_label(locale, k, flat[k], src, repo):
            moved.append({"key": k, "reason": reason, "output": flat.pop(k)})
        if k not in flat:
            queue.append({"item_id": k, "locale": locale, "categories": "|".join(cats), "source_en": src,
                          "required_review": "; ".join(policy()["high_risk_categories"][c]["review"] for c in cats)})
    if not check:
        if moved:
            meta.setdefault("withheld_keys", []).extend(moved)
            body = {}
            for k, v in flat.items():
                ns, rest = k.split(".", 1)
                body.setdefault(ns, {})[rest] = v
            out = {"_meta": meta, **{ns: _unflat(v) for ns, v in body.items()}}
            path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", "utf-8")
        qdir = repo / "docs" / "i18n-fx" / "review-queue"
        qdir.mkdir(parents=True, exist_ok=True)
        with (qdir / f"{locale}.csv").open("w", newline="", encoding="utf-8-sig") as f:
            w = csv.DictWriter(f, ["item_id", "locale", "categories", "source_en", "required_review",
                                   "translation", "reviewer_id", "reviewer_qualification", "review_date"])
            w.writeheader()
            for r in queue:
                w.writerow(r)
    return {"locale": locale, "grade": locale_grade(locale), "withheld_now": len(moved), "queued": len(queue)}


def main() -> None:
    args = sys.argv[1:]
    if not args or args[0] != "apply":
        sys.exit(__doc__)
    check = "--check" in args
    locs = [a for a in args[1:] if not a.startswith("--")]
    if not locs:
        p = policy()
        locs = [l for l, g in p["locale_grades"].items() if g["grade"] != "SOURCE"]
    for loc in locs:
        if loc in policy()["overlays"] or loc.startswith("en-"):
            continue   # overlays inherit their parent's entries; en-* variants inherit en-US by design
        print(json.dumps(apply(loc, check)))


if __name__ == "__main__":
    main()
