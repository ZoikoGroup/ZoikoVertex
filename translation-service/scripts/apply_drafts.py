#!/usr/bin/env python3
"""Merge a dry-run draft (draft_ui_catalog.py --dry-run) into a UI catalogue, gated on
back-translation QE (backtranslate_qe.py).

A candidate is merged only when
  * it passed every drafter check (reason is null),
  * it differs from any output previously withheld for that key,
  * its back-translation chrF++ is >= --min-chrf,
  * the acceptance policy allows it (quality_policy.preview_block: high-risk strings stay in English
    for locales whose sample grade is not A/B), and
  * with --replace-existing, it also replaces an existing entry only when that entry is
    NOT locally or human reviewed (tm/<locale>.json) and the candidate's QE is not worse than the old one's by more
    than --margin (both scored by the same reverse model).
Everything else is withheld (falls back to English) with the reason recorded.
Merged keys stay MACHINE_DRAFT_UNREVIEWED. Keys re-drafted after a local-review rejection are
listed in needs_local_review for a person to check.

Usage: python scripts/apply_drafts.py --locale hi-IN --dry dry.json --qe qe-new.json [--qe-old qe-old.json]
           --model MODEL --min-chrf 35 [--replace-existing --margin 5 --keep-keys k1,k2]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from draft_ui_catalog import REPO, flatten, unflatten  # noqa: E402
import quality_policy as qp  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--locale", required=True)
    ap.add_argument("--dry", required=True)
    ap.add_argument("--qe", required=True, help="QE of the dry-run candidates")
    ap.add_argument("--qe-old", help="QE of the current catalogue (needed with --replace-existing)")
    ap.add_argument("--model", required=True)
    ap.add_argument("--min-chrf", type=float, required=True)
    ap.add_argument("--replace-existing", action="store_true")
    ap.add_argument("--margin", type=float, default=5.0)
    ap.add_argument("--require-gain", action="store_true",
                    help="with --replace-existing: replace only when the new QE beats the old by at least --margin "
                         "(for a model switch); an entry without an old QE score is kept")
    ap.add_argument("--keep-keys", default="", help="comma-separated keys never replaced (locally reviewed)")
    ap.add_argument("--report", help="write a JSON summary of every decision here")
    a = ap.parse_args()

    path = REPO / "frontend" / "messages" / f"{a.locale}.json"
    cat = json.loads(path.read_text("utf-8"))
    meta = cat.get("_meta", {})
    flat = {ns: flatten(v) for ns, v in cat.items() if not ns.startswith("_")}
    dry = json.loads(Path(a.dry).read_text("utf-8"))
    qe = json.loads(Path(a.qe).read_text("utf-8"))["items"]
    qe_old = json.loads(Path(a.qe_old).read_text("utf-8"))["items"] if a.qe_old else {}
    # Policy v2 (report 31): human-reviewed entries are never replaced, and high-risk strings stay in
    # English for locales whose sample grade does not allow them.
    keep = set(filter(None, a.keep_keys.split(","))) | qp.human_reviewed_keys(a.locale, REPO)
    prior = {w["key"]: w for w in meta.get("withheld_keys", [])}
    for p in meta.get("partial_drafts", []):
        for w in p.get("withheld_keys", []):
            prior.setdefault(w["key"], w)

    merged, replaced, withheld, superseded, review = [], [], [], [], []
    decisions = {}
    for fk, v in dry.items():
        ns, key = fk.split(".", 1)
        have = flat.get(ns, {}).get(key)
        if have is not None and not a.replace_existing:
            continue
        out, reason = v.get("output") or "", v.get("reason")
        score = qe.get(fk, {}).get("chrf")
        prev = prior.get(fk)
        if not reason and prev and out == prev.get("output"):
            reason = "same output as the previously withheld draft"
        if not reason and score is not None and score < a.min_chrf:
            reason = f"back-translation chrF++ {score} < {a.min_chrf} (likely meaning error): {qe[fk]['back_translation'][:80]}"
        if not reason:
            reason = qp.preview_block(a.locale, fk, v.get("source") or "")
        if have is not None:
            old = qe_old.get(fk, {}).get("chrf")
            if fk in keep or reason or out == have:
                decisions[fk] = "kept existing"
                continue
            if old is not None and score is not None and score < old - a.margin:
                decisions[fk] = f"kept existing (old QE {old} > new {score})"
                continue
            if a.require_gain and (old is None or score is None or score < old + a.margin):
                decisions[fk] = f"kept existing (no clear gain: old QE {old}, new {score})"
                continue
            flat[ns][key] = out
            replaced.append({"key": fk, "previous": have, "chrf_old": old, "chrf_new": score})
            decisions[fk] = f"replaced (QE {old} -> {score})"
            continue
        if reason:
            withheld.append({"key": fk, "reason": reason, "output": out})
            decisions[fk] = "withheld: " + reason[:60]
            continue
        flat.setdefault(ns, {})[key] = out
        merged.append(fk)
        decisions[fk] = f"merged (QE {score})"
        if prev:
            superseded.append(prev)
            if str(prev.get("reason", "")).startswith("withheld at local"):
                review.append(fk)

    gone = {w["key"] for w in superseded}
    meta["withheld_keys"] = [w for w in meta.get("withheld_keys", []) if w["key"] not in gone]
    meta["status"] = "MACHINE_DRAFT_UNREVIEWED"
    meta.setdefault("partial_drafts", []).append({
        "method": "whole-unit masked drafting + back-translation QE gate (apply_drafts.py)",
        "model": a.model, "min_chrf": a.min_chrf,
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "keys": merged, "replaced": replaced, "withheld_keys": withheld,
        "superseded_withholds": superseded, "needs_local_review": review,
    })
    out = {"_meta": meta, **{ns: unflatten(v) for ns, v in flat.items()}}
    path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", "utf-8")
    summary = {"locale": a.locale, "merged_new": len(merged), "replaced_existing": len(replaced),
               "withheld": len(withheld), "needs_local_review": len(review)}
    if a.report:
        Path(a.report).write_text(json.dumps({"summary": summary, "decisions": decisions}, ensure_ascii=False, indent=1), "utf-8")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
