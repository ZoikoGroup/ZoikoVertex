"""Scoring of human-review sheets. The rows below are synthetic test fixtures, not review results."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("review_sheets", Path(__file__).resolve().parents[1] / "scripts" / "review_sheets.py")
rs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rs)

Q = {"reviewer_id": "r1", "reviewer_qualification": "fixture"}


def row(i, sev, acc, **kw):
    return {"item_id": f"t{i}", "severity": sev, "acceptable": acc, **Q, **kw}


def test_unreviewed_rows_are_not_counted_and_nothing_is_estimated():
    out = rs.score_rows([{"item_id": "t1"}, {"item_id": "t2"}])
    assert out["reviewed"] == 0 and out["acceptable_rate"] is None and out["meets_target"] is False


def test_partial_review_never_meets_target():
    rows = [row(1, "none", "yes"), {"item_id": "t2"}]
    out = rs.score_rows(rows)
    assert out["reviewed"] == 1 and out["coverage"] == 0.5 and out["acceptable_rate"] == 1.0
    assert out["meets_target"] is False


def test_target_needs_95_percent_and_zero_critical():
    good = [row(i, "none", "yes", adequacy="5", fluency="4") for i in range(19)]
    assert rs.score_rows(good + [row(19, "minor", "yes")])["meets_target"] is True
    assert rs.score_rows(good + [row(19, "major", "no")])["meets_target"] is True       # 19/20 = 95%
    assert rs.score_rows(good + [row(19, "critical", "no")])["meets_target"] is False   # any critical fails
    assert rs.score_rows(good[:18] + [row(18, "major", "no"), row(19, "major", "no")])["meets_target"] is False


def test_inconsistent_or_unattributed_rows_are_reported():
    out = rs.score_rows([
        row(1, "critical", "yes"),
        {"item_id": "t2", "severity": "none", "acceptable": "yes"},
        row(3, "bad", "yes"),
        row(4, "none", "yes", adequacy="9"),
    ])
    joined = " ".join(out["problems"])
    assert "marked acceptable with a critical error" in joined
    assert "reviewer_id is missing" in joined and "reviewer_qualification is missing" in joined
    assert "severity 'bad'" in joined and "adequacy 9 is not 1-5" in joined
    assert out["meets_target"] is False


def test_major_error_is_never_counted_acceptable():
    out = rs.score_rows([row(1, "major", "yes"), row(2, "none", "yes")])
    assert out["acceptable"] == 1
