"""tm_fill: exact-match reuse inside one catalogue, and the --only-keys scope (report §35)."""
import importlib.util
import json
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))


def _load():
    spec = importlib.util.spec_from_file_location("tm_fill", SCRIPTS / "tm_fill.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _setup(tmp_path, monkeypatch):
    tm = _load()
    m = tmp_path / "messages"
    m.mkdir()
    en = {"a": {"one": "Open the campaign list", "two": "Open the campaign list", "three": "Open the campaign list"}}
    loc = {"_meta": {"status": "MACHINE_DRAFT_UNREVIEWED"}, "a": {"one": "Abrir la lista de campañas"}}
    (m / "en-US.json").write_text(json.dumps(en), "utf-8")
    (m / "xx-XX.json").write_text(json.dumps(loc), "utf-8")
    monkeypatch.setattr(tm, "MESSAGES", m)
    monkeypatch.setattr(tm, "audit", lambda locale, check: None)
    monkeypatch.setattr(tm.qp, "preview_block", lambda locale, key, source: None)
    return tm, m


def test_fills_every_missing_key_without_scope(tmp_path, monkeypatch):
    tm, m = _setup(tmp_path, monkeypatch)
    assert {f["key"] for f in tm.fill("xx-XX", True)} == {"a.two", "a.three"}


def test_only_keys_limits_the_fill_and_records_provenance(tmp_path, monkeypatch):
    tm, m = _setup(tmp_path, monkeypatch)
    done = tm.fill("xx-XX", False, only={"a.three"})
    assert [f["key"] for f in done] == ["a.three"]
    cat = json.loads((m / "xx-XX.json").read_text("utf-8"))
    assert cat["a"] == {"one": "Abrir la lista de campañas", "three": "Abrir la lista de campañas"}
    assert "two" not in cat["a"]
    assert cat["_meta"]["partial_drafts"][-1]["keys"] == ["a.three"]
    assert cat["_meta"]["partial_drafts"][-1]["method"].startswith("translation memory")
