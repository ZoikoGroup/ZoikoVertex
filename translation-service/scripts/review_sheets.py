#!/usr/bin/env python3
"""Bilingual human-review sheets: generate them, and score them once filled.

  make-mt        Machine output from the running service for FLORES-200 devtest
                 sentences (the same first-N set the benchmark uses), one CSV
                 per pair/model, with the FLORES human reference for context.
  make-catalog   The UI catalogue drafts (frontend/messages/<locale>.json)
                 against en-US, one row per key.
  score          Summarise filled sheets. Only rows a reviewer actually filled
                 in are counted; nothing is estimated. Exit code 2 when no row
                 has been reviewed.

Sheets are UTF-8 with a BOM so spreadsheet tools show Arabic and Devanagari
correctly. FLORES-200 is CC-BY-SA-4.0: sheets built from it carry that licence
and attribution, and are not committed (see the .gitignore next to them).

Review rubric (columns a reviewer fills in):
  adequacy 1-5        meaning preserved (5 = all of it)
  fluency 1-5         natural, grammatical target language (5 = native-like)
  error_category      none | accuracy | omission | addition | terminology |
                      grammar | spelling | locale | style | protected_value
  severity            none | minor | major | critical
                      critical = changes meaning in a way that could cause harm
                      or liability (amounts, dates, names, legal/health/
                      financial meaning, offensive output)
  acceptable          yes | no   (usable as-is, or after a minor edit only)
  corrected_translation, comments
  reviewer_id, reviewer_qualification (e.g. "native ar-SA, professional
  translator"), review_date (YYYY-MM-DD)

Release targets (spec): >= 95% acceptable, zero critical errors, per pair.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import sys
import urllib.request
from pathlib import Path

FLORES_CODES = {"en": "eng_Latn", "ar": "arb_Arab", "hi": "hin_Deva", "fr": "fra_Latn", "es": "spa_Latn",
                "de": "deu_Latn", "pt": "por_Latn", "ja": "jpn_Jpan", "zh": "zho_Hans"}
REVIEW_COLUMNS = [
    "adequacy", "fluency", "error_category", "severity", "acceptable",
    "corrected_translation", "comments", "reviewer_id", "reviewer_qualification", "review_date",
]
CATEGORIES = {"none", "accuracy", "omission", "addition", "terminology", "grammar", "spelling", "locale", "style", "protected_value"}
SEVERITIES = {"none", "minor", "major", "critical"}
TARGET_ACCEPTABLE = 0.95


def _write(path: Path, header: list[str], rows: list[list[str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def _post(base: str, token: str, path: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(
        base + path, method="POST" if body is not None else "GET",
        data=json.dumps(body).encode() if body is not None else None,
        headers={"X-Internal-Token": token, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=900) as r:
        return json.load(r)


def make_mt(a: argparse.Namespace) -> None:
    token = os.environ["TS_INTERNAL_TOKEN"]
    src_lang, tgt_lang = a.pair.split("-")
    flores = Path(a.flores_dir) / "devtest"
    src = (flores / f"{FLORES_CODES[src_lang]}.devtest").read_text("utf-8").splitlines()[: a.n]
    ref = (flores / f"{FLORES_CODES[tgt_lang]}.devtest").read_text("utf-8").splitlines()[: a.n]
    hyps: list[str] = []
    revision = ""
    for i in range(0, len(src), 4):
        out = _post(a.base_url, token, "/v1/translate", {
            "source_lang": src_lang, "target_lang": tgt_lang, "model_id": a.model, "segments": src[i:i + 4]})
        if out["model_id"] != a.model:
            sys.exit(f"service used {out['model_id']}, not {a.model}")
        revision = out["revision"]
        hyps += out["translations"]
    header = ["item_id", "pair", "model_id", "model_revision", "source", "machine_translation", "reference_translation"] + REVIEW_COLUMNS
    rows = [[f"flores-devtest-{i + 1}", a.pair, a.model, revision, s, h, r] + [""] * len(REVIEW_COLUMNS)
            for i, (s, h, r) in enumerate(zip(src, hyps, ref))]
    out_path = Path(a.out) / f"mt__{a.pair}__{a.model}.csv"
    _write(out_path, header, rows)
    print(f"wrote {out_path} ({len(rows)} rows, revision {revision[:8]})")


def make_catalog(a: argparse.Namespace) -> None:
    msgs = Path(a.messages_dir)
    en = json.loads((msgs / "en-US.json").read_text("utf-8"))
    cat = json.loads((msgs / f"{a.locale}.json").read_text("utf-8"))
    meta = cat.get("_meta", {})
    header = ["item_id", "locale", "priority", "catalog_status", "source_en", "machine_translation",
              "auto_qe_backtranslation_chrf", "rejected_machine_output_do_not_use_as_is"] + REVIEW_COLUMNS
    # Keys the drafter withheld (hallucinated or corrupted output) need a human translation.
    # The latest reason wins: top-level withholds (audit / local review) override older drafts.
    withheld: dict = {}
    for pd in meta.get("partial_drafts") or []:
        withheld.update({w["key"]: w for w in pd.get("withheld_keys") or []})
    withheld.update({w["key"]: w for w in meta.get("withheld_keys") or []})
    qe = {}
    for qf in a.qe or []:
        # key -> (scored output, chrF++); a score is shown only next to the exact output it scored
        qe.update({k: (v.get("output"), v["chrf"]) for k, v in json.loads(Path(qf).read_text("utf-8"))["items"].items()})
    # P1 = always visible (sidebar, header, breadcrumbs, shared controls); P2 = page content.
    def priority(item: str) -> str:
        return "P1" if item.startswith(("shell.", "common.", "language.", "displayCurrency.", "header.")) else "P2"
    def flat(node: dict, pre: str = "") -> dict:
        """Nested message groups -> dotted keys; non-string values (lists read with t.raw) are not messages."""
        out: dict = {}
        for k, v in node.items():
            if isinstance(v, dict):
                out.update(flat(v, f"{pre}{k}."))
            elif isinstance(v, str):
                out[f"{pre}{k}"] = v
        return out

    rows = []
    for ns, entries in en.items():
        if ns == "_meta" or not isinstance(entries, dict):
            continue
        drafted = flat(cat.get(ns, {})) if isinstance(cat.get(ns), dict) else {}
        for key, text in flat(entries).items():
            item, draft = f"{ns}.{key}", drafted.get(key)
            rejected = ""
            if isinstance(draft, str):
                status, mt = str(meta.get("status", "")), draft
            elif item in withheld:
                status, mt = f"WITHHELD: {withheld[item]['reason']}", ""   # translate from scratch
                rejected = withheld[item].get("output", "")
            elif a.locale.startswith("en-"):
                status, mt = "INHERITED_FROM_en-US", text              # confirm or override
            elif meta.get("status") == "NOT_STARTED":
                status, mt = "TRANSLATE_FROM_SCRATCH", ""              # e.g. machine draft rejected
            else:
                continue
            scored, chrf = qe.get(item, (None, ""))
            chrf = chrf if scored is not None and scored in (mt, rejected) and scored != "" else ""
            rows.append([item, a.locale, priority(item), status, text, mt, chrf, rejected] + [""] * len(REVIEW_COLUMNS))
    rows.sort(key=lambda r: (r[2], r[0]))
    out_path = Path(a.out) / f"catalog__{a.locale}.csv"
    _write(out_path, header, rows)
    print(f"wrote {out_path} ({len(rows)} rows)")


def score_rows(rows: list[dict]) -> dict:
    """Summarise reviewed rows. A row counts only if severity and acceptable are filled."""
    reviewed, problems = [], []
    for r in rows:
        sev, acc = (r.get("severity") or "").strip().lower(), (r.get("acceptable") or "").strip().lower()
        if not sev and not acc:
            continue
        rid = r.get("item_id", "?")
        if sev not in SEVERITIES:
            problems.append(f"{rid}: severity '{sev}' is not one of {sorted(SEVERITIES)}")
            continue
        if acc not in {"yes", "no"}:
            problems.append(f"{rid}: acceptable must be yes or no")
            continue
        cat = (r.get("error_category") or "none").strip().lower()
        if cat not in CATEGORIES:
            problems.append(f"{rid}: error_category '{cat}' is not recognised")
        if not (r.get("reviewer_id") or "").strip():
            problems.append(f"{rid}: reviewer_id is missing")
        if not (r.get("reviewer_qualification") or "").strip():
            problems.append(f"{rid}: reviewer_qualification is missing")
        if acc == "yes" and sev in {"major", "critical"}:
            problems.append(f"{rid}: marked acceptable with a {sev} error")
        reviewed.append((r, sev, acc))

    def mean(col: str) -> float | None:
        vals = []
        for r, _, _ in reviewed:
            v = (r.get(col) or "").strip()
            if v:
                try:
                    n = int(v)
                except ValueError:
                    problems.append(f"{r.get('item_id', '?')}: {col} '{v}' is not 1-5")
                    continue
                if 1 <= n <= 5:
                    vals.append(n)
                else:
                    problems.append(f"{r.get('item_id', '?')}: {col} {n} is not 1-5")
        return round(sum(vals) / len(vals), 3) if vals else None

    n = len(reviewed)
    acceptable = sum(1 for _, s, a in reviewed if a == "yes" and s in {"none", "minor"})
    critical = sum(1 for _, s, _ in reviewed if s == "critical")
    by_sev = {s: sum(1 for _, x, _ in reviewed if x == s) for s in sorted(SEVERITIES)}
    return {
        "rows": len(rows),
        "reviewed": n,
        "coverage": round(n / len(rows), 4) if rows else 0.0,
        "acceptable": acceptable,
        "acceptable_rate": round(acceptable / n, 4) if n else None,
        "critical": critical,
        "severity_counts": by_sev,
        "adequacy_mean": mean("adequacy"),
        "fluency_mean": mean("fluency"),
        "reviewers": sorted({(r.get("reviewer_id") or "").strip() for r, _, _ in reviewed} - {""}),
        "meets_target": (n == len(rows) and n > 0 and not problems
                         and acceptable / n >= TARGET_ACCEPTABLE and critical == 0),
        "problems": problems,
    }


def score(a: argparse.Namespace) -> int:
    results = {}
    for p in a.sheets:
        with open(p, encoding="utf-8-sig", newline="") as f:
            results[Path(p).name] = score_rows(list(csv.DictReader(f)))
    out = {"scored_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "target_acceptable_rate": TARGET_ACCEPTABLE,
           "note": "Only rows filled in by reviewers are counted. meets_target requires every row reviewed, no data problems, >=95% acceptable and zero critical.",
           "sheets": results}
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if any(r["reviewed"] for r in results.values()) else 2


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("make-mt")
    m.add_argument("--flores-dir", required=True)
    m.add_argument("--pair", required=True,
                   choices=[f"{a}-{b}" for a in FLORES_CODES for b in FLORES_CODES if "en" in (a, b) and a != b])
    m.add_argument("--model", required=True)
    m.add_argument("--n", type=int, default=50)
    m.add_argument("--base-url", default="http://127.0.0.1:8088")
    m.add_argument("--out", required=True)
    c = sub.add_parser("make-catalog")
    c.add_argument("--messages-dir", required=True)
    c.add_argument("--locale", required=True)
    c.add_argument("--out", required=True)
    c.add_argument("--qe", nargs="*", help="backtranslate_qe.py outputs whose chrF++ scores fill auto_qe_backtranslation_chrf")
    s = sub.add_parser("score")
    s.add_argument("sheets", nargs="+")
    a = ap.parse_args()
    if a.cmd == "make-mt":
        make_mt(a)
    elif a.cmd == "make-catalog":
        make_catalog(a)
    else:
        sys.exit(score(a))


if __name__ == "__main__":
    main()
