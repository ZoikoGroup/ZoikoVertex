#!/usr/bin/env python3
"""Automatic MT benchmark against the running translation service.

Measures, for each requested pair:
  * BLEU and chrF++ (sacrebleu) on the first N sentences of FLORES-200 devtest
  * latency per sentence through the real HTTP API
  * model id + pinned revision actually used

Not measured here, and reported as PENDING (never estimated):
  * COMET (Unbabel/wmt22-comet-da, Apache-2.0) - model not installed
  * human adequacy/fluency review
  * pairs whose models are not installed

FLORES-200 (CC-BY-SA-4.0) is not redistributed: pass --flores-dir pointing
at an extracted copy (flores200_dataset/).

Usage:
  TS_INTERNAL_TOKEN=... python benchmark/run_benchmark.py --flores-dir /path/flores200_dataset \
      --pairs en-ar,ar-en,en-hi,hi-en --n 200 --out benchmark/results
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import statistics
import time
import urllib.request
from pathlib import Path

FLORES = {"en": "eng_Latn", "ar": "arb_Arab", "hi": "hin_Deva", "fr": "fra_Latn", "es": "spa_Latn",
          "de": "deu_Latn", "pt": "por_Latn", "ja": "jpn_Jpan", "zh": "zho_Hans",
          # report 31 (UI-catalogue languages benchmarked with m2m100-418m)
          "ko": "kor_Hang", "ms": "zsm_Latn", "sw": "swh_Latn", "fil": "tgl_Latn", "ru": "rus_Cyrl",
          "th": "tha_Thai", "ur": "urd_Arab", "bn": "ben_Beng", "pl": "pol_Latn", "vi": "vie_Latn"}
# sacrebleu BLEU tokenizer per target. ja uses character tokens because ja-mecab (MeCab) is not
# installed here: ja BLEU is therefore NOT comparable with published ja-mecab scores.
BLEU_TOKENIZE = {"hi": "flores200", "zh": "zh", "ja": "char", "ko": "flores200", "th": "flores200",
                 "ur": "flores200", "bn": "flores200"}
# Mirrors backend routing PAIR_POLICIES primary candidates.
PRIMARY = {
    ("en", "ar"): "opus-mt-tc-big-en-ar", ("ar", "en"): "opus-mt-ar-en",
    ("en", "hi"): "indictrans2-en-indic-dist-200m", ("hi", "en"): "indictrans2-indic-en-dist-200m",
    ("en", "fr"): "opus-mt-tc-big-en-fr", ("fr", "en"): "opus-mt-fr-en",
    ("en", "es"): "opus-mt-tc-big-en-es", ("es", "en"): "opus-mt-es-en",
    ("en", "de"): "opus-mt-en-de", ("de", "en"): "opus-mt-de-en",
    ("en", "pt"): "opus-mt-tc-big-en-pt", ("pt", "en"): "opus-mt-ROMANCE-en",
    ("en", "ja"): "opus-tatoeba-en-ja", ("ja", "en"): "opus-mt-ja-en",
    ("en", "zh"): "opus-mt-en-zh", ("zh", "en"): "opus-mt-zh-en",
}


def call(url: str, token: str, path: str, body: dict | None = None, timeout: int = 600) -> dict:
    req = urllib.request.Request(
        url + path, method="POST" if body is not None else "GET",
        data=json.dumps(body).encode() if body is not None else None,
        headers={"X-Internal-Token": token, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (localhost service)
        return json.loads(r.read())


def main() -> None:
    import sacrebleu  # noqa: PLC0415

    ap = argparse.ArgumentParser()
    ap.add_argument("--flores-dir", required=True, type=Path)
    ap.add_argument("--pairs", default="en-ar,ar-en,en-hi,hi-en")
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--url", default=os.environ.get("TS_URL", "http://127.0.0.1:8088"))
    ap.add_argument("--out", type=Path, default=Path(__file__).parent / "results")
    ap.add_argument("--model", action="append", default=[], metavar="SRC-TGT=MODEL_ID",
                    help="override the model for a pair (repeatable), e.g. en-ar=opus-mt-tc-big-en-ar")
    a = ap.parse_args()
    token = os.environ["TS_INTERNAL_TOKEN"]

    caps = {m["model_id"]: m for m in call(a.url, token, "/v1/capabilities")["models"]}
    results = []
    for pair in a.pairs.split(","):
        src, tgt = pair.split("-")
        overrides = dict(m.split("=", 1) for m in a.model)
        model_id = overrides.get(pair) or overrides.get("*") or PRIMARY[(src, tgt)]
        cap = caps.get(model_id, {})
        base = {"pair": f"{src}->{tgt}", "model_id": model_id, "license": cap.get("license"),
                "revision": cap.get("revision"), "dataset": f"FLORES-200 devtest (first {a.n})",
                "comet": "PENDING (wmt22-comet-da not installed)", "human_review": "PENDING"}
        if not cap.get("enabled"):
            results.append({**base, "status": "NOT_RUN", "reason": "model not installed/enabled on this host"})
            print(f"{pair}: NOT_RUN ({model_id} unavailable)")
            continue
        srcs = (a.flores_dir / "devtest" / f"{FLORES[src]}.devtest").read_text("utf-8").splitlines()[: a.n]
        refs = (a.flores_dir / "devtest" / f"{FLORES[tgt]}.devtest").read_text("utf-8").splitlines()[: a.n]
        hyps: list[str] = []
        lat: list[float] = []
        t_all = time.perf_counter()
        for i in range(0, len(srcs), a.batch):
            chunk = srcs[i: i + a.batch]
            t0 = time.perf_counter()
            r = call(a.url, token, "/v1/translate", {"source_lang": src, "target_lang": tgt, "model_id": model_id, "segments": chunk})
            lat.append((time.perf_counter() - t0) * 1000 / len(chunk))
            hyps.extend(r["translations"])
            print(f"\r{pair}: {len(hyps)}/{len(srcs)}", end="", flush=True)
        print()
        bleu_m = sacrebleu.BLEU(tokenize=BLEU_TOKENIZE.get(tgt, "13a"))
        chrf_m = sacrebleu.CHRF(word_order=2)
        bleu = bleu_m.corpus_score(hyps, [refs])
        chrf = chrf_m.corpus_score(hyps, [refs])
        results.append({
            **base, "status": "RUN", "n": len(srcs), "device": r.get("device"),
            "bleu": round(bleu.score, 2), "bleu_signature": str(bleu_m.get_signature()),
            "chrf_pp": round(chrf.score, 2), "chrf_signature": str(chrf_m.get_signature()),
            "latency_ms_per_sentence_mean": round(statistics.mean(lat), 1),
            "latency_ms_per_sentence_p95": round(sorted(lat)[max(0, int(len(lat) * 0.95) - 1)], 1),
            "wall_seconds": round(time.perf_counter() - t_all, 1),
            "samples": [{"src": s, "ref": r_, "hyp": h} for s, r_, h in list(zip(srcs, refs, hyps))[:5]],
        })
        print(f"{pair}: BLEU={results[-1]['bleu']} chrF++={results[-1]['chrf_pp']}")

    a.out.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out = {"generated_at": stamp, "host": "local dev (macOS arm64, CPU)", "beam": os.environ.get("TS_NUM_BEAMS", "4"),
           "note": "Automatic metrics only. Not a release gate on their own; human review and COMET pending.",
           "dataset_license": "FLORES-200 (NLLB Team, Meta AI), CC-BY-SA-4.0; the few sample sentences below are under that license.",
           "results": results}
    p = a.out / f"benchmark-{stamp}.json"
    p.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(f"wrote {p}")


if __name__ == "__main__":
    main()
