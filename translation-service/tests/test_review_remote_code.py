"""The remote-code review aid flags risky calls statically and never executes the files."""
import importlib.util
import json
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("rrc", Path(__file__).resolve().parent.parent / "scripts" / "review_remote_code.py")
rrc = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rrc)


def test_flags_risky_calls_without_executing(tmp_path: Path):
    marker = tmp_path / "executed"
    (tmp_path / "modeling_x.py").write_text(
        "import os, subprocess, pickle\n"
        "import torch\n"
        f"open({str(marker)!r}, 'w').write('ran')\n"
        "os.system('echo hi')\n"
        "subprocess.run(['ls'])\n"
        "x = eval('1+1')\n"
        "w = torch.load('w.bin')\n"
        "tok = os.environ.get('HF_TOKEN')\n"
        "import numpy as np\n"
        "a = np.load('a.npy', allow_pickle=True)\n",
        "utf-8",
    )
    (tmp_path / "configuration_x.py").write_text("from transformers import PretrainedConfig\nclass C(PretrainedConfig):\n    pass\n", "utf-8")
    reports = {r["file"]: r for r in (rrc.review_file(p) for p in sorted(tmp_path.glob("*.py")))}
    kinds = {(f["kind"], f["detail"]) for f in reports["modeling_x.py"]["findings"]}
    assert ("process", "os.system") in kinds
    assert ("process", "subprocess.run") in kinds
    assert ("dynamic_code", "eval") in kinds
    assert ("deserialisation", "torch.load") in kinds
    assert ("environment", "os.environ") in kinds or ("environment", "os.environ.get") in kinds
    assert ("deserialisation", "np.load(allow_pickle=True)") in kinds
    assert ("filesystem_write", "open(mode='w')") in kinds
    assert ("import", "subprocess") in kinds and ("import", "pickle") in kinds
    assert reports["configuration_x.py"]["findings"] == []
    assert len(reports["modeling_x.py"]["sha256"]) == 64
    assert not marker.exists(), "the reviewer must never execute the code it reviews"


def test_cli_exit_codes(tmp_path: Path, monkeypatch, capsys):
    (tmp_path / "clean.py").write_text("def f(x):\n    return x + 1\n", "utf-8")
    monkeypatch.setattr("sys.argv", ["rrc", str(tmp_path), "--json", str(tmp_path / "r.json")])
    assert rrc.main() == 0
    assert json.loads((tmp_path / "r.json").read_text())["status"] == 0
    (tmp_path / "bad.py").write_text("def broken(:\n", "utf-8")
    monkeypatch.setattr("sys.argv", ["rrc", str(tmp_path)])
    assert rrc.main() == 2
