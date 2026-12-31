#!/usr/bin/env python3
"""AI-assisted contextual draft batches (report §36).

Generalises the §34 navigation-glossary method to any set of catalogue keys. A batch file
glossary/ai_drafts/<batch>.json holds:

  items                         [{key, en, context}]           the English the drafts were made from
  translations                  {locale: {key: text}}          contextual drafts (Claude, with glossary + existing terms)
  low_confidence                {locale: [key]}                drafter not confident: never applied (English fallback)
  rejected_at_backtranslation   {locale: {key: reason}}        blind back-translation showed a meaning problem: never applied

Rules applied per key (nothing is "repaired"; a failing draft is simply not applied):
  * the key's current en-US text must equal the batch's English (otherwise the draft is stale);
  * human-reviewed entries (tm/<locale>.json) are never overwritten;
  * the draft must keep the English placeholder/tag signature and \\n count, and pass
    draft_ui_catalog.suspicious();
  * a draft equal to an output already rejected for the same English is not applied;
  * a high-risk string (quality_policy) is not applied in a locale whose grade keeps it in English;
    it is listed in the review sheet as a candidate for the native/specialist reviewer;
  * an existing catalogue value is kept unless the batch lists the key under replace (consistency
    with the rest of the catalogue; e.g. exact-match TM fills).
Applied entries are unreviewed AI-assisted drafts: the catalogue stays MACHINE_DRAFT_UNREVIEWED
(Preview) and every entry is listed in docs/i18n-fx/review-queue/ai-drafts-<batch>.csv.

Usage: python scripts/ai_drafts.py apply BATCH [--check] [LOCALE ...]
       python scripts/ai_drafts.py sheet BATCH
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import quality_policy as qp  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
BATCH_DIR = ROOT / "glossary" / "ai_drafts"
METHOD = "ai_drafts batch (AI-assisted contextual draft + blind back-translation check, unreviewed)"
REJECTED = ("withheld at local review", "withheld at automated audit", "withheld at back-translation")
_ICU_QUOTE = re.compile(r"(?<!')'(?=[{<])")


def load(batch: str) -> dict:
    p = Path(batch)
    if not p.exists():
        p = BATCH_DIR / f"{batch}.json"
    return json.loads(p.read_text("utf-8"))


def _en(repo: Path) -> dict[str, str]:
    en = json.loads((repo / "frontend" / "messages" / "en-US.json").read_text("utf-8"))
    return {k: v for ns, m in en.items() if not ns.startswith("_") and isinstance(m, dict)
            for k, v in qp._flat(m, f"{ns}.").items() if isinstance(v, str)}


def check_draft(src: str, out: str, lang: str) -> str | None:
    """Reason a draft must not be applied, or None."""
    import draft_ui_catalog as dc  # noqa: PLC0415
    sig_s, sig_o = dc.placeholder_signature(src), dc.placeholder_signature(out)
    # Languages with more plural categories (ru/pl few+many, ar zero/two) repeat the branch
    # placeholders: same names and tags as a set is the correct comparison for a plural message.
    plural_ok = ("plural," in src and "unparseable" not in sig_o
                 and all(set(a) == set(b) for a, b in zip(sig_s, sig_o)))
    if sig_s != sig_o and not plural_ok:
        return f"placeholder/tag signature differs: {dc.placeholder_signature(out)} vs {dc.placeholder_signature(src)}"
    if src.count("\n") != out.count("\n"):
        return "line-break count differs"
    # ICU / next-intl: a lone straight apostrophe before { or < starts a quoted literal, so '{status}'
    # prints "{status}" and l'<privacy> breaks the tag. ('' is an escaped apostrophe and is fine.)
    if _ICU_QUOTE.search(out) and not _ICU_QUOTE.search(src):
        return "apostrophe before { or < would quote the placeholder/tag (use ’ or « » instead)"
    # suspicious() treats a stray '<' as corruption; compare the text without the source's own tags.
    strip = lambda s: dc.TAG.sub(" ", s).replace("\n", " ")  # noqa: E731
    return dc.suspicious(strip(src), strip(out), lang)


def apply(batch: dict, locale: str, check: bool = False, repo: Path = REPO) -> dict:
    import translation_memory as tmm  # noqa: PLC0415
    en = _en(repo)
    items = {i["key"]: i for i in batch["items"]}
    drafts = batch.get("translations", {}).get(locale, {})
    low = set(batch.get("low_confidence", {}).get(locale, []))
    bt_rej = batch.get("rejected_at_backtranslation", {}).get(locale, {})
    replace = set(batch.get("replace", {}).get(locale, []))
    cat, flat = tmm.load_catalog(locale, repo)
    meta = cat.setdefault("_meta", {})
    protected = qp.human_reviewed_keys(locale, repo)
    withheld = {w["key"]: w for w in meta.get("withheld_keys", [])}
    rejected = {(en.get(w["key"]), w.get("output")) for w in meta.get("withheld_keys", [])
                if str(w.get("reason", "")).startswith(REJECTED)}
    lang = locale.split("-")[0]
    set_keys, replaced, skipped = [], [], []
    for k, t in sorted(drafts.items()):
        why = None
        src = en.get(k)
        if k not in items:
            why = "key not in batch items"
        elif src is None or src != items[k]["en"]:
            why = "stale: en-US changed since the draft"
        elif k in low:
            why = "low confidence: English fallback kept"
        elif k in bt_rej:
            why = f"rejected at back-translation: {bt_rej[k]}"
        elif k in protected:
            why = "human-reviewed entry kept"
        elif (src, t) in rejected:
            why = "equals an output already rejected for this English"
        elif qp.preview_block(locale, k, src):
            why = "high-risk: English kept, candidate queued for review"
        elif k in flat and flat[k] != t and k not in replace:
            why = "existing catalogue value kept"
        else:
            why = check_draft(src, t, lang)
            why = f"failed check: {why}" if why else None
        if why:
            skipped.append({"key": k, "why": why})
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
            "method": METHOD, "date": dt.date.today().isoformat(),
            "source": f"translation-service/glossary/ai_drafts/{batch['batch']}.json",
            "status": "ai_assisted_draft_unreviewed", "keys": set_keys, "replaced": replaced})
        tmm.save_catalog(locale, cat, flat, repo)
    return {"locale": locale, "set": len(set_keys), "replaced": len(replaced), "skipped": skipped}


def sheet(batch: dict, repo: Path = REPO) -> Path:
    path = repo / "docs" / "i18n-fx" / "review-queue" / f"ai-drafts-{batch['batch']}.csv"
    items = {i["key"]: i for i in batch["items"]}
    import translation_memory as tmm  # noqa: PLC0415
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["locale", "key", "source_en", "context", "candidate", "status", "in_catalogue_now",
                    "acceptable (Y/N)", "corrected_translation", "reviewer_id", "reviewer_qualification", "review_date"])
        for locale, tr in sorted(batch.get("translations", {}).items()):
            _c, flat = tmm.load_catalog(locale, repo)
            low = set(batch.get("low_confidence", {}).get(locale, []))
            rej = batch.get("rejected_at_backtranslation", {}).get(locale, {})
            for k in sorted(tr):
                i = items.get(k, {"en": "", "context": ""})
                if k in low:
                    st = "low confidence: not applied"
                elif k in rej:
                    st = f"rejected at back-translation: {rej[k]}"
                elif flat.get(k) == tr[k]:
                    st = "Preview (AI-assisted draft)"
                elif qp.preview_block(locale, k, i["en"]):
                    st = "high-risk: English shown; candidate for specialist review"
                else:
                    st = "not applied (see apply output)"
                w.writerow([locale, k, i["en"], i["context"], tr[k], st, flat.get(k, ""), "", "", "", "", ""])
    return path


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a1 = sub.add_parser("apply")
    a1.add_argument("batch")
    a1.add_argument("--check", action="store_true")
    a1.add_argument("locales", nargs="*")
    a2 = sub.add_parser("sheet")
    a2.add_argument("batch")
    a = ap.parse_args()
    b = load(a.batch)
    if a.cmd == "sheet":
        print("review sheet ->", sheet(b))
        return
    total = {"set": 0, "replaced": 0}
    for loc in a.locales or sorted(b.get("translations", {})):
        r = apply(b, loc, a.check)
        total["set"] += r["set"]
        total["replaced"] += r["replaced"]
        why: dict[str, int] = {}
        for s in r["skipped"]:
            why[s["why"].split(":")[0]] = why.get(s["why"].split(":")[0], 0) + 1
        fails = [s for s in r["skipped"] if s["why"].startswith("failed check")]
        print(f"{loc:12} set {r['set']:3}  replaced {r['replaced']:3}  skipped {why}" + (f"  {fails[:3]}" if fails else ""))
    if not a.check:
        print("review sheet ->", sheet(b))
    print(json.dumps(total))


if __name__ == "__main__":
    main()
