"""30-locale catalogue (2026-12-26): variant target tokens and per-language draft checks."""
import importlib.util
import sys
from pathlib import Path

from app.adapters import marian_prefix
from app.registry import CATALOGUE

_spec = importlib.util.spec_from_file_location("duc30", Path(__file__).parents[1] / "scripts" / "draft_ui_catalog.py")
duc = importlib.util.module_from_spec(_spec)
sys.modules["duc30"] = duc
_spec.loader.exec_module(duc)


def test_existing_defaults_unchanged():
    assert marian_prefix("opus-mt-tc-big-en-pt", "pt") == ">>pob<<"
    assert marian_prefix("opus-mt-en-zh", "zh") == ">>cmn_Hans<<"
    assert marian_prefix("opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc", "hi") == ">>hin<<"


def test_variant_tokens():
    assert marian_prefix("opus-mt-tc-big-en-pt", "pt-PT") == ">>por<<"
    assert marian_prefix("opus-mt-en-zh", "zh-Hant") == ">>cmn_Hant<<"
    assert marian_prefix("opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc", "bn") == ">>ben<<"
    assert marian_prefix("opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc", "ur") == ">>urd<<"
    assert marian_prefix("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul", "th") == ">>tha<<"
    assert marian_prefix("opus-mt-en-tl", "fil") is None  # single-target model


def test_variant_pairs_registered():
    assert ("en", "pt-PT") in CATALOGUE["opus-mt-tc-big-en-pt"].pairs
    assert ("en", "zh-Hant") in CATALOGUE["opus-mt-en-zh"].pairs
    assert ("en", "pt") in CATALOGUE["opus-mt-tc-big-en-pt"].pairs  # original pair kept


def test_new_scripts_are_enforced():
    assert duc.script_mismatch("Save", "Save", "bn")           # untranslated copy
    assert duc.script_mismatch("Save", "সংরক্ষণ করুন", "bn") is None
    assert duc.script_mismatch("Save", "محفوظ کریں", "ur") is None
    assert duc.script_mismatch("Save", "บันทึก", "th") is None
    assert duc.foreign_script("บันทึก Сохранить", "th")        # Cyrillic inside Thai


def test_new_negations_are_checked():
    assert duc.negation_missing("Not available", "Dostępne", "pl")
    assert duc.negation_missing("Not available", "Niedostępne", "pl") is None
    assert duc.negation_missing("Not available", "Hindi available", "fil") is None
    assert duc.negation_missing("Not available", "มีให้", "th")


def test_regional_terminology_audit():
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
    import audit_ui_catalogs as au
    assert au.regional_term("pt-PT", "Guarde o ficheiro") is None
    assert "arquivo" in au.regional_term("pt-PT", "Abrir arquivo")
    assert "Você" in au.regional_term("pt-PT", "Você tem acesso")
    assert au.regional_term("pt-BR", "Salvar arquivo") is None          # Brazilian forms are right for pt-BR
    assert au.regional_term("zh-Hant-TW", "預設設定") is None
    assert "默認" in au.regional_term("zh-Hant-TW", "默認值")
    assert "Simplified" in au.regional_term("zh-Hant-TW", "设定")
    assert au.regional_term("zh-Hant-TW", "皇后 表格 拮据") is None       # also valid Traditional characters
    assert au.regional_term("zh-Hans-CN", "默认设置") is None
    assert "ur" in au.RTL_LANGS


def test_pt_pt_progressive_gerund():
    import audit_ui_catalogs as au
    assert "gerund" in au.regional_term("pt-PT", "Carregando...")
    assert "gerund" in au.regional_term("pt-PT", "O sistema está processando o pedido")
    assert au.regional_term("pt-PT", "A carregar…") is None
    assert au.regional_term("pt-PT", "Quando") is None and au.regional_term("pt-PT", "Comando") is None


def test_em_dash_is_always_masked_for_the_model():
    m, repl = duc.mask_unit([("t", "Could not reach Meta — check your connection")])
    assert "—" not in m and any(lit.strip() == "—" for lit, _k in repl.values())
    assert duc.restore(m, repl) == "Could not reach Meta — check your connection"
    m2, _ = duc.mask_unit([("t", "Pages 1–5")])          # an unspaced en dash in a range stays text
    assert "–" in m2


def test_generated_unk_is_visible_not_deleted():
    from app.adapters import _Seq2Seq

    class Tok:
        unk_token_id = 1
        def decode(self, ids, **_k):
            return "".join({5: "l", 6: "tima", 7: " sync"}.get(i, "") for i in ids)

    s = _Seq2Seq.__new__(_Seq2Seq)
    s.tok = Tok()
    assert s._decode([1, 5, 6, 7]) == "\ufffdltima sync"
    assert s._decode([5, 6]) == "ltima"
    assert duc.bad_characters("Last sync", "\ufffdltima sync")    # then withheld by the drafter's checks


def test_dash_lost_and_dropped_initial_audit():
    import audit_ui_catalogs as au
    assert au.dash_lost("Could not reach Meta — check your connection", "Não foi possível alcançar Meta verificar sua conexão")
    assert au.dash_lost("Daily rate — not live", "Ежедневная ставка, а не живая") is None
    assert au.dash_lost("Saved — no ID", "保存しました。IDがありません") is None
    assert au.dash_lost("Overview — a, b, and c.", "Übersicht — a, b und c.") is None
    words = {"últimos": 3, "ltimos": 2, "\x00ltimos": 2, "âge": 1}
    assert "Últimos" in au.dropped_initial("ltimos 7 dias", words)
    assert au.dropped_initial("Os últimos 7 dias", words) is None
    assert au.dropped_initial("ge {min}", {"ge": 1, "\x00ge": 1, "âge": 2}) is not None


def test_wrong_sense_glossary_patterns():
    assert "court" in duc.forbidden_rendering("Could not start the trial.", "无法启动审判。", "zh")
    assert duc.forbidden_rendering("Brand card", "品牌卡片", "zh") is None              # 牌 inside 品牌 is not 'playing card'
    assert "playing" in duc.forbidden_rendering("Use a different card", "使用不同的牌", "zh")
    assert duc.forbidden_rendering("Trigger source", "Tetikleyici kaynağı", "tr") is None  # correct technical term
    assert "gun" in duc.forbidden_rendering("Trigger source", "Tetik kaynağı", "tr")
    assert "battery" in duc.forbidden_rendering("Charged:", "充电 :", "zh")


def test_mul_evaluation_targets_for_ja_zh():
    mul = "opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul"
    assert marian_prefix(mul, "ja") == ">>jpn<<"
    assert marian_prefix(mul, "zh") == ">>cmn_Hans<<" and marian_prefix(mul, "zh-Hant") == ">>cmn_Hant<<"
    assert ("en", "ja") in CATALOGUE[mul].pairs and ("en", "zh-Hant") in CATALOGUE[mul].pairs
    assert marian_prefix("opus-mt-en-zh", "zh") == ">>cmn_Hans<<"    # existing defaults unchanged


def test_phase4_replacement_model_tokens():
    assert marian_prefix("opus-mt-tc-big-en-zle", "ru") == ">>rus<<"
    assert marian_prefix("opus-mt-tc-bible-big-deu_eng_fra_por_spa-bnt", "sw") == ">>swa<<"
    assert marian_prefix("opus-mt-en-map", "ms") == ">>zsm_Latn<<"
    for mid, pair in (("opus-mt-tc-big-en-zle", ("en", "ru")), ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-bnt", ("en", "sw")),
                      ("opus-mt-en-map", ("en", "ms"))):
        assert pair in CATALOGUE[mid].pairs and not CATALOGUE[mid].trust_remote_code


def test_script_normalize_thai_and_urdu_only():
    assert duc.script_normalize("\u0e17\u0e4d\u0e32\u0e07\u0e32\u0e19", "th") == "\u0e17\u0e33\u0e07\u0e32\u0e19"
    assert duc.script_normalize("\u0645\u062d\u0641\u0648\u0638 \u06a9\u0631\u06cc\u06ba.", "ur").endswith("\u06d4")
    assert duc.script_normalize("{count}.", "ur") == "{count}."          # not after Urdu text
    assert duc.script_normalize("\u062a\u0645.", "ar") == "\u062a\u0645."   # Arabic keeps its full stop


def _load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parents[1] / "scripts" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def test_untranslated_copy_check():
    aud = _load("audit_ui_catalogs")
    assert aud.untranslated_copy("Swap languages and translate back", "Swap languages and translate back", "ms")
    assert aud.untranslated_copy("Get more likes, comments, and shares.", "Get more likes, comments, and shares.", "nl")
    assert not aud.untranslated_copy("Swap languages", "Tukar bahasa dan terjemah semula", "ms")
    assert not aud.untranslated_copy("Agent Studio", "Agent Studio", "ms")            # too short / names
    assert not aud.untranslated_copy("Colour of the centre", "Colour of the centre", "en")


def test_zh_hant_derivation_uses_taiwan_forms():
    dz = _load("derive_zh_hant")
    assert dz.s2twp("软件设置") == "軟體設定"
    assert dz.s2twp("登录到服务器") == "登入到伺服器"
    assert dz.s2twp("账户") == "帳戶"                 # Taiwan standard form
    assert "釋出" not in dz.s2twp("发布帖子")          # 'release' is the wrong sense for publishing a post
    assert dz.s2twp("{count, plural, one {# 个文件} other {# 个文件}}").startswith("{count, plural, one {# ")
    aud = _load("audit_ui_catalogs")
    assert "群" not in aud._SIMPLIFIED_ONLY and "为" in aud._SIMPLIFIED_ONLY


def test_geometric_shape_noise_is_flagged():
    assert duc.bad_characters("Transaction history", "◆ Sejarah transaksi")
    assert not duc.bad_characters("Status ● live", "Status ● langsung")
