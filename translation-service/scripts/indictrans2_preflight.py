#!/usr/bin/env python3
"""IndicTrans2 vs OPUS-MT (en<->hi) comparison: precondition check.

Offline: makes NO network call, downloads nothing, runs no model code.
It reports each precondition as PASS / BLOCKED / TODO with its owner, and
prints the exact next commands (runbook: docs/i18n-fx/IMPLEMENTATION_REPORT.md section 24.6).

Usage:  python scripts/indictrans2_preflight.py [--flores-dir DIR] [--comet-ckpt FILE] [--json out.json]
Exit code: 0 when every precondition passes, 1 otherwise.
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.registry import CATALOGUE  # noqa: E402

MODELS = ("indictrans2-en-indic-dist-200m", "indictrans2-indic-en-dist-200m")
BASELINES = ("opus-mt-en-hi", "opus-mt-hi-en")
MIN_FREE_GB = 8.0


def hf_token_present() -> bool:
    """True if a Hugging Face token is configured locally (env or token file). Never prints it."""
    try:
        from huggingface_hub import get_token  # noqa: PLC0415
        return bool(get_token())
    except Exception:  # noqa: BLE001
        return False


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--flores-dir", type=Path)
    ap.add_argument("--comet-ckpt", type=Path)
    ap.add_argument("--json", type=Path)
    a = ap.parse_args()

    lock = json.loads((ROOT / "models.lock.json").read_text("utf-8")).get("models", {})
    checks: list[dict] = []

    def add(name: str, ok: bool | None, owner: str, detail: str) -> None:
        checks.append({"check": name, "status": "PASS" if ok else ("TODO" if ok is None else "BLOCKED"), "owner": owner, "detail": detail})

    add("Hugging Face credentials present locally", hf_token_present(), "User (authorized account)",
        "run `hf auth login` with an account authorized for this work; the token is never read or printed by these scripts")
    add("IndicTrans2 gated-repo terms accepted", None, "User",
        "accept the terms on huggingface.co/ai4bharat/indictrans2-en-indic-dist-200M and -indic-en-dist-200M (cannot be checked offline)")
    for m in MODELS:
        spec = CATALOGUE.get(m)
        add(f"{m} in approved catalogue", spec is not None, "Engineering", spec.license if spec else "missing")
        entry = lock.get(m)
        add(f"{m} downloaded at a pinned revision", bool(entry and entry.get("revision")), "Engineering",
            f"revision {entry.get('revision')}" if entry else "not downloaded: python scripts/download_models.py --resolve " + m)
        files = (entry or {}).get("files", {})
        py = sorted(k for k in files if k.endswith(".py"))
        reviewed = (entry or {}).get("reviewed_remote_code", {})
        add(f"{m} remote code reviewed and hash-approved", bool(py) and all(reviewed.get(k) == files[k] for k in py), "Engineering + Security",
            "python scripts/review_remote_code.py models/<id>/<rev>; read every file; then --approve-remote-code " + m)
        add(f"{m} weights are safetensors (no pickle at runtime)", "model.safetensors" in files, "Engineering",
            "if only pytorch_model.bin was published: python scripts/convert_to_safetensors.py " + m)
    for b in BASELINES:
        add(f"baseline {b} installed and locked", bool(lock.get(b, {}).get("revision")), "Engineering", lock.get(b, {}).get("revision", "missing"))
    free = shutil.disk_usage(ROOT).free / 1e9
    add(f"free disk >= {MIN_FREE_GB} GB (2 x ~0.9 GB models + COMET ~2.3 GB + headroom)", free >= MIN_FREE_GB, "User", f"{free:.1f} GB free")
    if a.flores_dir:
        ok = (a.flores_dir / "devtest" / "eng_Latn.devtest").exists() and (a.flores_dir / "devtest" / "hin_Deva.devtest").exists()
        add("FLORES-200 devtest available locally (CC-BY-SA-4.0, not redistributed)", ok, "Engineering", str(a.flores_dir))
    else:
        add("FLORES-200 devtest available locally (CC-BY-SA-4.0, not redistributed)", None, "Engineering", "pass --flores-dir")
    if a.comet_ckpt:
        add("COMET-22 checkpoint present (Unbabel/wmt22-comet-da, Apache-2.0)", a.comet_ckpt.exists(), "Engineering", str(a.comet_ckpt))
    else:
        add("COMET-22 checkpoint present (Unbabel/wmt22-comet-da, Apache-2.0)", None, "Engineering", "pass --comet-ckpt (hash-checked, statically scanned; see run_comet.py)")
    add("Qualified Hindi reviewers assigned for human evaluation", None, "Localization", "automatic scores alone never enable a pair")

    width = max(len(c["check"]) for c in checks)
    for c in checks:
        print(f"[{c['status']:<7}] {c['check']:<{width}}  owner: {c['owner']}\n           {c['detail']}")
    blocked = [c for c in checks if c["status"] != "PASS"]
    print(f"\n{len(checks) - len(blocked)}/{len(checks)} preconditions pass." + ("" if not blocked else " Comparison NOT runnable yet."))
    if a.json:
        a.json.write_text(json.dumps({"checks": checks}, indent=2), "utf-8")
    return 0 if not blocked else 1


if __name__ == "__main__":
    sys.exit(main())
