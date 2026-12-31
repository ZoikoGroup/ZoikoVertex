#!/usr/bin/env python3
"""Convert a locked legacy pytorch_model.bin to model.safetensors after a static
safety scan, so the service never unpickles model files at runtime.

Why: some approved repos (e.g. Helsinki-NLP OPUS-MT) only publish legacy
(pre-zip) torch pickles. torch refuses those under weights_only=True, and
loading them with weights_only=False can execute arbitrary code.

Procedure:
  1. Verify pytorch_model.bin matches its sha256 in models.lock.json.
  2. Walk EVERY pickle opcode in the file without executing it. Every
     GLOBAL/STACK_GLOBAL must be on a small allowlist of tensor-rebuild
     callables; anything else (os.system, builtins.eval, ...) aborts. For a torch
     zip checkpoint the scan covers its data.pkl, and loading also uses
     torch.load(weights_only=True), torch's restricted unpickler.
  3. Only then load the state dict, build the model from config.json, check
     there are no unexpected/missing keys (other than tied weights), and save
     model.safetensors with save_pretrained(safe_serialization=True).
  4. Record the new file's hash plus provenance in the lock, and delete the .bin.

Usage: python scripts/convert_to_safetensors.py opus-mt-en-ar [...]
"""
from __future__ import annotations

import io
import json
import pickletools
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.registry import CATALOGUE, sha256_file  # noqa: E402

LOCK = ROOT / "models.lock.json"

ALLOWED_GLOBALS = {
    ("collections", "OrderedDict"),
    ("torch._utils", "_rebuild_tensor_v2"),
    ("torch._utils", "_rebuild_parameter"),
    ("torch", "FloatStorage"), ("torch", "HalfStorage"), ("torch", "BFloat16Storage"),
    ("torch", "DoubleStorage"), ("torch", "LongStorage"), ("torch", "IntStorage"),
    ("torch", "ShortStorage"), ("torch", "CharStorage"), ("torch", "ByteStorage"), ("torch", "BoolStorage"),
}
STRING_OPS = {"SHORT_BINUNICODE", "BINUNICODE", "BINUNICODE8", "UNICODE", "SHORT_BINSTRING", "BINSTRING", "STRING"}


def scan_pickles(data: bytes, max_pickles: int = 5) -> list[tuple[str, str]]:
    """Return every global referenced by the leading pickles. Never executes them."""
    found: list[tuple[str, str]] = []
    buf = io.BytesIO(data)
    for _ in range(max_pickles):
        if buf.tell() >= len(data):
            break
        strings: list[str] = []
        for op, arg, _pos in pickletools.genops(buf):
            if op.name in STRING_OPS:
                strings.append(arg if isinstance(arg, str) else arg.decode("latin-1"))
            elif op.name == "GLOBAL":
                mod, name = arg.split(" ", 1)
                found.append((mod, name))
            elif op.name == "STACK_GLOBAL":
                if len(strings) < 2:
                    raise ValueError("STACK_GLOBAL without preceding strings")
                found.append((strings[-2], strings[-1]))
            elif op.name in ("INST", "OBJ", "EXT1", "EXT2", "EXT4"):
                raise ValueError(f"disallowed opcode {op.name}")
            if op.name == "STOP":
                break
    return found


def convert(model_id: str) -> None:
    import torch  # noqa: PLC0415
    from transformers import AutoConfig, MarianMTModel  # noqa: PLC0415

    spec = CATALOGUE[model_id]
    if spec.family == "m2m100":
        return convert_m2m100(model_id)
    if spec.family != "marian":
        sys.exit(f"{model_id}: converter supports marian and m2m100 only")
    lock = json.loads(LOCK.read_text("utf-8"))
    e = lock["models"][model_id]
    d = ROOT / "models" / model_id / e["revision"]
    binf = d / "pytorch_model.bin"
    if not binf.exists():
        sys.exit(f"{model_id}: no pytorch_model.bin (already converted?)")
    if sha256_file(binf) != e["files"].get("pytorch_model.bin"):
        sys.exit(f"{model_id}: pytorch_model.bin does not match the lock; refusing")

    raw = binf.read_bytes()
    zipped = raw[:2] == b"PK"
    if zipped:
        # torch zip checkpoint: the object graph is in <root>/data.pkl, tensors are raw storages.
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            pkls = [n for n in z.namelist() if n.endswith("/data.pkl") or n == "data.pkl"]
            if len(pkls) != 1:
                sys.exit(f"{model_id}: expected one data.pkl in the zip checkpoint, found {pkls}")
            globals_ = scan_pickles(z.read(pkls[0]), max_pickles=1)
    else:
        globals_ = scan_pickles(raw)
    bad = sorted(set(globals_) - ALLOWED_GLOBALS)
    if bad:
        sys.exit(f"{model_id}: pickle references non-allowlisted globals {bad}; refusing to load")
    print(f"{model_id}: static scan OK ({len(globals_)} global refs, all allowlisted: "
          f"{sorted(set(f'{m}.{n}' for m, n in globals_))})")

    # Safe by the scan above: only allowlisted tensor-rebuild callables can run. Zip checkpoints
    # are additionally loaded with torch's restricted unpickler (weights_only=True).
    sd = torch.load(io.BytesIO(raw), map_location="cpu", weights_only=zipped)
    cfg = AutoConfig.from_pretrained(str(d), local_files_only=True)
    model = MarianMTModel(cfg)
    res = model.load_state_dict(sd, strict=False)
    tied = {"lm_head.weight", "model.encoder.embed_tokens.weight", "model.decoder.embed_tokens.weight",
            "model.encoder.embed_positions.weight", "model.decoder.embed_positions.weight"}
    missing = set(res.missing_keys) - tied
    unexpected = set(res.unexpected_keys)
    if missing or unexpected:
        sys.exit(f"{model_id}: state dict mismatch missing={sorted(missing)} unexpected={sorted(unexpected)}")
    model.eval()
    tmp = d / ".convert_tmp"
    model.save_pretrained(str(tmp), safe_serialization=True)
    (tmp / "model.safetensors").replace(d / "model.safetensors")
    for p in tmp.iterdir():
        p.unlink()
    tmp.rmdir()

    bin_hash = e["files"].pop("pytorch_model.bin")
    binf.unlink()
    e["files"]["model.safetensors"] = sha256_file(d / "model.safetensors")
    method = "zip-static-pickle-scan+weights_only+save_pretrained" if zipped else "static-pickle-scan+save_pretrained"
    e["converted"] = {"from": "pytorch_model.bin", "from_sha256": bin_hash, "method": method,
                      "torch": torch.__version__}
    LOCK.write_text(json.dumps(lock, indent=2, sort_keys=True) + "\n", "utf-8")
    print(f"{model_id}: wrote model.safetensors ({(d / 'model.safetensors').stat().st_size / 1e6:.0f} MB); removed .bin")


def convert_m2m100(model_id: str) -> None:
    """M2M100 (report 31): same static scan, but lighter on memory and disk for an 8 GB host:
    the raw bytes are released before loading, no model is instantiated (the key set is checked
    against a weightless meta-device model), tied copies are dropped (transformers re-ties them)
    and the weights are stored as fp16 (0.97 GB instead of 1.94 GB; the adapter computes in fp32)."""
    import gc  # noqa: PLC0415

    import torch  # noqa: PLC0415
    from safetensors.torch import save_file  # noqa: PLC0415
    from transformers import AutoConfig, M2M100ForConditionalGeneration  # noqa: PLC0415

    lock = json.loads(LOCK.read_text("utf-8"))
    e = lock["models"][model_id]
    d = ROOT / "models" / model_id / e["revision"]
    binf = d / "pytorch_model.bin"
    if not binf.exists():
        sys.exit(f"{model_id}: no pytorch_model.bin (already converted?)")
    if sha256_file(binf) != e["files"].get("pytorch_model.bin"):
        sys.exit(f"{model_id}: pytorch_model.bin does not match the lock; refusing")
    raw = binf.read_bytes()
    zipped = raw[:2] == b"PK"
    if zipped:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            pkls = [n for n in z.namelist() if n.endswith("/data.pkl") or n == "data.pkl"]
            if len(pkls) != 1:
                sys.exit(f"{model_id}: expected one data.pkl in the zip checkpoint, found {pkls}")
            globals_ = scan_pickles(z.read(pkls[0]), max_pickles=1)
    else:
        globals_ = scan_pickles(raw)
    del raw
    gc.collect()
    bad = sorted(set(globals_) - ALLOWED_GLOBALS)
    if bad:
        sys.exit(f"{model_id}: pickle references non-allowlisted globals {bad}; refusing to load")
    print(f"{model_id}: static scan OK ({len(globals_)} global refs, all allowlisted)")
    # Safe by the scan above (only allowlisted tensor-rebuild callables); zip checkpoints also use
    # torch's restricted unpickler.
    sd = torch.load(str(binf), map_location="cpu", weights_only=zipped)
    cfg = AutoConfig.from_pretrained(str(d), local_files_only=True)
    with torch.device("meta"):
        ref = M2M100ForConditionalGeneration(cfg)
    expected = set(ref.state_dict())
    tied = {"lm_head.weight", "model.encoder.embed_tokens.weight", "model.decoder.embed_tokens.weight"}
    sd = {k: v for k, v in sd.items() if k not in tied}
    # sinusoidal position tables are rebuilt at load time and not persisted by transformers
    sd = {k: v for k, v in sd.items() if "embed_positions" not in k}
    missing = expected - set(sd) - tied - {k for k in expected if "embed_positions" in k}
    unexpected = set(sd) - expected
    if missing or unexpected:
        sys.exit(f"{model_id}: state dict mismatch missing={sorted(missing)[:8]} unexpected={sorted(unexpected)[:8]}")
    sd = {k: v.to(torch.float16).contiguous() if v.is_floating_point() else v.contiguous() for k, v in sd.items()}
    out = d / "model.safetensors"
    save_file(sd, str(out), metadata={"format": "pt"})
    del sd
    gc.collect()
    bin_hash = e["files"].pop("pytorch_model.bin")
    binf.unlink()
    e["files"]["model.safetensors"] = sha256_file(out)
    e["converted"] = {"from": "pytorch_model.bin", "from_sha256": bin_hash, "torch": torch.__version__,
                      "method": ("zip-static-pickle-scan+weights_only" if zipped else "static-pickle-scan")
                                + "+fp16+safetensors.save_file (tied copies dropped)"}
    LOCK.write_text(json.dumps(lock, indent=2, sort_keys=True) + "\n", "utf-8")
    print(f"{model_id}: wrote model.safetensors ({out.stat().st_size / 1e6:.0f} MB, fp16); removed .bin")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for mid in sys.argv[1:]:
        convert(mid)
