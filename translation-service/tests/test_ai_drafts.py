"""ai_drafts: AI-assisted draft batches are applied only through the safeguards (report §36)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_drafts  # noqa: E402

EN = {"auth": {"title": "Welcome back!", "tab": "Login", "pw": "Show password", "feat": "Unified\nSocial Management",
               "copy": "© {year} Zoiko Tech Inc. All rights reserved.", "head": "Turn<br></br>Into <accent>Opportunity.</accent>",
               "kept": "Retry", "low": "Register", "bt": "Help", "rev": "Terms"}}


def _repo(tmp_path, loc_extra=None, reviewed=None):
    m = tmp_path / "frontend" / "messages"
    m.mkdir(parents=True)
    (tmp_path / "translation-service" / "tm").mkdir(parents=True)
    (m / "en-US.json").write_text(json.dumps(EN), "utf-8")
    loc = {"_meta": {"status": "MACHINE_DRAFT_UNREVIEWED",
                     "withheld_keys": [{"key": "auth.tab", "reason": "withheld at local review: wrong", "output": "Bad"}]},
           "auth": {"kept": "Reintentar", "rev": "Términos", **(loc_extra or {})}}
    (m / "es-ES.json").write_text(json.dumps(loc), "utf-8")
    if reviewed:
        (tmp_path / "translation-service" / "tm" / "es-ES.json").write_text(json.dumps({"reviewed": reviewed}), "utf-8")
    return tmp_path


def _batch(tr):
    return {"batch": "t", "items": [{"key": f"auth.{k}", "en": v, "context": ""} for k, v in EN["auth"].items()],
            "translations": {"es-ES": {f"auth.{k}": v for k, v in tr.items()}},
            "low_confidence": {"es-ES": ["auth.low"]},
            "rejected_at_backtranslation": {"es-ES": {"auth.bt": "means 'aid'"}}}


def _cat(repo):
    return json.loads((repo / "frontend" / "messages" / "es-ES.json").read_text("utf-8"))


def test_applies_good_drafts_and_records_provenance(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_drafts.qp, "preview_block", lambda *a: None)
    repo = _repo(tmp_path)
    b = _batch({"title": "¡Hola de nuevo!", "feat": "Gestión social\nunificada",
                "copy": "© {year} Zoiko Tech Inc. Todos los derechos reservados.",
                "head": "Convierte<br></br>en <accent>oportunidades.</accent>",
                "low": "Registrarse", "bt": "Ayudita", "kept": "Volver a intentar", "tab": "Iniciar sesión"})
    r = ai_drafts.apply(b, "es-ES", repo=repo)
    cat = _cat(repo)
    assert cat["auth"]["title"] == "¡Hola de nuevo!"
    assert cat["auth"]["head"].endswith("<accent>oportunidades.</accent>")
    assert "low" not in cat["auth"] and "bt" not in cat["auth"]           # low confidence / back-translation
    assert cat["auth"]["kept"] == "Reintentar"                             # existing value kept
    assert cat["auth"]["tab"] == "Iniciar sesión"                          # withheld entry replaced by a new draft
    assert not [w for w in cat["_meta"]["withheld_keys"] if w["key"] == "auth.tab"]
    pd = cat["_meta"]["partial_drafts"][-1]
    assert pd["status"] == "ai_assisted_draft_unreviewed" and "auth.title" in pd["keys"]
    why = {s["key"]: s["why"] for s in r["skipped"]}
    assert why["auth.low"].startswith("low confidence") and why["auth.bt"].startswith("rejected at back-translation")


def test_checks_reject_broken_placeholders_newlines_and_rejected_outputs(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_drafts.qp, "preview_block", lambda *a: None)
    repo = _repo(tmp_path)
    b = _batch({"copy": "© 2026 Zoiko Tech Inc.", "feat": "Gestión social unificada", "head": "Convierte en oportunidades.",
                "tab": "Bad"})
    r = ai_drafts.apply(b, "es-ES", repo=repo)
    assert r["set"] == 0
    assert {s["key"] for s in r["skipped"]} == {"auth.copy", "auth.feat", "auth.head", "auth.tab"}


def test_high_risk_stale_and_human_reviewed_are_not_applied(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_drafts.qp, "preview_block", lambda loc, key, src: "risk" if "password" in src else None)
    repo = _repo(tmp_path, reviewed={"auth.rev": {"state": "human_reviewed"}})
    b = _batch({"pw": "Mostrar contraseña", "rev": "Condiciones"})
    b["items"].append({"key": "auth.gone", "en": "Old", "context": ""})
    b["translations"]["es-ES"]["auth.gone"] = "Viejo"
    b["replace"] = {"es-ES": ["auth.rev"]}
    r = ai_drafts.apply(b, "es-ES", repo=repo)
    why = {s["key"]: s["why"] for s in r["skipped"]}
    assert why["auth.pw"].startswith("high-risk")
    assert why["auth.rev"] == "human-reviewed entry kept"
    assert why["auth.gone"].startswith("stale")
    assert _cat(repo)["auth"]["rev"] == "Términos"


def test_icu_apostrophe_before_placeholder_or_tag_is_rejected():
    assert ai_drafts.check_draft("in ''{status}' status", "em '{status}'", "pt")
    assert ai_drafts.check_draft("the <privacy>Policy</privacy>", "l'<privacy>Informativa</privacy>", "it")
    assert ai_drafts.check_draft("the <privacy>Policy</privacy>", "l’<privacy>Informativa</privacy>", "it") is None
    assert ai_drafts.check_draft("in ''{status}' status", "em ''{status}'", "pt") is None


def test_check_mode_writes_nothing(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_drafts.qp, "preview_block", lambda *a: None)
    repo = _repo(tmp_path)
    before = _cat(repo)
    assert ai_drafts.apply(_batch({"title": "¡Hola de nuevo!"}), "es-ES", check=True, repo=repo)["set"] == 1
    assert _cat(repo) == before


def test_extra_plural_categories_pass_but_placeholder_changes_still_fail():
    """§37: ru/pl add few/many branches; that repeats {n} and adds ICU keywords, neither is an error."""
    src = "{n, plural, one {# draft saved} other {# drafts saved}}"
    ru = "{n, plural, one {# черновик сохранён} few {# черновика сохранено} many {# черновиков сохранено} other {# черновика сохранено}}"
    assert ai_drafts.check_draft(src, ru, "ru") is None
    assert "signature" in ai_drafts.check_draft(src, "{n, plural, one {# черновик} other {# черновиков {x}}}", "ru")
    assert "signature" in ai_drafts.check_draft("Привет {name}".replace("Привет", "Hello"), "Привет", "ru")
    # a real stray English word is still caught
    assert "Latin" in ai_drafts.check_draft("{n, plural, one {# file} other {# files}}",
                                            "{n, plural, one {# файл} few {# файла} many {# файлов} other {# documents}}", "ru")
