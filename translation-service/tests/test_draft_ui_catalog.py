"""The UI-catalogue drafter must never send ICU syntax to a model or let model output corrupt it."""
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("duc", ROOT / "scripts" / "draft_ui_catalog.py")
duc = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(duc)


def test_every_en_us_message_round_trips():
    src = json.loads((ROOT.parent / "frontend" / "messages" / "en-US.json").read_text("utf-8"))
    for ns, msgs in src.items():
        if ns.startswith("_"):
            continue
        for key, text in duc.flatten(msgs).items():   # nested groups included
            parts = duc.split_icu(text)
            assert "".join(t for _, t in parts) == text, f"{ns}.{key}"
            for kind, t in parts:
                if kind == "t":
                    assert "{" not in t and "}" not in t, f"{ns}.{key}: ICU syntax in a text run: {t!r}"


def test_plural_branches_translated_syntax_kept():
    msg = "{count, plural, =0 {No currencies match} one {# currency matches} other {# currencies match}}"
    parts = duc.split_icu(msg)
    assert [t for k, t in parts if k == "t"] == ["No currencies match", " currency matches", " currencies match"]
    out = "".join(t if k == "p" else t.upper() for k, t in parts)
    assert out == "{count, plural, =0 {NO CURRENCIES MATCH} one {# CURRENCY MATCHES} other {# CURRENCIES MATCH}}"


def test_plural_inside_text_and_simple_args():
    msg = "{count, plural, one {# rate} other {# rates}} in force for {name}"
    parts = duc.split_icu(msg)
    assert [t for k, t in parts if k == "t"] == [" rate", " rates", " in force for "]
    assert ("p", "{name}") in parts


def test_hash_outside_plural_is_text():
    assert duc.split_icu("Tag #1 {x}") == [("t", "Tag #1 "), ("p", "{x}")]


def test_model_output_cannot_inject_icu():
    assert duc.icu_safe("l'{heure}") == "l\u2019heure"


def test_hallucinated_outputs_are_withheld():
    assert duc.suspicious(" of ", '2020年3月13日閲覧. ^ """. 日本将棋連盟.', "ja", fragment=True)
    assert duc.suspicious(" of ", "联合国日刊", "zh", fragment=True)       # real output: "UN Journal"
    assert duc.suspicious("English", "página 3", "es")                    # real output
    assert duc.suspicious("Hello", "Bonjour Bonjour Bonjour Bonjour Bonjour Bonjour", "fr")
    assert duc.suspicious("Detected: ", "पता चला: ___", "hi")
    assert duc.suspicious("Finance-approved official rate", "रद्द करें (C)", "hi")
    assert duc.suspicious("Code or name, e.g. INR or rupee", "कोड या नाम, उदाहरण के लिएR या rou", "hi")


def test_plausible_outputs_are_kept():
    assert duc.suspicious("To", "Vers", "fr") is None                      # a whole short label is fine
    assert duc.suspicious("Currency converter", "Convertisseur de devises", "fr") is None
    assert duc.suspicious("Loading…", "Chargement...", "fr") is None
    assert duc.suspicious("Code or name, e.g. INR or rupee", "Code ou nom, par ex. INR ou roupie", "fr") is None
    assert duc.suspicious("Currency converter", "货币换算器", "zh") is None
    assert duc.suspicious("Code or name, e.g. INR or rupee", "الرمز أو الاسم ، على سبيل المثال INR أو روبية", "ar") is None


def test_all_caps_runs_are_sent_in_sentence_case_and_acronyms_kept():
    assert duc.casing_plan("COST PER RESULT") == ("upper", "Cost per result")
    assert duc.casing_plan("LANDING PAGE CTR") == ("upper", "Landing page CTR")
    assert duc.casing_plan("CPM") == ("keep", "CPM")
    assert duc.casing_plan(" CTR / CPC ") == ("keep", " CTR / CPC ")
    assert duc.casing_plan("Cost per result") == ("as-is", "Cost per result")
    assert duc.casing_plan("Sign out from ALL devices?") == ("as-is", "Sign out from ALL devices?")
    assert "COÛT" == "coût".upper()  # Python upper-cases accents correctly


def test_rich_text_tags_are_never_sent_to_the_model():
    parts = duc.split_icu("Click <b>Save</b> or <link>open the calendar</link>.<br></br>Done")
    assert ("p", "<b>") in parts and ("p", "</b>") in parts and ("p", "<link>") in parts and ("p", "<br>") in parts
    sent = [t for k, t in parts if k == "t"]
    assert all("<" not in t and ">" not in t for t in sent)
    assert "".join(t for _, t in parts) == "Click <b>Save</b> or <link>open the calendar</link>.<br></br>Done"


# --- Global expansion (2026-12-25): language/script detection, protected names, audit ---------

def test_output_in_the_wrong_script_is_withheld():
    # Untranslated copy or wrong language for a non-Latin target.
    assert "not in the ru script" in duc.suspicious("Campaigns", "Campaigns", "ru")
    assert "not in the ko script" in duc.suspicious("Review queue", "Review queue", "ko")
    assert "not in the he script" in duc.suspicious("Settings", "Settings", "he")
    assert duc.suspicious("Campaigns", "Кампании", "ru") is None
    assert duc.suspicious("Settings", "הגדרות", "he") is None
    # Only acronyms / protected names to translate: an unchanged output is correct.
    assert duc.suspicious("CTR", "CTR", "ko") is None
    assert duc.suspicious("iPhone", "iPhone", "ja") is None


def test_protected_names_must_survive_verbatim():
    assert "protected term 'Meta'" in duc.suspicious("Fetching from Meta…", "Me gusta Cargando…", "es")
    assert "protected term 'Instagram'" in duc.suspicious("Instagram Stories", "内存故事", "zh")
    assert "protected term 'Facebook'" in duc.suspicious("Connect Facebook", "فيسبوك الاتصال", "ar")
    # Compounds and CJK adjacency keep the name: accepted.
    assert duc.suspicious("Facebook page", "Facebookpagina", "nl") is None
    assert duc.suspicious("Meta shows your ad", "Meta会展示你的广告", "zh") is None


def test_audit_withholds_bad_entries_and_never_rewrites(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("auc", ROOT / "scripts" / "audit_ui_catalogs.py")
    auc = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(auc)
    (tmp_path / "en-US.json").write_text(json.dumps({"ns": {
        "a": "Connect Facebook", "b": "Campaigns", "c": "Open Meta Business Suite", "d": "{count} campaigns"}}), "utf-8")
    (tmp_path / "he-IL.json").write_text(json.dumps({"_meta": {"status": "MACHINE_DRAFT_UNREVIEWED"}, "ns": {
        "a": "חבר את פייסבוק",          # transliterated brand -> withheld
        "b": "קמפיינים",                 # fine
        "c": "Meta פתח את Business Suite",  # starts with a Latin run in an RTL page -> withheld
        "d": "{count} קמפיינים"}}, ensure_ascii=False), "utf-8")
    monkeypatch.setattr(auc, "MESSAGES", tmp_path)
    found = auc.audit("he-IL", check_only=False)
    assert sorted(f["key"] for f in found) == ["ns.a", "ns.c"]
    cat = json.loads((tmp_path / "he-IL.json").read_text("utf-8"))
    assert cat["ns"] == {"b": "קמפיינים", "d": "{count} קמפיינים"}       # kept entries untouched
    reasons = [w["reason"] for w in cat["_meta"]["withheld_keys"]]
    assert all(r.startswith("withheld at automated audit ") for r in reasons)


def test_nested_message_groups_flatten_and_rebuild():
    nested = {"plans": {"pro": {"name": "Pro", "cta": "Upgrade"}}, "title": "Billing"}
    flat = duc.flatten(nested)
    assert flat == {"plans.pro.name": "Pro", "plans.pro.cta": "Upgrade", "title": "Billing"}
    assert duc.unflatten(flat) == nested


def test_list_values_are_never_drafted_and_audit_removes_joined_lists(tmp_path, monkeypatch):
    # A list read with t.raw() is not a message: the drafter must not flatten it into one string.
    assert duc.flatten({"types": ["Social Post", "Inbox Reply"], "title": "Audit"}) == {"title": "Audit"}
    spec = importlib.util.spec_from_file_location("auc", ROOT / "scripts" / "audit_ui_catalogs.py")
    auc = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(auc)
    (tmp_path / "en-US.json").write_text(json.dumps({"ns": {"types": ["Social Post", "Inbox Reply"], "title": "Audit"}}), "utf-8")
    (tmp_path / "de-DE.json").write_text(json.dumps({"ns": {
        "types": "Social PostInbox Antwort",   # an older drafter joined the list -> removed
        "title": "Prüfung", "gone": "Alt"}}, ensure_ascii=False), "utf-8")   # key not in en-US -> removed
    monkeypatch.setattr(auc, "MESSAGES", tmp_path)
    found = {f["key"]: f["reason"] for f in auc.audit("de-DE", check_only=False)}
    assert found == {"ns.types": "en-US value is not a text string (not translatable)", "ns.gone": "key not in en-US"}
    assert json.loads((tmp_path / "de-DE.json").read_text("utf-8"))["ns"] == {"title": "Prüfung"}


def test_rejected_draft_is_not_redrafted_with_the_same_model(tmp_path, monkeypatch):
    msgs = tmp_path / "frontend" / "messages"
    msgs.mkdir(parents=True)
    (msgs / "ko-KR.json").write_text(json.dumps({"_meta": {"status": "MACHINE_DRAFT_REJECTED", "rejected_model": "m-ko", "rejected_at": "2026-12-25"}}), "utf-8")
    monkeypatch.setattr(duc, "REPO", tmp_path)
    monkeypatch.setattr("sys.argv", ["draft", "--locale", "ko-KR", "--lang", "ko", "--model", "m-ko", "--only-missing"])
    import pytest
    with pytest.raises(SystemExit) as e:
        duc.main()
    assert "rejected at quality review" in str(e.value)


def test_spaced_ampersand_and_slash_are_kept_and_each_side_translated_alone():
    parts = duc.split_connectors(duc.split_icu("Users & Access"))
    assert parts == [("t", "Users"), ("p", " & "), ("t", "Access")]
    assert duc.split_connectors(duc.split_icu("SSO / SAML")) == [("t", "SSO"), ("p", " / "), ("t", "SAML")]
    # Unspaced forms are ordinary text.
    assert duc.split_connectors(duc.split_icu("Q&A and/or")) == [("t", "Q&A and/or")]
    # Placeholders are untouched.
    assert duc.split_connectors(duc.split_icu("{a} & {b}")) == [("p", "{a}"), ("p", " & "), ("p", "{b}")]


def test_one_word_repeated_is_withheld():
    assert duc.suspicious("Role Architecture", "भूमिका भूमिका भूमिका", "hi") == "one word repeated 3 times"
    assert duc.suspicious("Roles", "भूमिकाएँ", "hi") is None
    assert duc.repeated_word("a · b", "· ·") is None  # punctuation only
    assert duc.repeated_word("go go", "vas vas") is None  # source itself repeats


def _fake(table):
    cache = {}
    def run_batch(strings):
        for x in strings:
            cache.setdefault(x, table.get(x, x))
    return run_batch, cache


def test_whole_unit_masks_args_tags_and_names_and_restores_them():
    m, repl = duc.mask_unit(duc.split_icu("{used, number} of {limit, number} on ZoikoVertex"))
    assert m == "901 of 902 on 903"
    assert duc.restore("९०३ पर ९०२ में से ९०१", repl) == "ZoikoVertex पर {limit, number} में से {used, number}"
    assert duc.restore("901 of 901 902", repl) is None  # duplicated / missing token
    m, repl = duc.mask_unit(duc.split_icu("Enable it in <link>Billing & Usage</link> now"), connectors=True)
    assert m == "Enable it in 901 Billing 902 Usage 903 now"
    assert duc.restore("Aktivieren Sie es in 901 Abrechnung 902 Nutzung 903 jetzt", repl) == \
        "Aktivieren Sie es in <link>Abrechnung & Nutzung</link> jetzt"


def test_draft_messages_prefers_whole_unit_and_falls_back():
    run_batch, cache = _fake({
        "901 of 902 characters": "902 में से 901 अक्षर",
        "Users & Access": "उपयोक्ता पहुँच (L)",          # whole label fails the Latin check
        "Users 901 Access": "उपयोक्ता 901 पहुँच",          # connector-masked variant passes
        "901 item": "901 वस्तु", "901 items": "901 वस्तुएँ",
    })
    todo = [("a", "k1", "{used} of {limit} characters"), ("a", "k2", "Users & Access"),
            ("a", "k3", "{count, plural, one {# item} other {# items}}")]
    out = duc.draft_messages(todo, "hi", run_batch, cache)
    assert out[0] == ("{limit} में से {used} अक्षर", None)
    assert out[1] == ("उपयोक्ता & पहुँच", None)
    assert out[2] == ("{count, plural, one {# वस्तु} other {# वस्तुएँ}}", None)


def test_draft_messages_withholds_when_every_method_fails():
    run_batch, cache = _fake({"Prompt Governance": "सामान्य करें (S)", "Prompt governance": "सामान्य (S)"})
    (out, reason), = duc.draft_messages([("a", "k", "Prompt Governance")], "hi", run_batch, cache)
    assert reason and "Latin fragments" in reason


def test_sentence_case_variant_only_for_title_case_labels():
    assert duc.title_case("Review Queue") and not duc.title_case("Review queue") and not duc.title_case("Queue")
    m, _ = duc.mask_unit(duc.split_icu("Review Queue for API Keys"), sentence=True)
    assert m == "Review queue for 901 keys"  # API is a do-not-translate acronym: masked


def test_negation_must_survive():
    assert duc.negation_missing("Couldn't generate ad copy. Please try again.", "Por favor, tente novamente.", "pt")
    assert duc.negation_missing("Not available", "Översättningen finns tillgänglig på svenska", "sv")
    assert duc.negation_missing("Not available", "Nicht verfügbar", "de") is None
    assert duc.negation_missing("Could not reach Meta", "تعذّر الوصول إلى Meta", "ar") is None  # harakat ignored
    assert duc.negation_missing("Translation is not enabled.", "Çeviri etkin değildir.", "tr") is None
    assert duc.negation_missing("Agent cannot be certified until fixed", "Agent kann erst zertifiziert werden", "de") is None
    assert duc.negation_missing("Campaigns", "अभियान", "hi") is None  # no negation in the source


def test_script_number_character_and_placeholder_checks():
    assert duc.wrong_cyrillic("Никаких событий.", "uk") and duc.wrong_cyrillic("Жодних подій.", "uk") is None
    assert duc.foreign_script("Восстановить β", "ru") and duc.foreign_script("Kampanjer", "sv") is None
    assert duc.bad_characters("Save", "Sav\ufffd") and duc.bad_characters("Save", "\u202eحفظ")
    assert duc.numbers_missing("Resized to 256×256.", "PNG, JPG, of WebP")
    assert duc.numbers_missing("7 years minimum", "שבע שנים לכל הפחות.") is None
    assert duc.numbers_missing("Last 1,000 events", "Letzte 1.000 Ereignisse") is None
    assert duc.placeholder_signature("{n} of {m} <b>x</b>") == duc.placeholder_signature("<b>y</b> {m} — {n}")
    assert duc.placeholder_signature("{n} of {m}") != duc.placeholder_signature("{n} of {total}")


def test_glossary_do_not_translate_terms_are_masked():
    m, repl = duc.mask_unit(duc.split_icu("Prompt Governance for ZoikoVertex via SSO"))
    assert m == "901 Governance for 902 via 903"
    assert [v[0] for v in repl.values()] == ["Prompt", "ZoikoVertex", "SSO"]
    m, _ = duc.mask_unit(duc.split_icu("Threads max is 5 min"))
    assert m.startswith("901 ")


def test_forbidden_wrong_sense_renderings_are_withheld():
    assert "betrothal" in duc.forbidden_rendering("Inbox & Engagement", "इनबॉक्स और सगाई", "hi")
    assert duc.forbidden_rendering("Inbox & Engagement", "इनबॉक्स और सगाई", "de") is None


def test_plural_branch_with_short_word_is_not_a_bare_fragment():
    run_batch, cache = _fake({"901 key": "901 कुंजी", "901 keys": "901 कुंजियाँ"})
    (out, reason), = duc.draft_messages([("a", "k", "{count, plural, one {# key} other {# keys}}")], "hi", run_batch, cache)
    assert reason is None and out == "{count, plural, one {# कुंजी} other {# कुंजियाँ}}"


def test_meaningful_symbols_must_survive_but_decorative_arrows_may_go():
    assert duc.symbols_missing("1 {from} = {rate} {to}", "1 {from}  {rate} {to}")
    assert duc.symbols_missing("Up to 20% off", "حتى 20٪ خصم") is None
    assert duc.symbols_missing("Connect an account →", "Connecter un compte") is None
    assert duc.symbols_missing("Events Manager → Test Events", "Gestionnaire d’événements Test")
    assert duc.bad_characters("Connect →", "חבר חשבון □")


def test_dashes_and_middots_are_masked_like_connectors():
    m, repl = duc.mask_unit(duc.split_icu("Could not reach Meta — check your connection"), connectors=True)
    assert m == "Could not reach 901 902 check your connection"
    assert duc.restore("אין אפשרות ליצור קשר עם 901 902 בדוק את החיבור שלך", repl) == "אין אפשרות ליצור קשר עם Meta — בדוק את החיבור שלך"


def test_operators_are_masked_and_restored_with_their_spacing():
    m, repl = duc.mask_unit(duc.split_icu("Vertical video ≤ 3 minutes, 256×256"))
    assert m == "Vertical video 901 3 minutes, 256 902 256"
    assert duc.restore("Vidéo verticale 901 3 minutes, 256 902 256", repl) == "Vidéo verticale ≤ 3 minutes, 256×256"


def test_dangling_connector_is_withheld():
    assert duc.dangling_connector("Inbox & Engagement", "受信箱 &")
    assert duc.dangling_connector("Roles & Units", "& 个单位")
    assert duc.dangling_connector("Users & Access", "ユーザ & アクセス") is None


def test_placeholder_next_to_slash_is_not_dangling():
    assert duc.dangling_connector("Uploading {done}/{total}…", "{done}/{total} अपलोड कर रहा है...") is None


def test_hebrew_gershayim_is_not_a_stray_quote():
    suspicious = duc.suspicious
    assert suspicious("Total", 'סה"כ', "he") is None
    assert suspicious("Email Address", 'כתובת דוא"ל', "he") is None
    assert suspicious("Email Address", 'כתובת דוא" ל', "he") == "unexpected '\"'"   # broken: space after the mark
    assert suspicious("Total", 'Total "x"', "fr") is not None


def test_full_redraft_still_honours_local_review_withholds(tmp_path, monkeypatch):
    # Without --only-missing (a model switch re-drafts existing entries), keys withheld at local
    # review stay out unless --retry-reviewed asks for them.
    msgs = tmp_path / "frontend" / "messages"
    msgs.mkdir(parents=True)
    src = tmp_path / "en.json"
    src.write_text(json.dumps({"a": {"keep": "Open the report", "held": "Delete the report"}}), "utf-8")
    (msgs / "xx-XX.json").write_text(json.dumps({"_meta": {"status": "MACHINE_DRAFT_UNREVIEWED", "withheld_keys": [
        {"key": "a.held", "reason": "withheld at local review: meaning changed", "output": "X"}]},
        "a": {"keep": "old"}}), "utf-8")
    monkeypatch.setattr(duc, "REPO", tmp_path)
    monkeypatch.setattr(duc, "SRC", src)
    monkeypatch.setattr(duc, "translate", lambda url, tok, model, lang, chunk: ([f"T:{c}" for c in chunk], "r1"))
    monkeypatch.setenv("TS_INTERNAL_TOKEN", "t")
    dry = tmp_path / "dry.json"
    monkeypatch.setattr("sys.argv", ["draft", "--locale", "xx-XX", "--lang", "fr", "--model", "m", "--dry-run", str(dry)])
    duc.main()
    assert set(json.loads(dry.read_text("utf-8"))) == {"a.keep"}


def test_contextualize_selects_sense_by_key():
    import importlib.util, sys
    from pathlib import Path
    root = Path(__file__).resolve().parent.parent
    sys.path.insert(0, str(root / "scripts"))
    spec = importlib.util.spec_from_file_location("duc_ctx", root / "scripts" / "draft_ui_catalog.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    assert m.contextualize("agentPrompts.envProduction", "Production") == ("Production environment", "env-production")
    assert m.contextualize("analytics.severityCritical", "Critical") == ("Critical severity", "sev-critical")
    assert m.contextualize("accessUnitDetail.colActor", "Actor") == ("Performed by", "audit-actor")
    assert m.contextualize("nav.leads", "Leads") == ("Sales leads", "mkt-leads")
    assert m.contextualize("x.kill", "Kill switch:") == ("Emergency stop switch:", "ops-kill-switch")
    assert m.contextualize("x.y", "AGENTS") == ("AI AGENTS", "ai-agents")
    assert m.contextualize("govEvidence.hold", "HOLD") == ("LEGAL HOLD", "evid-legal-hold")
    assert m.contextualize("agentOps.hold", "Hold") == ("Put on hold", "ops-hold")
    # no key context -> unchanged; sentences and ICU messages are never rewritten
    assert m.contextualize("publish.title", "Production") == ("Production", None)
    assert m.contextualize("x.y", "Agents can run here") == ("Agents can run here", None)
    assert m.contextualize("x.y", "{n} Leads") == ("{n} Leads", None)
