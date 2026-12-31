#!/usr/bin/env python3
"""Benchmark candidate models on representative ZoikoVertex interface strings (report §32.5).

Runs on the company machine, against models served locally behind an OpenAI-compatible endpoint
(same prompts, glossary and validators as scripts/llm_draft.py). The decisive measure is blind
native review; automatic numbers only screen candidates out.

  build-set  stratified sample of en-US (+serverErrors) → benchmark/data/ui-bench-v1.json
  run        translate the set with one model for given locales → results/<tag>/<model>/<locale>.json
  export-qe  MetricX-24 input (reference-free: source + hypothesis) per model/locale
  sheets     blind review CSVs per locale (candidates shuffled and anonymised; key kept separately)
  score      read completed sheets → meaning-error rate, high-risk errors, policy batch verdict

Nothing here writes a catalogue or invents a score: `score` only counts what reviewers entered.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import random
import re
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
sys.path.insert(0, str(ROOT / "scripts"))
import draft_ui_catalog as dc  # noqa: E402
import llm_draft as ld  # noqa: E402
import quality_policy as qp  # noqa: E402

SET_PATH = ROOT / "benchmark" / "data" / "ui-bench-v1.json"
REVIEW_COLS = ["meaning_ok (Y/N)", "severity (none/minor/major/critical)", "terminology_ok (Y/N)",
               "fluency (1-5)", "notes"]


# ── dataset ──────────────────────────────────────────────────────────────────────────────────

def stratum(fk: str, text: str) -> list[str]:
    tags = []
    words = len(re.sub(r"\{[^}]*\}", "", text).split())
    tags.append("label" if words <= 3 else "sentence" if words <= 14 else "long")
    if ld.PLURAL_RX.search(text):
        tags.append("plural")
    elif "{" in text:
        tags.append("placeholder")
    if re.search(r"</?[A-Za-z]", text):
        tags.append("rich_text")
    if text.isupper() and len(text) > 2:
        tags.append("all_caps")
    tags += [f"risk:{c}" for c in qp.high_risk(fk, text)]
    if dc.contextualize(fk, text)[1]:
        tags.append("ambiguous_sense")
    if fk.startswith("serverErrors."):
        tags.append("server_error")
    return tags


def build_set(size: int, seed: int) -> dict:
    en = json.loads((REPO / "frontend" / "messages" / "en-US.json").read_text("utf-8"))
    src = qp._flat({k: v for k, v in en.items() if not k.startswith("_")})
    rng = random.Random(seed)
    by_tag: dict[str, list[str]] = defaultdict(list)
    for fk, t in src.items():
        if not re.search(r"[A-Za-z]{2,}", t):
            continue
        for tag in stratum(fk, t):
            by_tag[tag].append(fk)
        by_tag["ns:" + fk.split(".", 1)[0]].append(fk)
    # Quotas: every risk category, sense rule, plural and server errors are over-sampled; then
    # namespaces round-robin so each product area is represented.
    quotas = {"plural": 15, "placeholder": 20, "rich_text": 8, "all_caps": 6, "ambiguous_sense": 20, "server_error": 30,
              "long": 12, **{t: 12 for t in by_tag if t.startswith("risk:")}}
    chosen: list[str] = []
    for tag, q in quotas.items():
        pool = [k for k in by_tag.get(tag, []) if k not in chosen]
        chosen += rng.sample(pool, min(q, len(pool)))
    namespaces = sorted(t for t in by_tag if t.startswith("ns:"))
    pools = {t: rng.sample(by_tag[t], len(by_tag[t])) for t in namespaces}
    while len(chosen) < size and any(pools.values()):
        for t in namespaces:
            while pools[t] and pools[t][-1] in chosen:
                pools[t].pop()
            if pools[t] and len(chosen) < size:
                chosen.append(pools[t].pop())
    items = [{"id": f"ui{i:03d}", "key": fk, "source": src[fk], "strata": stratum(fk, src[fk])}
             for i, fk in enumerate(sorted(chosen[:size]))]
    counts = Counter(t for i in items for t in i["strata"])
    return {"version": "ui-bench-v1", "seed": seed, "size": len(items),
            "source_sha": hashlib.sha256(json.dumps(src, sort_keys=True).encode()).hexdigest()[:16],
            "strata": dict(sorted(counts.items())), "items": items}


# ── run ──────────────────────────────────────────────────────────────────────────────────────

def run_model(bench: dict, locales: list[str], call, model: str, out_dir: Path, batch: int = 20) -> None:
    profiles, glossary = ld.load_profiles(), ld.load_glossary()
    for loc in locales:
        prof, lang = profiles[loc], loc.split("-")[0]
        items = [dict(ld.build_item(i["key"], i["source"], lang, glossary), id=i["id"]) for i in bench["items"]]
        res, t_all = {}, time.time()
        for b in range(0, len(items), batch):
            chunk = items[b: b + batch]
            t0 = time.time()
            got = ld.parse_reply(call(ld.system_prompt(loc, prof), ld.user_prompt(chunk, [])))
            dt_ = (time.time() - t0) / len(chunk)
            for i in chunk:
                out = got.get(i["id"])
                res[i["id"]] = {"key": i["key"], "source": i["source"], "output": out,
                                "auto_reason": ld.validate(i["source"], out, lang, prof), "seconds": round(dt_, 3)}
        passed = sum(1 for r in res.values() if not r["auto_reason"])
        summary = {"model": model, "locale": loc, "n": len(res), "auto_pass": passed,
                   "auto_pass_rate": round(passed / max(len(res), 1), 3), "wall_seconds": round(time.time() - t_all, 1),
                   "auto_fail_reasons": Counter(re.sub(r"[:'\"].*", "", r["auto_reason"]) for r in res.values() if r["auto_reason"]).most_common(8)}
        path = out_dir / model.replace("/", "__") / f"{loc}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"summary": summary, "bench": bench["version"], "prompt": ld.PROMPT_VERSION, "items": res},
                                   ensure_ascii=False, indent=1) + "\n", "utf-8")
        print(json.dumps(summary, ensure_ascii=False))


# ── QE export, review sheets, scoring ────────────────────────────────────────────────────────

def results(out_dir: Path) -> dict[str, dict[str, dict]]:
    """{locale: {model: items}}"""
    r: dict = defaultdict(dict)
    for p in sorted(out_dir.glob("*/*.json")):
        d = json.loads(p.read_text("utf-8"))
        r[d["summary"]["locale"]][d["summary"]["model"]] = d["items"]
    return r


def export_qe(out_dir: Path, dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    for loc, models in results(out_dir).items():
        for model, items in models.items():
            f = dest / f"{model.replace('/', '__')}.{loc}.jsonl"
            with f.open("w", encoding="utf-8") as fh:
                for iid, r in sorted(items.items()):
                    if r["output"]:
                        fh.write(json.dumps({"id": iid, "source": r["source"], "hypothesis": r["output"], "reference": ""},
                                            ensure_ascii=False) + "\n")
    print(f"MetricX-24 inputs -> {dest} (run with the metricx24 predict script, qe mode: --qe)")


def make_sheets(out_dir: Path, dest: Path, seed: int) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    key: dict = {}
    for loc, models in results(out_dir).items():
        rng = random.Random(f"{seed}:{loc}")
        names = sorted(models)
        rows = []
        ids = sorted(set().union(*[set(m) for m in models.values()]))
        for iid in ids:
            any_r = next(models[m][iid] for m in names if iid in models[m])
            order = names[:]
            rng.shuffle(order)                                    # per-row order: no positional bias
            key.setdefault(loc, {})[iid] = order
            row = {"item_id": iid, "key": any_r["key"], "source_en": any_r["source"],
                   "high_risk": ",".join(qp.high_risk(any_r["key"], any_r["source"]))}
            for n, m in enumerate(order):
                letter = chr(65 + n)
                r = models[m].get(iid, {})
                row[f"{letter}_translation"] = r.get("output") or ""
                for c in REVIEW_COLS:
                    row[f"{letter}_{c}"] = ""
            rows.append(row)
        rng.shuffle(rows)
        with (dest / f"ui-bench-review.{loc}.csv").open("w", newline="", encoding="utf-8") as fh:
            cols = ["reviewer_id", "reviewer_qualification", "review_date", *rows[0].keys()]
            w = csv.DictWriter(fh, fieldnames=cols)
            w.writeheader()
            for r in rows:
                w.writerow({"reviewer_id": "", "reviewer_qualification": "", "review_date": "", **r})
    (dest / "BLIND-KEY.do-not-send-to-reviewers.json").write_text(json.dumps(key, indent=1) + "\n", "utf-8")
    print(f"review sheets -> {dest}; keep BLIND-KEY away from reviewers")


def score(sheets: Path, out: Path) -> dict:
    key = json.loads((sheets / "BLIND-KEY.do-not-send-to-reviewers.json").read_text("utf-8"))
    tally: dict = defaultdict(lambda: Counter())
    for f in sorted(sheets.glob("ui-bench-review.*.csv")):
        loc = f.name.split(".")[1]
        for r in csv.DictReader(f.open(encoding="utf-8")):
            if not all((r.get(c) or "").strip() for c in ("reviewer_id", "reviewer_qualification", "review_date")):
                continue                                          # unreviewed rows never count
            for n, model in enumerate(key[loc][r["item_id"]]):
                L = chr(65 + n)
                ok = (r.get(f"{L}_meaning_ok (Y/N)") or "").strip().upper()
                if ok not in ("Y", "N"):
                    continue
                t = tally[(loc, model)]
                t["n"] += 1
                if ok == "N":
                    t["meaning_errors"] += 1
                    if r.get("high_risk"):
                        t["high_risk_errors"] += 1
                if (r.get(f"{L}_terminology_ok (Y/N)") or "").strip().upper() == "N":
                    t["terminology_errors"] += 1
                if (r.get(f"{L}_severity (none/minor/major/critical)") or "").strip().lower() == "critical":
                    t["critical"] += 1
    report = []
    for (loc, model), t in sorted(tally.items()):
        ok, why = qp.batch_acceptable(t["n"], t["meaning_errors"], t["high_risk_errors"])
        zeros = dict.fromkeys(("meaning_errors", "high_risk_errors", "terminology_errors", "critical"), 0)
        report.append({"locale": loc, "model": model, **zeros, **t, "meaning_error_rate": round(t["meaning_errors"] / t["n"], 3),
                       "policy_batch_verdict": "accept" if ok else "reject", "why": why})
    out.write_text(json.dumps({"source": "human review sheets", "rows": report}, ensure_ascii=False, indent=1) + "\n", "utf-8")
    for r in report:
        print(json.dumps(r, ensure_ascii=False))
    return {"rows": report}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build-set")
    b.add_argument("--size", type=int, default=240)
    b.add_argument("--seed", type=int, default=20261228)
    b.add_argument("--out", default=str(SET_PATH))
    r = sub.add_parser("run")
    r.add_argument("--model", required=True)
    r.add_argument("--base-url", default="http://127.0.0.1:8000/v1")
    r.add_argument("--allow-host", action="append", default=[])
    r.add_argument("--locales", required=True, help="comma-separated")
    r.add_argument("--out-dir", required=True)
    r.add_argument("--set", default=str(SET_PATH))
    r.add_argument("--batch", type=int, default=20)
    r.add_argument("--mock", action="store_true", help="offline plumbing check (outputs are the English source)")
    q = sub.add_parser("export-qe")
    q.add_argument("--out-dir", required=True)
    q.add_argument("--dest", required=True)
    s = sub.add_parser("sheets")
    s.add_argument("--out-dir", required=True)
    s.add_argument("--dest", required=True)
    s.add_argument("--seed", type=int, default=7)
    c = sub.add_parser("score")
    c.add_argument("--sheets", required=True)
    c.add_argument("--out", required=True)
    a = ap.parse_args()
    if a.cmd == "build-set":
        d = build_set(a.size, a.seed)
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(d, ensure_ascii=False, indent=1) + "\n", "utf-8")
        print(f"{d['size']} items -> {a.out}\nstrata: {d['strata']}")
    elif a.cmd == "run":
        bench = json.loads(Path(a.set).read_text("utf-8"))
        if a.mock:
            call = ld.mock_backend()
        else:
            ld.check_endpoint(a.base_url, a.allow_host)
            call = ld.openai_backend(a.base_url, a.model, None, 900, 0.0, 4096)
        run_model(bench, a.locales.split(","), call, a.model, Path(a.out_dir), a.batch)
    elif a.cmd == "export-qe":
        export_qe(Path(a.out_dir), Path(a.dest))
    elif a.cmd == "sheets":
        make_sheets(Path(a.out_dir), Path(a.dest), a.seed)
    else:
        score(Path(a.sheets), Path(a.out))


if __name__ == "__main__":
    main()
