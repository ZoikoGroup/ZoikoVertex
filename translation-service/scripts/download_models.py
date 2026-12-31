#!/usr/bin/env python3
"""Download approved translation models into models/<model_id>/<revision>/ and
record every file's sha256 in models.lock.json.

Safety rules enforced here:
  * Only models in app.registry.CATALOGUE can be fetched (approved list).
  * Each download is pinned to one commit. With no lock entry, --resolve must be
    passed to record the repo's current commit; afterwards the lock is authoritative.
  * Refuses to start if free disk after the download would fall below --min-free-gb.
  * Remote code (*.py) is downloaded but NOT approved. After a person has read
    the files, run with --approve-remote-code <model_id> to record their hashes
    as reviewed. The service will not load a model whose code is unreviewed or changed.

Usage:
  python scripts/download_models.py --resolve opus-mt-en-ar opus-mt-ar-en
  python scripts/download_models.py --approve-remote-code indictrans2-en-indic-dist-200m
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.registry import CATALOGUE, sha256_file  # noqa: E402

LOCK = ROOT / "models.lock.json"
MODELS = ROOT / "models"


def read_lock() -> dict:
    if LOCK.exists():
        return json.loads(LOCK.read_text("utf-8"))
    return {"_comment": "Pinned model revisions and file hashes. Edit only via scripts/download_models.py.", "models": {}}


def write_lock(lock: dict) -> None:
    LOCK.write_text(json.dumps(lock, indent=2, sort_keys=True) + "\n", "utf-8")


def free_gb(path: Path) -> float:
    path.mkdir(parents=True, exist_ok=True)
    return shutil.disk_usage(path).free / 1e9


def download(model_id: str, resolve: bool, min_free_gb: float) -> None:
    from huggingface_hub import HfApi, snapshot_download  # noqa: PLC0415

    spec = CATALOGUE.get(model_id)
    if not spec:
        sys.exit(f"{model_id}: not in the approved catalogue")
    if spec.family == "madlad":
        sys.exit(f"{model_id}: not installable on this host ({spec.notes})")
    need = spec.approx_disk_mb / 1000
    have = free_gb(MODELS)
    if have - need < min_free_gb:
        sys.exit(f"{model_id}: needs ~{need:.1f} GB; {have:.1f} GB free would leave less than {min_free_gb} GB. Aborting.")

    lock = read_lock()
    entry = lock["models"].get(model_id)
    if entry:
        revision = entry["revision"]
    elif resolve:
        info = HfApi().model_info(spec.hf_repo)
        revision = info.sha
        print(f"{model_id}: resolved {spec.hf_repo} -> {revision}")
    else:
        sys.exit(f"{model_id}: no pinned revision; pass --resolve to record the current commit")

    # Prefer safetensors when the repo has it; otherwise pytorch_model.bin.
    siblings = {s.rfilename for s in HfApi().model_info(spec.hf_repo, revision=revision, files_metadata=False).siblings}
    patterns = [p for p in spec.allow_patterns if p in siblings]
    if "model.safetensors" in patterns and "pytorch_model.bin" in patterns:
        patterns.remove("pytorch_model.bin")
    missing = [p for p in ("config.json",) if p not in patterns]
    if missing:
        sys.exit(f"{model_id}: repo at {revision} lacks {missing}")

    dest = MODELS / model_id / revision
    snapshot_download(spec.hf_repo, revision=revision, local_dir=str(dest), allow_patterns=patterns)
    # Drop download metadata; hash exactly what will be loaded.
    shutil.rmtree(dest / ".cache", ignore_errors=True)
    files = {str(p.relative_to(dest)): sha256_file(p) for p in sorted(dest.rglob("*")) if p.is_file()}
    prev_reviewed = (entry or {}).get("reviewed_remote_code", {})
    # Keep a review only if the file is byte-identical to what was reviewed.
    reviewed = {k: v for k, v in prev_reviewed.items() if files.get(k) == v}
    lock["models"][model_id] = {
        "hf_repo": spec.hf_repo, "revision": revision, "license": spec.license,
        "files": files, "reviewed_remote_code": reviewed,
    }
    write_lock(lock)
    size = sum((dest / f).stat().st_size for f in files) / 1e6
    print(f"{model_id}: {len(files)} files, {size:.0f} MB at {dest}")
    code = [f for f in files if f.endswith(".py")]
    if code and set(code) - set(reviewed):
        print(f"{model_id}: remote code NOT yet approved; review these before --approve-remote-code:")
        for f in code:
            print(f"   {dest / f}  sha256={files[f]}")


def approve(model_id: str) -> None:
    lock = read_lock()
    e = lock["models"].get(model_id)
    if not e:
        sys.exit(f"{model_id}: not downloaded")
    code = {k: v for k, v in e["files"].items() if k.endswith(".py")}
    if not code:
        sys.exit(f"{model_id}: has no remote code")
    dest = MODELS / model_id / e["revision"]
    for f, h in code.items():
        if sha256_file(dest / f) != h:
            sys.exit(f"{model_id}: {f} changed on disk since download; refusing")
    e["reviewed_remote_code"] = code
    write_lock(lock)
    print(f"{model_id}: approved {len(code)} code file(s) at their current hashes")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("models", nargs="*")
    ap.add_argument("--resolve", action="store_true", help="record the current commit for models without a lock entry")
    ap.add_argument("--min-free-gb", type=float, default=3.0)
    ap.add_argument("--approve-remote-code", metavar="MODEL_ID")
    a = ap.parse_args()
    if a.approve_remote_code:
        approve(a.approve_remote_code)
        return
    if not a.models:
        ap.error("name at least one model id: " + ", ".join(CATALOGUE))
    for m in a.models:
        download(m, a.resolve, a.min_free_gb)


if __name__ == "__main__":
    main()
