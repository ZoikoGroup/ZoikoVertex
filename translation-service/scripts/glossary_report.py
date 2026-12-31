#!/usr/bin/env python3
"""Terminology consistency report and reviewer sheets for glossary/glossary.json.

For every drafted locale and glossary term:
  * harvested rendering = the most frequent translation of the term where it is a whole
    UI label on its own (e.g. shell.navCampaigns == "Campaigns"); variants are listed;
  * consistency = share of longer messages containing the term whose translation contains
    the harvested rendering (stem match for inflecting languages) - a HEURISTIC signal of
    inconsistent terminology, not an accuracy measure;
  * do-not-translate terms: share of outputs that keep them verbatim.
Nothing here is approved: renderings are machine drafts until a reviewer fills the
reviewer_* columns of docs/i18n-fx/review-sheets/glossary__<locale>.csv.

Usage: python scripts/glossary_report.py [locale ...]
"""
from __future__ import annotations

import collections
import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from draft_ui_catalog import GLOSSARY, REPO, SRC, flatten  # noqa: E402

MESSAGES = REPO / "frontend" / "messages"
SHEETS = REPO / "docs" / "i18n-fx" / "review-sheets"
QUALITY = REPO / "docs" / "i18n-fx" / "quality"
INFLECTING = {"de", "fr", "es", "pt", "it", "nl", "sv", "tr", "id", "ru", "uk", "ar", "he", "hi"}


def norm(s: str) -> str:
    return re.sub(r"[\s.:!?…]+$", "", s.strip()).lower()


def stems(rendering: str, lang: str) -> list[str]:
    words = re.findall(r"\w+", rendering.lower())
    if lang in INFLECTING:
        return [w[: max(3, len(w) - 2)] if len(w) > 4 else w for w in words]
    return [rendering.lower()]


def report(locale: str, src: dict[str, str]) -> dict:
    lang = locale.split("-")[0]
    cat = json.loads((MESSAGES / f"{locale}.json").read_text("utf-8"))
    tr = {f"{ns}.{k}": v for ns, msgs in cat.items() if not ns.startswith("_") for k, v in flatten(msgs).items()}
    rows, summary = [], {"terms": 0, "with_rendering": 0, "consistency": []}
    for t in GLOSSARY["terms"]:
        forms = t.get("forms", [t["term"]])
        alone = collections.Counter(tr[k].strip() for k, v in src.items() if k in tr and norm(v) in {f.lower() for f in forms})
        rendering = alone.most_common(1)[0][0] if alone else ""
        pat = re.compile(r"\b(" + "|".join(re.escape(f) for f in forms) + r")\b", re.I)
        uses = [k for k, v in src.items() if pat.search(v) and norm(v) not in {f.lower() for f in forms} and k in tr]
        ok, bad = 0, []
        if rendering:
            st = stems(re.sub(r"[\s.:!?…]+$", "", rendering), lang)
            for k in uses:
                out = tr[k].lower()
                if all(s in out for s in st):
                    ok += 1
                else:
                    bad.append(f"{k}: {tr[k][:80]}")
        cons = round(100 * ok / len(uses), 1) if uses and rendering else None
        summary["terms"] += 1
        summary["with_rendering"] += bool(rendering)
        if cons is not None:
            summary["consistency"].append(cons)
        rows.append({
            "term": t["term"], "module": t["module"], "type": t["type"], "forms": " | ".join(forms),
            "machine_rendering": rendering, "variants": " | ".join(f"{r} ({n})" for r, n in alone.most_common(4)),
            "uses_in_longer_strings": len(uses), "consistency_pct": "" if cons is None else cons,
            "inconsistent_examples": " || ".join(bad[:3]), "product_decision": t.get("product_decision", ""),
            "reviewer_approved_rendering": "", "reviewer_name": "", "reviewer_notes": "",
        })
    dnt_rows = []
    for group, spec in GLOSSARY["do_not_translate"].items():
        for term in spec["terms"]:
            pat = re.compile(rf"(?<![A-Za-z]){re.escape(term)}(?![A-Za-z])")
            uses = [k for k, v in src.items() if pat.search(v) and k in tr]
            kept = sum(1 for k in uses if pat.search(tr[k]))
            if uses:
                dnt_rows.append({"term": term, "module": "do-not-translate", "type": group, "forms": term,
                                 "machine_rendering": "(kept verbatim)", "variants": "",
                                 "uses_in_longer_strings": len(uses), "consistency_pct": round(100 * kept / len(uses), 1),
                                 "inconsistent_examples": " || ".join(f"{k}: {tr[k][:60]}" for k in uses if not pat.search(tr[k]))[:300],
                                 "product_decision": "", "reviewer_approved_rendering": "", "reviewer_name": "", "reviewer_notes": ""})
    SHEETS.mkdir(parents=True, exist_ok=True)
    with (SHEETS / f"glossary__{locale}.csv").open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows + dnt_rows)
    c = summary["consistency"]
    return {"terms": summary["terms"], "terms_with_machine_rendering": summary["with_rendering"],
            "median_term_consistency_pct": sorted(c)[len(c) // 2] if c else None,
            "terms_below_50pct": sum(x < 50 for x in c),
            "dnt_kept_verbatim_pct": round(sum(r["consistency_pct"] * r["uses_in_longer_strings"] for r in dnt_rows)
                                           / max(1, sum(r["uses_in_longer_strings"] for r in dnt_rows)), 1)}


def main() -> None:
    src = {f"{ns}.{k}": v for ns, msgs in json.loads(SRC.read_text("utf-8")).items() if not ns.startswith("_")
           for k, v in flatten(msgs).items()}
    locales = sys.argv[1:] or sorted(p.stem for p in MESSAGES.glob("*.json")
                                     if p.stem not in ("en-US", "en-GB")
                                     and json.loads(p.read_text("utf-8")).get("_meta", {}).get("status") != "NOT_STARTED")
    out = {loc: report(loc, src) for loc in locales}
    QUALITY.mkdir(parents=True, exist_ok=True)
    (QUALITY / "glossary-consistency.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), "utf-8")
    for loc, r in out.items():
        print(loc, r)


if __name__ == "__main__":
    main()
