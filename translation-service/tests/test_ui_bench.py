"""ui_bench: dataset stratification, blind sheets and scoring (report §32.5). Review values below
are synthetic test inputs for the scorer, not review results."""
import csv
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
spec = importlib.util.spec_from_file_location("ui_bench", ROOT / "benchmark" / "ui_bench.py")
ub = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ub)


def test_build_set_is_deterministic_and_covers_strata():
    a, b = ub.build_set(240, 1), ub.build_set(240, 1)
    assert a == b and a["size"] == 240
    for tag in ("plural", "placeholder", "server_error", "ambiguous_sense", "risk:financial",
                "risk:security_access", "risk:destructive_ops", "risk:legal_privacy"):
        assert a["strata"].get(tag, 0) >= 10, tag
    assert len({i["key"] for i in a["items"]}) == 240


def _results(tmp, models):
    for m in models:
        d = tmp / "res" / m
        d.mkdir(parents=True)
        items = {f"ui{i:03d}": {"key": f"adminBilling.k{i}" if i < 2 else f"x.k{i}", "source": f"Text {i}",
                                "output": f"{m}-{i}", "auto_reason": None} for i in range(31)}
        (d / "de-DE.json").write_text(json.dumps({"summary": {"model": m, "locale": "de-DE"}, "items": items}))


def test_blind_sheets_and_score(tmp_path):
    _results(tmp_path, ["good", "bad"])
    ub.make_sheets(tmp_path / "res", tmp_path / "sh", seed=3)
    key = json.loads((tmp_path / "sh" / "BLIND-KEY.do-not-send-to-reviewers.json").read_text())
    sheet = tmp_path / "sh" / "ui-bench-review.de-DE.csv"
    rows = list(csv.DictReader(sheet.open()))
    assert "good" not in sheet.read_text().split("\n")[0]          # model names never in the header
    # reviewer marks every 'bad' output wrong (identified via the key, as a reviewer would by quality)
    for r in rows:
        r.update(reviewer_id="r1", reviewer_qualification="native de, localisation", review_date="2026-12-28")
        for n, model in enumerate(key["de-DE"][r["item_id"]]):
            r[f"{chr(65 + n)}_meaning_ok (Y/N)"] = "Y" if model == "good" else "N"
    rows[0]["reviewer_id"] = ""                                       # an unsigned row never counts
    with sheet.open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    rep = {r["model"]: r for r in ub.score(tmp_path / "sh", tmp_path / "score.json")["rows"]}
    assert rep["good"]["n"] == 30 and rep["good"]["meaning_errors"] == 0
    assert rep["good"]["policy_batch_verdict"] == "accept"
    assert rep["bad"]["meaning_errors"] == 30 and rep["bad"]["policy_batch_verdict"] == "reject"
