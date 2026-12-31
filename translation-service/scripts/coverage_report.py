#!/usr/bin/env python3
"""Per-locale coverage of the UI catalogues, with the reason each missing key falls back to English.

Coverage only counts keys that have a machine draft. It says nothing about accuracy: every
drafted locale is MACHINE_DRAFT_UNREVIEWED until a qualified human reviewer signs it off.

  coverage_report.py --out after.json [--baseline before.json] [--since 2026-12-26T05:50:00+00:00]

With --baseline the report adds before/after numbers. With --since it also counts, from the
catalogue metadata, the keys merged, replaced and withheld by drafting runs after that time.
"""
import argparse, json, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
MSG = ROOT / "frontend" / "messages"


def flat(d, p=""):
    for k, v in d.items():
        if k == "_meta":
            continue
        if isinstance(v, dict):
            yield from flat(v, p + k + ".")
        elif isinstance(v, str):
            yield p + k, v


def arrays(d, p=""):
    """Array-valued keys (lists of labels); counted separately, as the baseline counted strings only."""
    for k, v in d.items():
        if k == "_meta":
            continue
        if isinstance(v, dict):
            yield from arrays(v, p + k + ".")
        elif isinstance(v, list):
            yield p + k


def category(reason: str) -> str:
    r = reason or ""
    if r.startswith("withheld at local review"):
        return "local review"
    if r.startswith("withheld at automated audit"):
        return "automated audit"
    if r.startswith("withheld by risk policy"):
        return "risk policy (high-risk, grade C/D)"
    if r.startswith("withheld at source change"):
        return "English source changed"
    if r.startswith("back-translation chrF"):
        return "QE gate"
    if r.startswith("same output as the previously withheld"):
        return "same as rejected output"
    return "drafter check"


def reasons(meta):
    """Latest recorded reason per key: drafting runs in order, then catalogue-level withholds."""
    out = {}
    for pd in meta.get("partial_drafts", []):
        for w in pd.get("withheld_keys", []):
            out[w["key"]] = w.get("reason", "")
    for w in meta.get("withheld_keys", []):
        out[w["key"]] = w.get("reason", "")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--baseline")
    ap.add_argument("--since")
    a = ap.parse_args()
    en = json.loads((MSG / "en-US.json").read_text())
    src = dict(flat(en))
    src_arrays = set(arrays(en))
    base = json.loads(pathlib.Path(a.baseline).read_text())["locales"] if a.baseline else {}
    rep = {"source_keys": len(src), "source_array_keys": len(src_arrays), "locales": {}}
    for f in sorted(MSG.glob("*.json")):
        loc = f.stem
        if loc in ("en-US", "en-GB"):
            continue
        d = json.loads(f.read_text())
        meta = d.get("_meta", {})
        have = dict(flat(d))
        missing = [k for k in src if k not in have]
        why = reasons(meta)
        by = {}
        for k in missing:
            c = category(why[k]) if k in why else "never drafted"
            by[c] = by.get(c, 0) + 1
        e = {"status": meta.get("status"), "translated": len(src) - len(missing), "missing": len(missing),
             "coverage_pct": round(100 * (len(src) - len(missing)) / len(src), 1),
             "missing_by_reason": dict(sorted(by.items(), key=lambda x: -x[1])),
             "array_keys_translated": len(src_arrays & set(arrays(d)))}
        if loc in base:
            b = base[loc]
            e["before"] = {"translated": b["translated"], "missing": b["missing"], "coverage_pct": b["coverage_pct"]}
        if a.since:
            runs = [p for p in meta.get("partial_drafts", []) if str(p.get("generated_at", "")) >= a.since]
            e["since"] = {"runs": len(runs),
                          "keys_merged": len({k for p in runs for k in p.get("keys", [])}),
                          "existing_drafts_replaced": len({r["key"] for p in runs for r in p.get("replaced", [])}),
                          "needs_local_review": len({k for p in runs for k in p.get("needs_local_review", [])})}
            day = a.since[:10]
            e["since"]["withheld_by_audit_or_review"] = sum(
                1 for w in meta.get("withheld_keys", []) if day in str(w.get("reason", "")))
        rep["locales"][loc] = e
    pathlib.Path(a.out).write_text(json.dumps(rep, ensure_ascii=False, indent=1) + "\n")
    for loc, e in rep["locales"].items():
        b = e.get("before", {})
        print(f"{loc:11} {b.get('coverage_pct', '-'):>5} -> {e['coverage_pct']:>5}  missing {b.get('missing', '-')} -> {e['missing']}  {e['missing_by_reason']}  {e.get('since', '')}")


if __name__ == "__main__":
    main()
