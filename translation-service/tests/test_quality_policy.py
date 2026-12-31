import csv
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))


def _load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


qp = _load("quality_policy")
tmm = _load("translation_memory")


def test_high_risk_categories():
    assert qp.high_risk("adminBilling.title", "Plans") == ["financial"]
    assert qp.high_risk("x.del", "Delete this unit permanently") == ["destructive_ops"]
    assert qp.high_risk("x.pw", "Your password was reset") == ["security_access"]
    assert qp.high_risk("x.gdpr", "GDPR consent") == ["legal_privacy"]
    assert qp.high_risk("x.ok", "Save draft") == []
    # word boundaries: "Costume" / "spending-free" style false positives are not matched
    assert qp.high_risk("x.c", "Costume preview") == []


def test_grades_and_overlays():
    assert qp.locale_grade("it-IT") == "A"
    assert qp.locale_grade("es-MX") == qp.locale_grade("es-ES") == "C"
    assert qp.locale_grade("ar-MA") == "B"
    assert qp.locale_grade("xx-XX") == "UNGRADED"
    assert qp.locale_grade("en-US") == "SOURCE"


def test_preview_block():
    assert qp.preview_block("it-IT", "x.del", "Delete") is None            # grade A: allowed
    assert qp.preview_block("de-DE", "x.save", "Save") is None             # not high-risk
    r = qp.preview_block("de-DE", "x.del", "Delete")                       # grade C + high-risk
    assert r.startswith(qp.RISK_PREFIX) and "destructive_ops" in r and "grade is C" in r
    assert qp.preview_block("ko-KR", "adminBilling.x", "Plans")            # ungraded: blocked
    assert qp.preview_block("en-US", "adminBilling.x", "Plans") is None


def test_batch_rule_is_strict():
    assert qp.batch_acceptable(30, 1, 0)[0]
    assert not qp.batch_acceptable(30, 2, 0)[0]      # 7%: rejected (the old 25% bar is gone)
    assert not qp.batch_acceptable(30, 0, 1)[0]      # any high-risk error rejects the batch
    assert not qp.batch_acceptable(20, 0, 0)[0]      # sample too small


def _repo(tmp_path, cat, en=None):
    m = tmp_path / "frontend" / "messages"
    m.mkdir(parents=True)
    (m / "en-US.json").write_text(json.dumps(en or {"a": {"del": "Delete", "save": "Save", "pay": "Pay invoice"}}), "utf-8")
    (m / "de-DE.json").write_text(json.dumps(cat), "utf-8")
    return tmp_path


def test_apply_withholds_and_queues(tmp_path):
    repo = _repo(tmp_path, {"_meta": {}, "a": {"del": "Löschen", "save": "Speichern"}})
    r = qp.apply("de-DE", False, repo)
    assert r == {"locale": "de-DE", "grade": "C", "withheld_now": 1, "queued": 2}
    cat = json.loads((repo / "frontend/messages/de-DE.json").read_text("utf-8"))
    assert cat["a"] == {"save": "Speichern"}
    assert cat["_meta"]["withheld_keys"][0]["output"] == "Löschen"
    rows = list(csv.DictReader((repo / "docs/i18n-fx/review-queue/de-DE.csv").open(encoding="utf-8-sig")))
    assert {r["item_id"] for r in rows} == {"a.del", "a.pay"}


def test_apply_never_touches_human_reviewed(tmp_path):
    repo = _repo(tmp_path, {"_meta": {}, "a": {"del": "Löschen"}})
    tmdir = repo / "translation-service" / "tm"
    tmdir.mkdir(parents=True)
    (tmdir / "de-DE.json").write_text(json.dumps({"entries": {"a.del": {"state": "human_reviewed", "target": "Löschen"}}}), "utf-8")
    assert qp.apply("de-DE", False, repo)["withheld_now"] == 0


def test_tm_sync_stale_and_verify(tmp_path):
    repo = _repo(tmp_path, {"_meta": {"partial_drafts": [{"model": "m1", "keys": ["a.save"]}]}, "a": {"save": "Speichern"}})
    s = tmm.sync("de-DE", repo)
    assert s["entries"] == 1 and s["added"] == 1
    tm = tmm.load_tm("de-DE", repo)
    assert tm["entries"]["a.save"]["state"] == "machine_checked" and tm["entries"]["a.save"]["provenance"] == "m1"
    assert tmm.stale("de-DE", False, repo) == []
    # the English source changes -> the entry is stale and --apply sends it back to English
    (repo / "frontend/messages/en-US.json").write_text(json.dumps({"a": {"del": "Delete", "save": "Save draft"}}), "utf-8")
    assert tmm.stale("de-DE", True, repo) == ["a.save"]
    cat = json.loads((repo / "frontend/messages/de-DE.json").read_text("utf-8"))
    assert "a" not in cat and cat["_meta"]["withheld_keys"][0]["reason"].startswith("withheld at source change")
    assert tmm.todo("de-DE", repo) == ["a.del", "a.save"]
    assert tmm.verify("de-DE", repo) == []


def test_import_review_requires_reviewer_and_current_source(tmp_path):
    repo = _repo(tmp_path, {"_meta": {"withheld_keys": [{"key": "a.del", "reason": "withheld by risk policy", "output": "X"}]},
                            "a": {"save": "Speichern"}})
    sheet = tmp_path / "sheet.csv"
    cols = ["item_id", "locale", "source_en", "machine_translation", "acceptable", "corrected_translation",
            "reviewer_id", "reviewer_qualification", "review_date"]
    with sheet.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, cols)
        w.writeheader()
        w.writerow({"item_id": "a.save", "locale": "de-DE", "source_en": "Save", "machine_translation": "Speichern", "acceptable": "yes",
                    "reviewer_id": "r1", "reviewer_qualification": "native de, L10N", "review_date": "2027-01-05"})
        w.writerow({"item_id": "a.del", "locale": "de-DE", "source_en": "Delete", "corrected_translation": "Löschen",
                    "reviewer_id": "r1", "reviewer_qualification": "native de, L10N", "review_date": "2027-01-05"})
        w.writerow({"item_id": "a.pay", "locale": "de-DE", "source_en": "Pay invoice", "corrected_translation": "Rechnung bezahlen"})  # no reviewer
        w.writerow({"item_id": "a.del", "locale": "de-DE", "source_en": "Remove", "corrected_translation": "Entfernen",
                    "reviewer_id": "r2", "reviewer_qualification": "q", "review_date": "2027-01-05"})          # stale source
    r = tmm.import_review(sheet, repo)
    assert r["imported"] == 2 and len(r["rejected"]) == 1
    cat = json.loads((repo / "frontend/messages/de-DE.json").read_text("utf-8"))
    assert cat["a"] == {"save": "Speichern", "del": "Löschen"} and cat["_meta"]["withheld_keys"] == []
    tm = tmm.load_tm("de-DE", repo)["entries"]
    assert tm["a.del"]["state"] == "human_reviewed" and tm["a.del"]["specialist_signoff_required"] == ["destructive_ops"]
    # a later machine sync never relabels a human-reviewed entry, and verify catches a catalogue overwrite
    tmm.sync("de-DE", repo)
    assert tmm.load_tm("de-DE", repo)["entries"]["a.del"]["state"] == "human_reviewed"
    cat["a"]["del"] = "Entfernen"
    (repo / "frontend/messages/de-DE.json").write_text(json.dumps(cat), "utf-8")
    assert tmm.verify("de-DE", repo) == ["a.del"]
    # and the risk policy leaves it alone even though de-DE is grade C
    assert qp.apply("de-DE", True, repo)["withheld_now"] == 0
