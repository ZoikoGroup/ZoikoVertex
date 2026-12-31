#!/usr/bin/env python3
"""Automated audit of the machine-drafted UI catalogs (frontend/messages/*.json).

Re-checks every drafted entry against its en-US source with the drafting script's
hallucination checks that work on whole messages:
  * protected product/platform names must survive verbatim;
  * non-Latin targets must actually be written in their script (language detection);
  * no digits that are not in the source, and no source number missing;
  * identical placeholders, rich-text tags and plural selectors;
  * no replacement/control/private-use characters, no unexpected bidi controls;
  * no letters from a script other than Latin and the target's;
  * a negation in the source must have a counterpart in the output;
  * no single word repeated, no output far longer than the source.
A failing entry is MOVED to _meta.withheld_keys (reason prefixed
"withheld at automated audit <date>:"), so it falls back to English and is never re-drafted.
Nothing is rewritten or "repaired". Use --check to report without changing files.

Usage: python scripts/audit_ui_catalogs.py [--check] [locale ...]
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from draft_ui_catalog import (bad_characters, flatten, foreign_script, negation_missing, numbers_missing,  # noqa: E402
                              placeholder_signature, protected_missing, repeated_word, script_mismatch, split_icu, unflatten,
                              wrong_cyrillic, forbidden_rendering, symbols_missing,
                              dangling_connector)

MESSAGES = Path(__file__).resolve().parents[2] / "frontend" / "messages"


def text_only(msg: str) -> str:
    """The translatable text of an ICU message (placeholders and tags removed)."""
    try:
        return " ".join(t for k, t in split_icu(msg) if k == "t")
    except ValueError:
        return msg


RTL_LANGS = {"ar", "he", "ur"}
_STRONG = re.compile(r"[A-Za-z\u00c0-\u024f]|[\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]")


def latin_leading(msg: str) -> bool:
    """True when the first strong character users see is Latin: in an RTL page such a string is
    laid out left-to-right (first-strong bidi), so it is withheld rather than shown wrongly."""
    m = _STRONG.search(text_only(msg))
    return bool(m) and bool(re.match(r"[A-Za-z\u00c0-\u024f]", m.group(0)))


# Regional terminology (report §30): a variant catalogue must not use another region's vocabulary.
# Only unambiguous markers are listed (words with a different meaning in the target region, such
# as zh-Hant 程序 "procedure" or 文件 "document", are left to the reviewer). A hit is withheld
# (English fallback), never rewritten.
_REGIONAL_TERMS: dict[str, tuple[str, list[tuple[str, str]]]] = {
    "pt-PT": ("Not European Portuguese usage (Brazilian term or pre-AO90 spelling)", [
        (r"usuári[oa]s?", "utilizador"), (r"arquivos?", "ficheiro"), (r"telas?", "ecrã"),
        (r"celular(?:es)?", "telemóvel"), (r"equipes?", "equipa"), (r"registros?", "registo"),
        (r"contatos?", "contacto"), (r"vocês?", "(impersonal / o utilizador)"), (r"cadastr\w*", "registo"),
        (r"baix(?:ar|e|ou|ado)", "transferir"), (r"aplicativos?", "aplicação"), (r"planilhas?", "folha de cálculo"),
        (r"mouse", "rato"), (r"gerenci\w*", "gerir / gestão"), (r"salv(?:ar|e|o|ou|os|as|ando)", "guardar"),
        (r"delet\w*", "eliminar"), (r"ônibus", "autocarro"), (r"time", "equipa"),
        (r"monitorament\w*", "monitorização"), (r"faturament\w*", "faturação"),
        (r"gerenciador\w*", "gestor"), (r"postage\w*", "publicação"),
        # Pre-1990-Agreement spellings: Portugal applies the Orthographic Agreement (AO90).
        (r"direct[oa]s?", "direto/direta (AO90)"), (r"ac[çc][ãõ]\w*", "ação (AO90)"), (r"óptim\w*", "ótimo (AO90)"),
        (r"actua(?:l|lizar|lizad\w*|lização|lizações)", "atual (AO90)"), (r"objectiv\w*", "objetivo (AO90)"),
        (r"selec[çc]\w*", "seleção (AO90)"), (r"colec[çc]\w*", "coleção (AO90)"), (r"projecto\w*", "projeto (AO90)"),
        (r"efectiv\w*", "efetivo (AO90)"), (r"exact[oa]s?|exactamente", "exato/exata (AO90)"), (r"activ[oa]s?|activar\w*|activad\w*", "ativo (AO90)"),
    ]),
    "zh-Hant-TW": ("Mainland Chinese term in a Taiwan Traditional Chinese catalogue", [
        ("軟件", "軟體"), ("信息", "訊息/資訊"), ("網絡", "網路"), ("視頻", "影片/視訊"), ("默認", "預設"),
        ("服務器", "伺服器"), ("登錄", "登入"), ("鏈接", "連結"), ("設置", "設定"), ("菜單", "選單"),
        ("打印", "列印"), ("激活", "啟用"), ("屏幕", "螢幕"), ("質量", "品質"), ("營銷", "行銷"),
        ("視圖", "檢視"), ("搜索", "搜尋"), ("導出", "匯出"), ("導入", "匯入"), ("博客", "部落格"),
        ("短信", "簡訊"), ("模板", "範本"), ("運營", "營運"), ("互聯網", "網際網路"), ("內存", "記憶體"),
        ("二維碼", "QR 碼"), ("緩存", "快取"), ("字段", "欄位"), ("接口", "介面"), ("文檔", "文件"),
        ("粘貼", "貼上"), ("賬", "帳"), ("刷新", "重新整理"), ("面包", "麵包"), ("附注", "附註"), ("于", "於"), ("后(?<!皇后)", "後"), ("數據庫", "資料庫"), ("數據", "資料"), ("用戶", "使用者"),
    ]),
}
# Simplified-only characters (each has a distinct Traditional form) for zh-Hant catalogues.
_SIMPLIFIED_ONLY = set("们这说时对为会来个国发与门问关开动认设计应务业质广营页选编辑删户账号码网络数统报视频图"
                       "间实现过还进时机经总样东么头没给让认识请转换区线组织详细类别项价预览载传输览订阅额费单")


_SIMPLIFIED_FILE = Path(__file__).resolve().parent / "data" / "simplified_only.txt"
if _SIMPLIFIED_FILE.exists():  # 3,804 characters derived from OpenCC (Apache-2.0); see the file header
    _SIMPLIFIED_ONLY = set("".join(l.strip() for l in _SIMPLIFIED_FILE.read_text("utf-8").splitlines()
                                   if l.strip() and not l.startswith("#")))
_TW_VARIANTS = Path(__file__).resolve().parent / "data" / "opencc" / "TWVariants.txt"
if _TW_VARIANTS.exists():  # Taiwan standard forms (群, 床, 為, ...) are never "Simplified-only"
    _SIMPLIFIED_ONLY -= {l.split("\t", 1)[1].split(" ")[0] for l in _TW_VARIANTS.read_text("utf-8").splitlines() if "\t" in l}


def regional_term(locale: str, out: str) -> str | None:
    rule = _REGIONAL_TERMS.get(locale)
    if locale.startswith("zh-Hant"):
        hit = sorted({c for c in out if c in _SIMPLIFIED_ONLY})
        if hit:
            return f"Simplified Chinese character(s) {''.join(hit)} in a Traditional Chinese catalogue"
    if not rule:
        return None
    label, terms = rule
    if locale == "pt-PT":
        # Brazilian progressive: "Carregando…", "está processando" (European: "A carregar…", "está a processar").
        m = (re.match(r"\s*([A-ZÀ-Ú][a-zà-ú]+[aei]ndo)\b", out)
             or re.match(r"\s*([a-zà-ú]+[aei]ndo)\b(?=\s*(?:\.\.\.|…))", out)
             or re.search(r"\b(?:est(?:á|ão|amos|ou|ava|avam)|fic(?:a|am))\s+([a-zà-ú]+[aei]ndo)\b", out, re.I))
        if m and m.group(1).lower() not in {"quando", "comando", "comandos", "mando", "segundo", "mundo", "fundo", "brando"}:
            return f"{label}: progressive gerund '{m.group(1)}' (European form: a + infinitive)"
    for pat, want in terms:
        rx = pat if locale.startswith("zh") else rf"(?<![\w-])(?:{pat})(?![\w-])"
        m = re.search(rx, out, 0 if locale.startswith("zh") else re.I)
        if m:
            return f"{label}: '{m.group(0)}' (regional form: {want})"
    return None


_CLAUSE_PUNCT = re.compile(r"[\u2014\u2013\u2015.,;:!?\u3002\u3001\uff0c\uff1b\uff1a\uff01\uff1f\u061f\u060c\u061b\u0964]|(?:^|\s)-(?=\s|$)")


def dash_lost(src: str, out: str) -> str | None:
    """The source em dash separates two clauses; most OPUS-MT models cannot read it (<unk>) and run
    the clauses together. Kept when the output has at least as many clause-separating marks (dash,
    comma, full stop, colon, CJK/Arabic/Devanagari equivalents) as the source."""
    if "\u2014" not in src:
        return None
    s_txt, o_txt = text_only(src), text_only(out)
    if re.search(r"[\u2014\u2013\u2015]|(?:^|\s)-(?=\s|$)", o_txt):
        return None
    if len(_CLAUSE_PUNCT.findall(o_txt)) < len(_CLAUSE_PUNCT.findall(s_txt)):
        return "em dash lost: the two clauses run together (model cannot read U+2014)"
    return None


# Accented letters some OPUS-MT target vocabularies lack as capitals (<unk>, then deleted on decode).
_INITIAL_CANDIDATES = "àâãäèêëíìîïóòôõöúùûüçñœæáé"


def dropped_initial(out: str, words: dict[str, int]) -> str | None:
    """'Última' -> 'ltima', 'Âge' -> 'ge': a word where a capital is expected that only becomes a word of
    this catalogue with an accented letter in front, and is not a word of the catalogue on its own."""
    for m in re.finditer(r"(?:^|[.!?:]\s+|\s[\u2014\u2013]\s)([a-zà-ÿ][^\W\d_]*)", out):
        w = m.group(1)
        if len(w) < 2 or words.get(w.lower(), 0) > words.get(f"\x00{w.lower()}", 0):
            continue
        fixed = [c + w for c in _INITIAL_CANDIDATES if words.get((c + w).lower())]
        if fixed:
            return f"initial letter dropped: '{w}' (probably '{fixed[0][0].upper()}{fixed[0][1:]}'; the model cannot emit that capital)"
    return None


_EN_FUNCTION = {"the", "and", "your", "with", "for", "of", "you", "this", "are", "will", "from", "have",
                "not", "can", "is", "was", "were", "been", "has", "that", "which", "when", "into", "our"}


def untranslated_copy(src: str, out: str, lang: str) -> str | None:
    """The model returned (most of) the English source instead of translating it. Back-translation QE
    scores such a copy as near-perfect (report §30: ms-MY median 84.9 while 29 of 30 sampled entries
    were not Malay), so it is caught here: at least 3 words, 80 % of them copied from the source, and
    at least one English function word among them."""
    if lang == "en":
        return None
    s_words = {w.lower() for w in re.findall(r"[A-Za-z]{2,}", src)}
    o_words = [w.lower() for w in re.findall(r"[^\W\d_]{2,}", out)]
    if len(o_words) < 3:
        return None
    copied = [w for w in o_words if w in s_words]
    if len(copied) >= 0.8 * len(o_words) and _EN_FUNCTION & set(copied):
        return "untranslated: the output is (mostly) the English source text"
    return None


def raw_leaves(msgs: dict, pre: str = "") -> set[str]:
    """Dotted paths of every non-dict value, strings or not."""
    out: set[str] = set()
    for k, v in msgs.items():
        if isinstance(v, dict):
            out |= raw_leaves(v, f"{pre}{k}.")
        else:
            out.add(f"{pre}{k}")
    return out


def audit(locale: str, check_only: bool) -> list[dict]:
    path = MESSAGES / f"{locale}.json"
    cat = json.loads(path.read_text("utf-8"))
    lang = locale.split("-")[0]
    src = json.loads((MESSAGES / "en-US.json").read_text("utf-8"))
    found: list[dict] = []
    # Word frequencies of the catalogue: a word counts as "known on its own" when it also occurs
    # somewhere other than at a capital-expected position (stored under a \x00 prefix).
    words: dict[str, int] = {}
    for ns0, nested0 in cat.items():
        if ns0.startswith("_") or not isinstance(nested0, dict):
            continue
        for v0 in flatten(nested0).values():
            if not isinstance(v0, str):
                continue
            starts = {mm.start(1) for mm in re.finditer(r"(?:^|[.!?:]\s+|\s[\u2014\u2013]\s)([^\W\d_]+)", v0)}
            for mm in re.finditer(r"[^\W\d_]+", v0):
                lw = mm.group(0).lower()
                words[lw] = words.get(lw, 0) + 1
                if mm.start() in starts:
                    words[f"\x00{lw}"] = words.get(f"\x00{lw}", 0) + 1
    for ns, nested in list(cat.items()):
        if ns.startswith("_") or not isinstance(nested, dict):
            continue
        msgs = flatten(nested)
        src_flat = flatten(src.get(ns, {}))
        src_raw = raw_leaves(src.get(ns, {}))
        changed = False
        for key, out in list(msgs.items()):
            source = src_flat.get(key)
            if source is None:
                # Not a translatable en-US string: a list/number value (e.g. read with t.raw)
                # that an older drafter flattened into one string, or a key en-US no longer has.
                reason = ("en-US value is not a text string (not translatable)" if key in src_raw
                          else "key not in en-US")
                found.append({"key": f"{ns}.{key}", "reason": reason, "output": out})
                if not check_only:
                    del msgs[key]
                    changed = True
                continue
            s, o = text_only(source), text_only(out)
            reason = protected_missing(s, o) or script_mismatch(s, o, lang) or next(
                (r for k, t in split_icu(out, True) if k == "t" and (r := repeated_word(s, t))), None)
            if not reason and set(re.findall(r"\d+", o)) - set(re.findall(r"\d+", s)):
                reason = "digits not in the source"
            if not reason and placeholder_signature(source) != placeholder_signature(out):
                reason = "placeholders, rich-text tags or plural selectors differ from the source"
            if not reason:
                reason = (bad_characters(source, out) or foreign_script(o, lang) or wrong_cyrillic(o, lang)
                          or forbidden_rendering(s, o, lang) or symbols_missing(s, o) or dangling_connector(source, out)
                          or numbers_missing(s, o)
                          or negation_missing(s, o, lang))
            if not reason:
                reason = untranslated_copy(s, o, lang)
            if not reason and len(o) > 3 * len(s) + 15:
                reason = "output far longer than the source"
            if not reason:
                reason = regional_term(locale, o) or dash_lost(source, out) or dropped_initial(o, words)
            if not reason and lang in RTL_LANGS and latin_leading(out):
                reason = "starts with a Latin run (would be laid out left-to-right in an RTL page)"
            if reason:
                found.append({"key": f"{ns}.{key}", "reason": reason, "output": out})
                if not check_only:
                    del msgs[key]
                    changed = True
        if changed:
            cat[ns] = unflatten(msgs)
    if found and not check_only:
        today = dt.date.today().isoformat()
        meta = cat.setdefault("_meta", {})
        meta.setdefault("withheld_keys", []).extend(
            {**f, "reason": f"withheld at automated audit {today}: {f['reason']}"} for f in found)
        path.write_text(json.dumps(cat, ensure_ascii=False, indent=2) + "\n", "utf-8")
    return found


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    check_only = "--check" in sys.argv
    locales = args or sorted(p.stem for p in MESSAGES.glob("*.json") if p.stem not in ("en-US",))
    total = 0
    for loc in locales:
        found = audit(loc, check_only)
        total += len(found)
        print(f"{loc}: {len(found)} entr{'y' if len(found) == 1 else 'ies'} {'would be ' if check_only else ''}withheld")
        for f in found[:6]:
            print(f"   {f['key']}: {f['reason']} -> {f['output'][:70]!r}")
    print(f"total: {total}")


if __name__ == "__main__":
    main()
