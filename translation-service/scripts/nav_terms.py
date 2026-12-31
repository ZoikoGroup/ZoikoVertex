#!/usr/bin/env python3
"""Canonical navigation terminology (report §34).

glossary/nav_terms.json holds one entry per navigation concept ("Evidence Vault") and locale. This
tool writes that entry into every catalogue key that shows the same concept — sidebar items,
breadcrumbs, dashboard links, page titles, tabs, stage labels — so one concept reads the same
everywhere, and replaces inconsistent or wrong machine text there.

Rules
  * Only keys whose English is exactly the concept AND whose key is a navigation context (NAV_CTX)
    or listed in the concept's extra_keys. "System" as an audit actor or "Security" as an incident
    type is a different sense and is never touched.
  * Human-reviewed keys (tm/<locale>.json) are never overwritten.
  * A canonical entry must pass draft_ui_catalog.suspicious() and must not equal an output already
    rejected for the same English; otherwise it is not applied and is reported.
  * Terms in low_confidence are not applied: those keys keep what they have (English fallback).
  * Overlay locales inherit their parent; en-* are source/derived.
The entries are unreviewed AI-assisted drafts: the catalogue stays MACHINE_DRAFT_UNREVIEWED (Preview)
and every entry is listed in docs/i18n-fx/review-queue/navigation-terms.csv for native review.

quality_policy.apply() treats a navigation key holding exactly its canonical entry as a navigation
label, not as high-risk prose (a short menu label such as "Privacy & Data" is not a legal text).
All other high-risk strings keep the strict rule.

Usage: python scripts/nav_terms.py apply [--check] [LOCALE ...]
       python scripts/nav_terms.py audit            # inconsistent / English navigation keys per locale
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import functools
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import quality_policy as qp  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
NAV_PATH = ROOT / "glossary" / "nav_terms.json"
METHOD = "nav_terms glossary (AI-assisted contextual draft, unreviewed)"
REJECTED = ("withheld at local review", "withheld at automated audit")
NAV_CTX = re.compile(r"(^shell\.(nav|crumb|group|section)|\.(nav|crumb|link|title|heading|tab|breadcrumb|page|section|menu|search)"
                     r"[A-Za-z_]*$|\.(nav|link|crumb|tab)[A-Z]|\.title$|\.label$)")
BR = "<br></br>"


@functools.lru_cache(maxsize=None)
def data(path: str = str(NAV_PATH)) -> dict:
    return json.loads(Path(path).read_text("utf-8"))


def _en(repo: Path) -> dict[str, str]:
    en = json.loads((repo / "frontend" / "messages" / "en-US.json").read_text("utf-8"))
    return {k: v for ns, m in en.items() if not ns.startswith("_") and isinstance(m, dict)
            for k, v in qp._flat(m, f"{ns}.").items() if isinstance(v, str)}


def key_map(repo: Path = REPO, nav: dict | None = None, strict: bool = True) -> dict[str, str]:
    """catalogue key -> concept English. Includes the <br></br> variants of a concept."""
    nav = nav or data()
    en = _en(repo)
    concepts = {c["en"]: c for c in nav["concepts"]}
    out: dict[str, str] = {}
    for k, v in en.items():
        plain = v.replace(BR, " ")
        if plain in concepts and NAV_CTX.search(k):
            out[k] = plain
    for c in nav["concepts"]:
        for k in c.get("extra_keys", []):
            if en.get(k) != c["en"]:
                if not strict:
                    continue
                raise SystemExit(f"nav_terms: extra key {k} is {en.get(k)!r}, not {c['en']!r}")
            out[k] = c["en"]
    return out


def canonical_for(locale: str, key: str, source: str, nav: dict | None = None) -> str | None:
    """The canonical text for this key's source (with a <br></br> where the source has one), or None."""
    nav = nav or data()
    plain = source.replace(BR, " ")
    if plain in nav.get("low_confidence", {}).get(locale, []):
        return None
    t = nav["translations"].get(locale, {}).get(plain)
    if t is None or BR not in source:
        return t
    explicit = nav.get("two_line", {}).get(plain, {}).get(locale)
    if explicit:
        return explicit
    # Line break of a two-line sidebar label: at the space nearest the middle; none in unspaced scripts.
    spaces = [i for i, ch in enumerate(t) if ch == " "]
    if not spaces:
        return None
    i = min(spaces, key=lambda s: abs(s - len(t) / 2))
    return t[:i] + BR + t[i + 1:]


@functools.lru_cache(maxsize=None)
def _cached_map(repo: str) -> dict[str, str]:
    return key_map(Path(repo), strict=False)


def is_canonical(locale: str, key: str, value: str, source: str, repo: Path = REPO) -> bool:
    """Used by quality_policy: True when `key` is a navigation key holding exactly its canonical entry."""
    if key not in _cached_map(str(repo)):
        return False
    return value == canonical_for(locale, key, source)


def apply(locale: str, check: bool = False, repo: Path = REPO, nav: dict | None = None) -> dict:
    import draft_ui_catalog as dc  # noqa: PLC0415
    import translation_memory as tmm  # noqa: PLC0415
    nav = nav or data()
    en = _en(repo)
    kmap = key_map(repo, nav)
    cat, flat = tmm.load_catalog(locale, repo)
    meta = cat.setdefault("_meta", {})
    protected = qp.human_reviewed_keys(locale, repo)
    withheld = {w["key"]: w for w in meta.get("withheld_keys", [])}
    rejected = {(en.get(w["key"]), w.get("output")) for w in meta.get("withheld_keys", [])
                if str(w.get("reason", "")).startswith(REJECTED)}
    lang = locale.split("-")[0]
    set_keys, replaced, skipped = [], [], []
    for k, concept in sorted(kmap.items()):
        src = en[k]
        t = canonical_for(locale, k, src, nav)
        if t is None:
            skipped.append({"key": k, "why": "low confidence or no entry: English fallback kept"})
            continue
        if k in protected:
            skipped.append({"key": k, "why": "human-reviewed entry kept"})
            continue
        problem = dc.suspicious(src.replace(BR, " "), t.replace(BR, " "), lang)
        if problem:
            skipped.append({"key": k, "why": f"canonical entry failed check: {problem}"})
            continue
        if (src, t) in rejected:
            skipped.append({"key": k, "why": "canonical entry equals an output already rejected for this English"})
            continue
        if flat.get(k) == t:
            continue
        if k in flat:
            replaced.append({"key": k, "previous": flat[k]})
        else:
            set_keys.append(k)
            if k in withheld:
                replaced.append({"key": k, "previous_withheld": withheld[k].get("reason", "")[:160]})
        flat[k] = t
    if not check and (set_keys or replaced):
        touched = set(set_keys) | {r["key"] for r in replaced}
        meta["withheld_keys"] = [w for w in meta.get("withheld_keys", []) if w["key"] not in touched]
        meta.setdefault("partial_drafts", []).append({
            "method": METHOD, "date": dt.date.today().isoformat(), "source": "translation-service/glossary/nav_terms.json",
            "status": "ai_assisted_draft_unreviewed", "keys": set_keys, "replaced": replaced})
        tmm.save_catalog(locale, cat, flat, repo)
    return {"locale": locale, "set": len(set_keys), "replaced": len(replaced), "skipped": skipped}


def audit(repo: Path = REPO, nav: dict | None = None) -> dict:
    """Per locale: navigation keys still English, and keys whose text differs from the canonical entry."""
    import translation_memory as tmm  # noqa: PLC0415
    nav = nav or data()
    en = _en(repo)
    kmap = key_map(repo, nav)
    out = {}
    for locale in nav["translations"]:
        _cat, flat = tmm.load_catalog(locale, repo)
        english = sorted(k for k in kmap if k not in flat)
        differs = sorted(k for k in kmap if k in flat and flat[k] != canonical_for(locale, k, en[k], nav))
        out[locale] = {"nav_keys": len(kmap), "english": len(english), "differs_from_canonical": len(differs),
                       "english_keys": english, "differing_keys": differs}
    return out


def review_sheet(repo: Path = REPO, nav: dict | None = None) -> Path:
    nav = nav or data()
    kmap = key_map(repo, nav)
    per = {}
    for k, c in kmap.items():
        per.setdefault(c, []).append(k)
    senses = {c["en"]: c["sense"] for c in nav["concepts"]}
    path = repo / "docs" / "i18n-fx" / "review-queue" / "navigation-terms.csv"
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["locale", "concept_en", "sense", "candidate", "status", "keys_using_it", "acceptable (Y/N)",
                    "corrected_translation", "reviewer_id", "reviewer_qualification", "review_date"])
        for locale, tr in nav["translations"].items():
            low = set(nav.get("low_confidence", {}).get(locale, []))
            for c in sorted(tr):
                w.writerow([locale, c, senses[c], tr[c], "low confidence: not applied" if c in low else "Preview (AI-assisted draft)",
                            len(per.get(c, [])), "", "", "", "", ""])
    return path


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a1 = sub.add_parser("apply")
    a1.add_argument("--check", action="store_true")
    a1.add_argument("locales", nargs="*")
    sub.add_parser("audit")
    a = ap.parse_args()
    if a.cmd == "audit":
        for loc, r in audit().items():
            print(f"{loc:12} nav keys {r['nav_keys']}  english {r['english']:3}  differs {r['differs_from_canonical']:3}")
        return
    total = {"set": 0, "replaced": 0}
    for loc in a.locales or list(data()["translations"]):
        r = apply(loc, a.check)
        total["set"] += r["set"]
        total["replaced"] += r["replaced"]
        bad = [s for s in r["skipped"] if not s["why"].startswith(("low confidence", "human-reviewed"))]
        print(f"{loc:12} set {r['set']:3}  replaced {r['replaced']:3}  kept English (low confidence) "
              f"{sum(s['why'].startswith('low confidence') for s in r['skipped']):2}  check failures {len(bad)}"
              + (f"  {bad[:3]}" if bad else ""))
    if not a.check:
        print("review sheet ->", review_sheet())
    print(json.dumps(total))


if __name__ == "__main__":
    main()
