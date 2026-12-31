"""API, auth, limits, integrity and detection tests. No torch/model needed:
a fake loader stands in for real adapters."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.detect import detect
from app.main import create_app
from app.registry import CATALOGUE, IntegrityError, LockEntry, verify_model_files

TOKEN = "t" * 32


class FakeAdapter:
    device = "cpu"

    def __init__(self):
        self.calls = []

    def translate(self, segments, source, target):
        self.calls.append((segments, source, target))
        return [f"<{target}>{s}" for s in segments]


def make_model(tmp: Path, model_id: str, files: dict[str, bytes], reviewed: bool = True) -> dict:
    rev = "a" * 40
    d = tmp / "models" / model_id / rev
    d.mkdir(parents=True)
    hashes = {}
    for name, data in files.items():
        (d / name).write_bytes(data)
        hashes[name] = hashlib.sha256(data).hexdigest()
    code = {k: v for k, v in hashes.items() if k.endswith(".py")} if reviewed else {}
    return {"revision": rev, "files": hashes, "reviewed_remote_code": code}


@pytest.fixture
def env(tmp_path):
    lock = {"models": {
        "opus-mt-en-ar": make_model(tmp_path, "opus-mt-en-ar", {"config.json": b"{}", "pytorch_model.bin": b"w"}),
        "indictrans2-en-indic-dist-200m": make_model(
            tmp_path, "indictrans2-en-indic-dist-200m", {"config.json": b"{}", "modeling_indictrans.py": b"# code"}, reviewed=False),
    }}
    (tmp_path / "lock.json").write_text(json.dumps(lock))
    s = Settings(internal_token=TOKEN, model_dir=tmp_path / "models", lock_file=tmp_path / "lock.json",
                 enabled_models=("opus-mt-en-ar", "indictrans2-en-indic-dist-200m"), concurrency=1,
                 max_segments=4, max_segment_chars=50, max_total_chars=120)
    fake = FakeAdapter()
    app = create_app(s, loader=lambda spec, path, device, mnt, nb: fake)
    return TestClient(app), fake, tmp_path


H = {"X-Internal-Token": TOKEN}


def test_refuses_to_start_without_token(tmp_path):
    with pytest.raises(RuntimeError):
        create_app(Settings(internal_token="short", lock_file=tmp_path / "none.json"))


def test_health_open_v1_requires_token(env):
    c, _, _ = env
    assert c.get("/health").status_code == 200
    assert c.get("/v1/capabilities").status_code == 401
    assert c.get("/v1/capabilities", headers={"X-Internal-Token": "x" * 32}).status_code == 401
    assert c.get("/docs").status_code == 404  # no public docs/openapi


def test_capabilities_report_lock_and_license(env):
    c, _, _ = env
    models = {m["model_id"]: m for m in c.get("/v1/capabilities", headers=H).json()["models"]}
    assert models["opus-mt-en-ar"]["enabled"] is True
    assert models["opus-mt-en-ar"]["revision"] == "a" * 40
    assert models["opus-mt-en-ar"]["license"] == "Apache-2.0"
    assert models["opus-mt-ar-en"]["enabled"] is False          # not in lock
    assert models["madlad400-3b-mt"]["enabled"] is False         # never loadable here


def test_translate_ok_and_passes_blank_segments(env):
    c, fake, _ = env
    r = c.post("/v1/translate", headers=H, json={"source_lang": "en", "target_lang": "ar", "model_id": "opus-mt-en-ar",
                                                  "segments": ["Hello", "  ", "World"]})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["translations"] == ["<ar>Hello", "  ", "<ar>World"]
    assert j["revision"] == "a" * 40
    assert fake.calls == [(["Hello", "World"], "en", "ar")]


def test_rejects_wrong_pair_and_limits(env):
    c, _, _ = env
    bad = c.post("/v1/translate", headers=H, json={"source_lang": "ar", "target_lang": "en", "model_id": "opus-mt-en-ar", "segments": ["x"]})
    assert bad.status_code == 422
    big = c.post("/v1/translate", headers=H, json={"source_lang": "en", "target_lang": "ar", "model_id": "opus-mt-en-ar", "segments": ["x" * 51]})
    assert big.status_code == 413
    many = c.post("/v1/translate", headers=H, json={"source_lang": "en", "target_lang": "ar", "model_id": "opus-mt-en-ar", "segments": ["x"] * 5})
    assert many.status_code == 422


def test_unreviewed_remote_code_is_never_loaded(env):
    c, fake, _ = env
    r = c.post("/v1/translate", headers=H, json={"source_lang": "en", "target_lang": "hi",
                                                  "model_id": "indictrans2-en-indic-dist-200m", "segments": ["Hello"]})
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "MODEL_INTEGRITY"
    assert fake.calls == []
    caps = {m["model_id"]: m for m in c.get("/v1/capabilities", headers=H).json()["models"]}
    assert caps["indictrans2-en-indic-dist-200m"]["enabled"] is False


def test_tampered_weights_fail_integrity(env):
    c, fake, tmp = env
    (tmp / "models" / "opus-mt-en-ar" / ("a" * 40) / "pytorch_model.bin").write_bytes(b"tampered")
    r = c.post("/v1/translate", headers=H, json={"source_lang": "en", "target_lang": "ar", "model_id": "opus-mt-en-ar", "segments": ["Hi"]})
    assert r.status_code == 503 and fake.calls == []


def test_unexpected_code_file_in_non_remote_model(tmp_path):
    spec = CATALOGUE["opus-mt-en-ar"]
    e = make_model(tmp_path, spec.model_id, {"config.json": b"{}"})
    (tmp_path / "models" / spec.model_id / e["revision"] / "evil.py").write_text("import os")
    with pytest.raises(IntegrityError):
        verify_model_files(tmp_path / "models", spec, LockEntry(e["revision"], e["files"], {}))


@pytest.mark.parametrize("text,lang", [
    ("Hello, how are you doing today?", "en"),
    ("नमस्ते, आप कैसे हैं?", "hi"),
    ("مرحبا، كيف حالك اليوم؟", "ar"),
])
def test_detect_scripts(text, lang):
    d = detect(text)
    assert d["language"] == lang and d["confidence"] >= 0.8


def test_detect_is_unsure_when_it_should_be():
    assert detect("ok")["language"] is None
    assert detect("Bonjour mon ami")["confidence"] < 0.8      # Latin but not English
    assert detect("یہ اردو ہے")["confidence"] < 0.8            # Urdu letters → not confidently Arabic


@pytest.mark.parametrize("text,lang", [
    ("El gato está en la mesa con los niños", "es"),
    ("Der Hund ist nicht mit uns auf dem Weg", "de"),
    ("O gato está na mesa com as crianças e não quer sair", "pt"),
    ("今日はいい天気ですね", "ja"),
])
def test_detect_release1_languages(text, lang):
    d = detect(text)
    assert d["language"] == lang and d["confidence"] >= 0.8


def test_detect_never_confidently_english_for_other_latin_languages():
    # Previously "a" (French "has") made this look like confident English.
    d = detect("Il a un chat et une maison dans la ville")
    assert d["language"] == "fr"
    for t in ["Il a un chat", "Hola amigo", "Danke schön", "Bom dia"]:
        d = detect(t)
        assert not (d["language"] == "en" and d["confidence"] >= 0.8), t
        assert d["confidence"] < 0.8, t                       # short non-English Latin text: user must choose


def test_detect_han_only_text_is_not_confident_when_short():
    d = detect("今天天气很好")
    assert d["language"] == "zh" and d["confidence"] < 0.8     # could be kana-less Japanese
    assert detect("今天天气很好，我们去公园散步吧。明天也许会下雨，所以今天一定要出去走走。")["confidence"] >= 0.8


def test_cjk_detokenisation_only_removes_spaces_between_cjk_characters():
    from app.adapters import join_cjk
    # U+2015 is general punctuation (also used in Latin text), so spaces around it are left alone.
    assert join_cjk("毎日 の 参照 率 ― 生き て い ない") == "毎日の参照率 ― 生きていない"
    assert join_cjk("ZoikoVertex の 翻訳 ツール") == "ZoikoVertex の翻訳ツール"   # Latin keeps its spacing
    assert join_cjk("合計 100 件") == "合計 100 件"
    assert join_cjk("货币 换算 器") == "货币换算器"
    assert join_cjk("Hello world") == "Hello world"


def test_max_loaded_models_evicts_least_recently_used(tmp_path):
    import asyncio
    from app.main import ModelManager
    lock = {"models": {m: make_model(tmp_path, m, {"config.json": b"{}"}) for m in ("opus-mt-en-ar", "opus-mt-ar-en", "opus-mt-en-hi")}}
    (tmp_path / "lock.json").write_text(json.dumps(lock))
    loads: list[str] = []

    def loader(spec, path, device, mnt, nb):
        loads.append(spec.model_id)
        return object()

    s = Settings(internal_token=TOKEN, model_dir=tmp_path / "models", lock_file=tmp_path / "lock.json",
                 enabled_models=("opus-mt-en-ar", "opus-mt-ar-en", "opus-mt-en-hi"), max_loaded_models=2)
    mm = ModelManager(s, loader=loader)

    async def run():
        await mm.get("opus-mt-en-ar")
        await mm.get("opus-mt-ar-en")
        await mm.get("opus-mt-en-ar")          # touch: en-ar is now most recent
        await mm.get("opus-mt-en-hi")          # evicts ar-en (least recently used)
        assert list(mm.loaded) == ["opus-mt-en-ar", "opus-mt-en-hi"]
        await mm.get("opus-mt-ar-en")          # reloaded from verified files
    asyncio.run(run())
    assert loads == ["opus-mt-en-ar", "opus-mt-ar-en", "opus-mt-en-hi", "opus-mt-ar-en"]


def test_default_keeps_every_loaded_model(tmp_path):
    assert Settings(internal_token=TOKEN).max_loaded_models == 0
