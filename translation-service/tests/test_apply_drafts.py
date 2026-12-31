import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("apply_drafts", ROOT / "scripts" / "apply_drafts.py")
ad = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ad)


def _setup(tmp_path, monkeypatch, catalog, dry, qe, qe_old=None):
    (tmp_path / "frontend" / "messages").mkdir(parents=True)
    (tmp_path / "frontend" / "messages" / "xx-XX.json").write_text(json.dumps(catalog), "utf-8")
    (tmp_path / "dry.json").write_text(json.dumps(dry), "utf-8")
    (tmp_path / "qe.json").write_text(json.dumps({"items": qe}), "utf-8")
    (tmp_path / "qe_old.json").write_text(json.dumps({"items": qe_old or {}}), "utf-8")
    monkeypatch.setattr(ad, "REPO", tmp_path)


def _run(monkeypatch, tmp_path, *extra):
    monkeypatch.setattr("sys.argv", ["x", "--locale", "xx-XX", "--dry", str(tmp_path / "dry.json"), "--qe", str(tmp_path / "qe.json"),
                                     "--qe-old", str(tmp_path / "qe_old.json"), "--model", "m", "--min-chrf", "40", *extra])
    ad.main()
    return json.loads((tmp_path / "frontend" / "messages" / "xx-XX.json").read_text("utf-8"))


def test_qe_gate_and_rejected_outputs(tmp_path, monkeypatch):
    cat = {"_meta": {"withheld_keys": [{"key": "a.rej", "reason": "withheld at local review: bad", "output": "BAD"},
                                       {"key": "a.fix", "reason": "withheld at local review: bad", "output": "OLD"}]},
           "a": {"have": "X"}}
    dry = {"a.good": {"source": "Good", "output": "G", "reason": None},
           "a.low": {"source": "Low", "output": "L", "reason": None},
           "a.rej": {"source": "Rej", "output": "BAD", "reason": None},
           "a.fix": {"source": "Fix", "output": "NEW", "reason": None},
           "a.chk": {"source": "Chk", "output": "C", "reason": "negation lost"},
           "a.have": {"source": "Have", "output": "Y", "reason": None}}
    qe = {k: {"chrf": 80, "back_translation": "x"} for k in dry} | {"a.low": {"chrf": 10, "back_translation": "nonsense"}}
    _setup(tmp_path, monkeypatch, cat, dry, qe)
    out = _run(monkeypatch, tmp_path)
    assert out["a"] == {"have": "X", "good": "G", "fix": "NEW"}  # existing entry untouched without --replace-existing
    last = out["_meta"]["partial_drafts"][-1]
    assert {w["key"] for w in last["withheld_keys"]} == {"a.low", "a.rej", "a.chk"}
    assert last["needs_local_review"] == ["a.fix"]
    assert [w["key"] for w in out["_meta"]["withheld_keys"]] == ["a.rej"]


def test_replace_existing_respects_qe_margin_and_kept_keys(tmp_path, monkeypatch):
    cat = {"_meta": {}, "a": {"better": "old1", "worse": "old2", "kept": "old3"}}
    dry = {k: {"source": k, "output": "new", "reason": None} for k in ("a.better", "a.worse", "a.kept")}
    qe = {"a.better": {"chrf": 70, "back_translation": ""}, "a.worse": {"chrf": 40, "back_translation": ""},
          "a.kept": {"chrf": 90, "back_translation": ""}}
    old = {"a.better": {"chrf": 50}, "a.worse": {"chrf": 60}, "a.kept": {"chrf": 10}}
    _setup(tmp_path, monkeypatch, cat, dry, qe, old)
    out = _run(monkeypatch, tmp_path, "--replace-existing", "--margin", "5", "--keep-keys", "a.kept")
    assert out["a"] == {"better": "new", "worse": "old2", "kept": "old3"}


def test_require_gain_replaces_only_on_a_clear_qe_gain(tmp_path, monkeypatch):
    # Model switch: an existing draft is replaced only when the new one scores at least --margin higher.
    cat = {"_meta": {}, "a": {"gain": "o1", "tie": "o2", "noold": "o3", "worse": "o4"}}
    dry = {k: {"source": k, "output": "new", "reason": None} for k in ("a.gain", "a.tie", "a.noold", "a.worse")}
    qe = {"a.gain": {"chrf": 70, "back_translation": ""}, "a.tie": {"chrf": 62, "back_translation": ""},
          "a.noold": {"chrf": 90, "back_translation": ""}, "a.worse": {"chrf": 45, "back_translation": ""}}
    old = {"a.gain": {"chrf": 50}, "a.tie": {"chrf": 60}, "a.worse": {"chrf": 60}}
    _setup(tmp_path, monkeypatch, cat, dry, qe, old)
    out = _run(monkeypatch, tmp_path, "--replace-existing", "--require-gain", "--margin", "5")
    assert out["a"] == {"gain": "new", "tie": "o2", "noold": "o3", "worse": "o4"}


def test_policy_v2_risk_block_and_human_review_protection(tmp_path, monkeypatch):
    # xx-XX has no grade -> high-risk strings stay in English; a human-reviewed entry is never replaced
    cat = {"_meta": {}, "a": {"rev": "REVIEWED"}}
    dry = {"a.del": {"source": "Delete this workspace permanently", "output": "D", "reason": None},
           "a.ok": {"source": "Open the editor", "output": "O", "reason": None},
           "a.rev": {"source": "Reviewed", "output": "NEW", "reason": None}}
    qe = {k: {"chrf": 90, "back_translation": "x"} for k in dry}
    _setup(tmp_path, monkeypatch, cat, dry, qe, qe_old={"a.rev": {"chrf": 10}})
    tm = tmp_path / "translation-service" / "tm"
    tm.mkdir(parents=True)
    (tm / "xx-XX.json").write_text(json.dumps({"entries": {"a.rev": {"state": "human_reviewed", "target": "REVIEWED"}}}), "utf-8")
    out = _run(monkeypatch, tmp_path, "--replace-existing")
    assert out["a"] == {"rev": "REVIEWED", "ok": "O"}
    w = out["_meta"]["partial_drafts"][-1]["withheld_keys"]
    assert [x["key"] for x in w] == ["a.del"] and w[0]["reason"].startswith("withheld by risk policy")


def test_withhold_propagates_rejected_output_to_identical_siblings(tmp_path):
    """Report §33: a rejected output is withheld on every key with the same English, not only the one reviewed."""
    import importlib.util as iu
    spec = iu.spec_from_file_location("withhold_keys", ROOT / "scripts" / "withhold_keys.py")
    wk = iu.module_from_spec(spec)
    spec.loader.exec_module(wk)
    (tmp_path / "en-US.json").write_text(json.dumps({"shell": {"nav": "Evidence Vault", "crumb": "Evidence Vault", "other": "Vault"}}))
    cat = {"_meta": {"withheld_keys": [{"key": "shell.nav", "reason": "withheld at local review 2026-12-25: wrong sense", "output": "BAD"}]},
           "shell": {"crumb": "BAD", "other": "BAD"}}
    (tmp_path / "xx-XX.json").write_text(json.dumps(cat))
    assert wk.propagate("xx-XX", check=True, messages=tmp_path) == ["shell.crumb"]   # different English: kept
    assert wk.propagate("xx-XX", messages=tmp_path) == ["shell.crumb"]
    out = json.loads((tmp_path / "xx-XX.json").read_text())
    assert out["shell"] == {"other": "BAD"}
    w = out["_meta"]["withheld_keys"][-1]
    assert w["key"] == "shell.crumb" and w["output"] == "BAD"
    assert w["reason"].startswith("withheld at local review") and "shell.nav" in w["reason"]
    assert wk.propagate("xx-XX", check=True, messages=tmp_path) == []
