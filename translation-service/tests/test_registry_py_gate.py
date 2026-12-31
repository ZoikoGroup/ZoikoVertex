"""Section 41: unlisted .py files must never bypass remote-code verification."""
from __future__ import annotations

import hashlib
import pytest
from app.registry import IntegrityError, LockEntry, ModelSpec, verify_model_files


def test_unlisted_py_file_rejected_when_trust_remote_code_enabled(tmp_path):
    rev = "abc123"
    root = tmp_path / "test/indic-fake" / rev
    root.mkdir(parents=True)
    w = root / "model.safetensors"
    w.write_bytes(b"ok")
    sha = hashlib.sha256(b"ok").hexdigest()
    (root / "evil.py").write_text("print('pwn')", encoding="utf-8")
    spec = ModelSpec(
        model_id="test/indic-fake",
        family="indictrans2",
        hf_repo="test/indic-fake",
        license="MIT",
        pairs=(("en", "hi"),),
        trust_remote_code=True,
        approx_disk_mb=1,
        allow_patterns=("*.safetensors",),
    )
    lock = LockEntry(
        revision=rev,
        files={"model.safetensors": sha},
        reviewed_remote_code={},
    )
    with pytest.raises(IntegrityError, match="has not been reviewed"):
        verify_model_files(tmp_path, spec, lock)
