"""Canonical navigation terminology (report §34)."""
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
nt = _load("nav_terms")
tmm = _load("translation_memory")

NAV = {"concepts": [{"en": "Evidence Vault", "sense": "store of audit evidence"},
                    {"en": "Privacy & Data", "sense": "privacy menu"},
                    {"en": "Organization Structure", "sense": "org chart"},
                    {"en": "System", "sense": "system menu"}],
       "low_confidence": {"xx-XX": ["System"]},
       "translations": {"xx-XX": {"Evidence Vault": "Tresor des preuves", "Privacy & Data": "Vie privee et donnees",
                                  "Organization Structure": "Structure organisationnelle", "System": "Systeme"}}}
EN = {"shell": {"navEvidenceVault": "Evidence Vault", "crumbEvidenceVault": "Evidence Vault", "navPrivacyData": "Privacy & Data",
                "navOrg": "Organization<br></br>Structure", "navSystem": "System"},
      "evidActor": {"system": "System"},
      "evidVault": {"intro": "Evidence Vault stores records"}}


def _repo(tmp_path, cat):
    m = tmp_path / "frontend" / "messages"
    m.mkdir(parents=True)
    (m / "en-US.json").write_text(json.dumps(EN))
    (m / "xx-XX.json").write_text(json.dumps(cat))
    (tmp_path / "translation-service" / "tm").mkdir(parents=True)
    return tmp_path


def test_key_map_only_navigation_contexts(tmp_path):
    repo = _repo(tmp_path, {"_meta": {}})
    km = nt.key_map(repo, NAV)
    assert km["shell.crumbEvidenceVault"] == "Evidence Vault" and km["shell.navOrg"] == "Organization Structure"
    assert "evidActor.system" not in km          # 'System' as an audit actor is another sense
    assert "evidVault.intro" not in km           # a sentence is never a navigation label


def test_apply_is_consistent_and_respects_review_and_confidence(tmp_path):
    cat = {"_meta": {"withheld_keys": [{"key": "shell.navEvidenceVault", "reason": "withheld at local review: x", "output": "BAD"}]},
           "shell": {"crumbEvidenceVault": "BAD", "navPrivacyData": "reviewed text"}}
    repo = _repo(tmp_path, cat)
    (repo / "translation-service" / "tm" / "xx-XX.json").write_text(json.dumps({"entries": {
        "shell.navPrivacyData": {"state": "human_reviewed", "source_sha": "s", "target_sha": "t", "target": "reviewed text"}}}))
    r = nt.apply("xx-XX", repo=repo, nav=NAV)
    _c, flat = tmm.load_catalog("xx-XX", repo)
    assert flat["shell.navEvidenceVault"] == flat["shell.crumbEvidenceVault"] == "Tresor des preuves"
    assert flat["shell.navPrivacyData"] == "reviewed text"                 # human review wins
    assert flat["shell.navOrg"] == "Structure<br></br>organisationnelle"   # line break kept
    assert "shell.navSystem" not in flat                                   # low confidence: English
    meta = _c["_meta"]
    assert not meta["withheld_keys"] and meta["partial_drafts"][-1]["status"] == "ai_assisted_draft_unreviewed"
    assert {x["key"] for x in r["skipped"]} == {"shell.navPrivacyData", "shell.navSystem"}


def test_rejected_output_is_never_reapplied(tmp_path):
    cat = {"_meta": {"withheld_keys": [{"key": "shell.navEvidenceVault", "reason": "withheld at automated audit: rtl",
                                        "output": "Tresor des preuves"}]}}
    repo = _repo(tmp_path, cat)
    r = nt.apply("xx-XX", repo=repo, nav=NAV)
    assert any("already rejected" in s["why"] for s in r["skipped"])


def test_real_glossary_is_complete_and_policy_exemption_is_narrow():
    d = nt.data()
    concepts = {c["en"] for c in d["concepts"]}
    for loc, tr in d["translations"].items():
        assert set(tr) == concepts, loc
    km = nt.key_map()
    key = "shell.navPrivacyData"
    src = "Privacy & Data"
    assert km[key] == src
    canon = d["translations"]["de-DE"][src]
    assert nt.is_canonical("de-DE", key, canon, src)
    assert not nt.is_canonical("de-DE", key, "Datenschutzerklärung", src)        # any other text: strict rule
    assert not nt.is_canonical("de-DE", "adminPrivacy.subtitle", canon, src)      # not a navigation key
    assert qp.preview_block("de-DE", key, src)                                    # MT drafts stay blocked
