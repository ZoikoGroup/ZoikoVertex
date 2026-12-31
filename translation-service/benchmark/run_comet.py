#!/usr/bin/env python3
"""COMET-22 (Unbabel/wmt22-comet-da, Apache-2.0) scores for benchmark outputs.

Input: the CSV files written by `scripts/review_sheets.py make-mt` (columns
source, machine_translation, reference_translation, model_id,
model_revision, pair). Each file is one system on identical FLORES-200
devtest sentences.

Safety: run this only after the checkpoint has been
  * downloaded at the pinned revision,
  * hash-checked against the Hub LFS sha256, and
  * statically scanned (its pickle may reference only allowlisted
    tensor-rebuild globals).
The checkpoint is loaded with torch's weights-only unpickler (the default
since torch 2.6), and is refused if that unpickler is unavailable. COMET has
no remote code. CometKiwi is NOT used: it is non-commercial (CC-BY-NC-SA).

The COMET package pins transformers<5 and numpy<2, so it runs in its own
virtualenv, not the translation service's.

Usage:
  python run_comet.py --checkpoint model/checkpoints/model.ckpt --out results.json \
      --compare en-ar:opus-mt-en-ar:opus-mt-tc-big-en-ar  hyps/*.csv
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import random
import statistics
from pathlib import Path

import torch


def load_rows(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def paired_bootstrap(a: list[float], b: list[float], samples: int = 1000, seed: int = 12345) -> dict:
    """Koehn (2004) paired bootstrap on segment-level COMET (system score = mean)."""
    rng = random.Random(seed)
    n = len(a)
    deltas, wins = [], 0
    for _ in range(samples):
        idx = [rng.randrange(n) for _ in range(n)]
        d = statistics.fmean(b[i] for i in idx) - statistics.fmean(a[i] for i in idx)
        deltas.append(d)
        wins += d > 0
    deltas.sort()
    return {"delta": round(statistics.fmean(b) - statistics.fmean(a), 4),
            "ci95": [round(deltas[int(0.025 * samples)], 4), round(deltas[int(0.975 * samples) - 1], 4)],
            "p_second_not_better": round(1 - wins / samples, 4), "samples": samples, "seed": seed}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--checkpoint", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--batch-size", type=int, default=8)
    ap.add_argument("--compare", action="append", default=[], help="PAIR:MODEL_A:MODEL_B")
    ap.add_argument("sheets", nargs="+")
    a = ap.parse_args()

    major, minor = (int(x) for x in torch.__version__.split(".")[:2])
    if (major, minor) < (2, 6):
        raise SystemExit("torch >= 2.6 required (weights-only unpickling by default)")
    torch.set_num_threads(max(1, torch.get_num_threads()))

    from comet import load_from_checkpoint  # imported late: heavy
    model = load_from_checkpoint(a.checkpoint)
    model.eval()

    results, segs = [], {}
    for sheet in a.sheets:
        rows = load_rows(Path(sheet))
        data = [{"src": r["source"], "mt": r["machine_translation"], "ref": r["reference_translation"]} for r in rows]
        # num_workers=1: comet 2.2.7 sets a DataLoader multiprocessing context, which torch rejects when num_workers=0 (CPU default).
        out = model.predict(data, batch_size=a.batch_size, gpus=0, num_workers=1, progress_bar=False)
        scores = [float(s) for s in out.scores]
        key = (rows[0]["pair"], rows[0]["model_id"])
        segs[key] = scores
        results.append({
            "pair": rows[0]["pair"], "model_id": rows[0]["model_id"], "model_revision": rows[0]["model_revision"],
            "n": len(scores), "comet22": round(statistics.fmean(scores), 4),
            "comet22_segment_sd": round(statistics.pstdev(scores), 4),
        })
        print(f"{key}: COMET-22 {results[-1]['comet22']:.4f} (n={len(scores)})", flush=True)

    comparisons = []
    for spec in a.compare:
        pair, m1, m2 = spec.split(":")
        if (pair, m1) in segs and (pair, m2) in segs:
            comparisons.append({"pair": pair, "a": m1, "b": m2, **paired_bootstrap(segs[(pair, m1)], segs[(pair, m2)])})

    Path(a.out).write_text(json.dumps({
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "metric": "COMET-22 (Unbabel/wmt22-comet-da), reference-based, system score = mean of segment scores",
        "checkpoint_sha256": "e213091cde220f97b89f8bdfa750c458cfea741ad62affb455b59900210ff2af",
        "checkpoint_revision": "2760a223ac957f30acfb18c8aa649b01cf1d75f2",
        "dataset": "FLORES-200 devtest, first N sentences (CC-BY-SA-4.0)",
        "note": "Automatic metric only. COMET scores are comparable between systems on the same pair and data, not across language pairs. Not a substitute for human review.",
        "results": results, "comparisons": comparisons,
    }, indent=2), "utf-8")


if __name__ == "__main__":
    main()
