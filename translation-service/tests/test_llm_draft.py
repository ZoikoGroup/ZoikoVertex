"""Self-test of the portable LLM drafting pipeline (report §32.4) with offline backends.
The strings returned by the fake backends below are test fixtures exercising the validators,
not catalogue translations."""
import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))


def _load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


ld = _load("llm_draft")
tmm = sys.modules["translation_memory"]

GLOSSARY = {
    "terms": [{"term": "Engagement", "sense": "interactions with a post (likes, comments, shares)", "domain": "Analytics"},
              {"term": "Draft", "sense": "an unpublished version", "domain": "Publishing"}],
    "forbidden_renderings": {"entries": [{"term": "Engagement", "lang": "hi", "rendering": "सगाई",
                                          "actual_meaning": "betrothal (marriage engagement)"}]},
    "do_not_translate": {"product_names": {"terms": ["ZoikoVertex"]}, "third_party_names": {"terms": ["LinkedIn"]}},
    "context_senses": [],
}

EN = {
    "analytics": {"engagement": "Engagement rate for {name}", "items": "{count, plural, one {# post} other {# posts}}"},
    "publish": {"draft": "Save draft to ZoikoVertex", "linkedin": "Connect LinkedIn", "saved": "Draft saved"},
    "serverErrors": {"not_found": "Campaign not found"},
}


@pytest.fixture()
def repo(tmp_path):
    msgs = tmp_path / "frontend" / "messages"
    msgs.mkdir(parents=True)
    (msgs / "en-US.json").write_text(json.dumps(EN), "utf-8")
    (msgs / "hi-IN.json").write_text(json.dumps({"_meta": {}, "publish": {"linkedin": "existing"}}), "utf-8")
    tm = tmp_path / "translation-service" / "tm"
    tm.mkdir(parents=True)
    (tm / "hi-IN.json").write_text(json.dumps({"locale": "hi-IN", "entries": {
        "publish.draft": {"state": "human_reviewed", "source_sha": tmm.sha(EN["publish"]["draft"]), "target": "REVIEWED-DRAFT"},
        "analytics.engagement": {"state": "machine_checked", "source_sha": "x", "target_sha": "y"},
    }}), "utf-8")
    return tmp_path


def recorder(answers):
    calls = []

    def call(system, user):
        calls.append((system, json.loads(user)))
        ids = [s["id"] for s in json.loads(user)["strings"]]
        return "<think>plan</think>\n```json\n" + json.dumps({i: answers.get(i, "") for i in ids}, ensure_ascii=False) + "\n```"
    return call, calls


def test_prompt_carries_context_and_only_reviewed_examples(repo, tmp_path):
    call, calls = recorder({})
    ld.run("hi-IN", call, "m", tmp_path / "o.json", tmp_path / "c.jsonl", repo=repo, glossary=GLOSSARY, log=lambda *_: None)
    system, payload = calls[0]
    assert "Hindi" in system and "आप" in system and "one, other" in system
    by_id = {s["id"]: s for s in payload["strings"]}
    # existing catalogue key and human-reviewed key are not re-drafted
    assert "publish.linkedin" not in by_id and "publish.draft" not in by_id
    eng = by_id["analytics.engagement"]["context"]
    assert eng["terms"][0]["sense"].startswith("interactions")
    assert eng["avoid"][0]["wrong_rendering"] == "सगाई"
    assert eng["placeholders"] == ["name"]
    # examples: only the human-reviewed entry, never the machine one
    assert payload["reviewed_examples"] == [{"source": "Save draft to ZoikoVertex", "translation": "REVIEWED-DRAFT"}]
    assert by_id["publish.saved"]["context"]["terms"][0]["term"] == "Draft"


def test_validators_withhold_bad_outputs(repo, tmp_path):
    answers = {
        "analytics.engagement": "{name} की सगाई दर",                # forbidden sense
        "analytics.items": "{count, plural, one {# पोस्ट} few {# पोस्ट} other {# पोस्ट}}",  # 'few' not a Hindi category
        "serverErrors.not_found": "अभियान नहीं मिला",                # fine
    }
    call, _ = recorder(answers)
    rep = ld.run("hi-IN", call, "m", tmp_path / "o.json", tmp_path / "c.jsonl", repo=repo, glossary=GLOSSARY, log=lambda *_: None)
    assert "betrothal" in rep["analytics.engagement"]["reason"]
    assert "few" in rep["analytics.items"]["reason"]
    assert rep["serverErrors.not_found"]["reason"] is None
    # dry-run format read by apply_drafts.py / backtranslate_qe.py
    assert {"source", "output", "reason", "previous"} <= set(rep["serverErrors.not_found"])
    assert json.loads((tmp_path / "o.json").read_text("utf-8")) == rep


def test_placeholder_and_missing_output_checks():
    prof = ld.load_profiles()["de-DE"]
    assert ld.validate("Hello {name}", "Hallo {nme}", "de", prof).startswith("ICU placeholders")
    assert ld.validate("Hello {name}", None, "de", prof) == "no output for this id"
    assert ld.validate("Delete campaign", "Delete campaign", "de", prof) == "returned the English source unchanged"
    assert ld.validate("{n, plural, one {# item} other {# items}}", "{n, plural, one {# Element}}", "de", prof) == "plural without an 'other' branch"


def test_cache_resume_makes_no_new_calls(repo, tmp_path):
    call, calls = recorder({"serverErrors.not_found": "अभियान नहीं मिला"})
    args = dict(repo=repo, glossary=GLOSSARY, log=lambda *_: None, keys="serverErrors.")
    ld.run("hi-IN", call, "m", tmp_path / "o.json", tmp_path / "c.jsonl", **args)
    n = len(calls)
    rep = ld.run("hi-IN", call, "m", tmp_path / "o.json", tmp_path / "c.jsonl", **args)
    assert len(calls) == n and rep["serverErrors.not_found"]["output"] == "अभियान नहीं मिला"
    # a different model is a different cache entry
    ld.run("hi-IN", call, "other", tmp_path / "o2.json", tmp_path / "c.jsonl", **args)
    assert len(calls) == n + 1


def test_parse_reply_variants():
    assert ld.parse_reply('Sure:\n{"a": "x {b}"}\nDone') == {"a": "x {b}"}
    assert ld.parse_reply('<think>{"a": "no"}</think>{"a": "yes"}') == {"a": "yes"}
    assert ld.parse_reply("no json") == {}


def test_only_local_model_hosts():
    ld.check_endpoint("http://127.0.0.1:8000/v1", [])
    ld.check_endpoint("http://gpu-01.internal:8000/v1", ["gpu-01.internal"])
    with pytest.raises(SystemExit):
        ld.check_endpoint("https://api.example.com/v1", [])


def test_overlay_requires_keys(repo, tmp_path):
    call, _ = recorder({})
    with pytest.raises(SystemExit):
        ld.run("es-MX", call, "m", tmp_path / "o.json", tmp_path / "c.jsonl", repo=repo, glossary=GLOSSARY, log=lambda *_: None)


def test_profiles_cover_all_target_locales():
    prof = ld.load_profiles()
    targets = {"es-ES", "fr-FR", "de-DE", "pt-BR", "ar-SA", "hi-IN", "ja-JP", "zh-Hans-CN", "es-MX", "pt-PT", "it-IT",
               "nl-NL", "ko-KR", "zh-Hant-TW", "fr-CA", "fr-SN", "ar-MA", "sw-KE", "id-ID", "tr-TR", "bn-BD", "vi-VN",
               "th-TH", "pl-PL", "ru-RU", "ms-MY", "ur-PK", "fil-PH"}          # + en-US source, en-GB derived
    assert targets <= set(prof)
    for p in prof.values():
        assert "other" in p["plural"]
