#!/usr/bin/env python3
"""Machine-draft a UI message catalog from frontend/messages/en-US.json using
the local translation service. The output is a DRAFT: it is written with
_meta.status = MACHINE_DRAFT_UNREVIEWED and the locale stays disabled for
users until a qualified reviewer approves it (frontend/src/i18n/locales.ts).

ICU placeholders such as {count, number} or {model} are never sent to the
model: each message is split into text runs and placeholders, only the text
runs are translated, and the placeholders are re-inserted verbatim.

Usage:
  TS_INTERNAL_TOKEN=... python scripts/draft_ui_catalog.py --locale ar-SA --lang ar --model opus-mt-en-ar
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import quality_policy as qp  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
SRC = REPO / "frontend" / "messages" / "en-US.json"
ICU_COMPLEX = re.compile(r"\s*[\w.]+\s*,\s*(plural|select|selectordinal)\s*,")
SELECTOR = re.compile(r"\s*(=?[\w-]+)\s*")
TAG = re.compile(r"</?[A-Za-z][\w-]*>")


def _match_brace(s: str, i: int) -> int:
    """Index of the '}' closing the '{' at s[i]."""
    depth = 0
    for j in range(i, len(s)):
        if s[j] == "{":
            depth += 1
        elif s[j] == "}":
            depth -= 1
            if depth == 0:
                return j
    raise ValueError(f"unbalanced braces in {s!r}")


def split_icu(s: str, in_plural: bool = False) -> list[tuple[str, str]]:
    """Split an ICU message into ("t", text) runs to translate and ("p", literal) parts
    that must survive verbatim: simple arguments, plural/select syntax and the '#'
    number sign. Plural/select branch bodies are translated, their syntax is not."""
    parts: list[tuple[str, str]] = []
    buf = ""
    i = 0
    while i < len(s):
        c = s[i]
        if c == "{":
            if buf:
                parts.append(("t", buf))
                buf = ""
            j = _match_brace(s, i)
            inner = s[i + 1:j]
            head = ICU_COMPLEX.match(inner)
            if not head:
                parts.append(("p", s[i:j + 1]))
            else:
                plural = head.group(1) != "select"
                parts.append(("p", "{" + inner[:head.end()]))
                k = head.end()
                while k < len(inner):
                    sel = SELECTOR.match(inner, k)
                    if not sel or sel.end() >= len(inner) or inner[sel.end()] != "{":
                        parts.append(("p", inner[k:]))  # trailing whitespace
                        break
                    b = sel.end()
                    e = _match_brace(inner, b)
                    parts.append(("p", inner[k:b + 1]))
                    parts.extend(split_icu(inner[b + 1:e], plural))
                    parts.append(("p", "}"))
                    k = e + 1
                parts.append(("p", "}"))
            i = j + 1
        elif c == "<" and TAG.match(s, i):
            # next-intl rich-text tags (<b>, </b>, <link>, <br></br>) are markup, never sent to a model.
            if buf:
                parts.append(("t", buf))
                buf = ""
            m = TAG.match(s, i)
            parts.append(("p", m.group(0)))
            i = m.end()
        elif c == "#" and in_plural:
            if buf:
                parts.append(("t", buf))
                buf = ""
            parts.append(("p", "#"))
            i += 1
        else:
            buf += c
            i += 1
    if buf:
        parts.append(("t", buf))
    return parts


CONNECTOR = re.compile(r"(\s+(?:&|/|—|–|·)\s+)")


def split_connectors(parts: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Split text runs on spaced ' & ' and ' / ' so each side is translated alone and the
    connector is kept verbatim. Small MT models mistranslate short labels around '&'
    ("Users & Access" came back with stray Latin letters); 'Q&A' and 'and/or' are untouched."""
    out: list[tuple[str, str]] = []
    for kind, t in parts:
        if kind != "t":
            out.append((kind, t))
            continue
        for i, piece in enumerate(CONNECTOR.split(t)):
            if piece:
                out.append(("p" if i % 2 else "t", piece))
    return out


def icu_safe(text: str) -> str:
    """Model output must not inject ICU syntax: drop braces, and use the typographic
    apostrophe (an ASCII ' before '{' or '#' would start an ICU quoted literal)."""
    return text.replace("{", "").replace("}", "").replace("'", "\u2019")


NON_LATIN_TARGETS = {"ar", "hi", "ja", "zh", "ru", "uk", "ko", "he", "bn", "ur", "th"}
_LATIN_WORD = re.compile(r"[A-Za-z]+")

# Expected writing system per non-Latin target (language/script detection). An output with no
# letter in the target script is an untranslated copy or the wrong language: withheld.
TARGET_SCRIPT = {
    "ar": re.compile(r"[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]"),
    "he": re.compile(r"[\u0590-\u05ff]"),
    "hi": re.compile(r"[\u0900-\u097f]"),
    "bn": re.compile(r"[\u0980-\u09ff]"),
    "ur": re.compile(r"[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff]"),
    "th": re.compile(r"[\u0e00-\u0e7f]"),
    "ru": re.compile(r"[\u0400-\u04ff]"),
    "uk": re.compile(r"[\u0400-\u04ff]"),
    "ko": re.compile(r"[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]"),
    "ja": re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]"),
    "zh": re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]"),
}

# Product, platform and provider names: must survive verbatim (never translated or transliterated).
GLOSSARY = json.loads((Path(__file__).resolve().parents[1] / "glossary" / "glossary.json").read_text("utf-8"))
_DNT = GLOSSARY["do_not_translate"]
# Brand/product/platform names: must survive verbatim (checked by the drafter AND the audit).
PROTECTED_TERMS = tuple(_DNT["product_names"]["terms"] + _DNT["third_party_names"]["terms"])
# Everything the drafter masks so the model never sees it: names, acronyms, AI loanwords.
DNT_TERMS = tuple(sorted(set(PROTECTED_TERMS + tuple(_DNT["acronyms"]["terms"]) + tuple(_DNT["ai_terms"]["terms"])),
                         key=len, reverse=True))


def protected_missing(src: str, out: str) -> str | None:
    for term in PROTECTED_TERMS:
        # A name in the source is a whole word; in the output it may start a compound
        # ("Facebookpagina", "Metas") or touch CJK text ("Meta会"), but must not be changed.
        if re.search(rf"(?<![A-Za-z]){term}(?![A-Za-z])", src) and not re.search(rf"(?<![A-Za-z]){term}", out):
            return f"protected term {term!r} altered or missing"
    return None


def script_mismatch(src: str, out: str, lang: str) -> str | None:
    pat = TARGET_SCRIPT.get(lang)
    if not pat:
        return None
    # Letters that need translating: drop protected terms and acronyms first.
    rest = src
    for term in PROTECTED_TERMS:
        rest = re.sub(rf"(?<![A-Za-z]){term}(?![A-Za-z])", "", rest)
    words = [w for w in _LATIN_WORD.findall(rest) if w not in ACRONYMS]
    if sum(len(w) for w in words) >= 3 and not pat.search(out):
        return f"output is not in the {lang} script (untranslated or wrong language)"
    return None


def repeated_word(src: str, out: str) -> str | None:
    """A model stuck in a loop repeats one word ("Role Architecture" -> "भूमिका भूमिका भूमिका").
    Flags an output made of a single word repeated 2+ times when the source is not."""
    ow, sw = out.split(), src.split()
    if len(ow) >= 2 and len(set(ow)) == 1 and any(c.isalpha() for c in ow[0]) and not (len(sw) >= 2 and len(set(sw)) == 1):
        return f"one word repeated {len(ow)} times"
    return None

# --- Additional meaning / integrity checks (2026-12-26) ------------------------------------------
_SRC_NEG = re.compile(r"\b(not|no|never|cannot|can't|don't|doesn't|isn't|aren't|won't|wasn't|weren't|hasn't|haven't|"
                      r"didn't|couldn't|shouldn't|mustn't|without|none|nothing|nobody|neither|nor|unable)\b", re.I)
# Function words / affixes that express negation. Matching is lenient on purpose: the check only
# asks "is there ANY negation in the output", so a false alarm needs a negation-free output.
NEGATION = {
    "de": r"\b(erst|nicht|kein\w*|nie|niemals|ohne|nichts|weder|nein)\b|\bun(gültig|möglich|bekannt|verfügbar|zulässig|vollständig|bestätigt|gelesen|bezahlt|verbunden|terbrochen|berechtigt)",
    "fr": r"\b(néant|incapable|ne|n|pas|aucun\w*|jamais|sans|rien|personne|ni|non)\b|\b(in(valide|disponible|connu|acti|correct|complet|autoris|accessible|trouvable)|impossible|désactiv)",
    "es": r"\b(incapaz|no|nunca|sin|ningun\w*|ningún|nada|nadie|ni|jamás)\b|\b(in(válid|disponible|correct|activ|complet|accesible)|imposible|des(conocid|activad|conectad))",
    "pt": r"\b(incapaz|não|nunca|sem|nenhum\w*|nada|ninguém|nem)\b|\b(in(válid|disponível|corret|ativ|complet|acessível)|impossível|des(conhecid|ativad|conectad))",
    "it": r"\b(incapace|non|mai|senza|nessun\w*|niente|nulla|né|no)\b|\b(in(valid|disponibil|corrett|attiv|complet|accessibil)|impossibil|disattiv)",
    "nl": r"\b(niet|geen|nooit|zonder|niets|niemand|noch|nee)\b|\bon(geldig|bekend|beschikbaar|mogelijk|voltooid|juist|bevestigd|gelezen|betaald)",
    "sv": r"\b(inte|ej|ingen|inget|inga|aldrig|utan|ingenting|varken|nej)\b|\bo(giltig|möjlig|känd|tillgänglig|bekräftad|läst|betald|kopplad|aktiv)",
    "tr": r"\b(değil\w*|yok\w*|hiç\w*|asla|hayır|olmadan|\w+m[ae]d[ae]n)\b|\w*(m[ae]z|m[ae]d[ıiuü]|m[ae]y|m[ıiuü]yor|m[ae]m|s[ıiuü]z|m[ae]k\s+için\s+değil)\w*",
    "id": r"\b(nihil|kosong|tidak|tak|bukan|belum|tanpa|jangan|tiada|gagal)\b",
    "ru": r"(?<![а-яё])(не\w*|нет|ни\w*|никогда|без\w*|отсутств\w*)",
    "uk": r"(?<![а-яіїєґ])(не\w*|ні\w*|немає|ніколи|без\w*|жодн\w*|відсутн\w*)",
    "hi": r"(अक्षम|बगैर|बग़ैर|नहीं|न |मत|बिना|रहित|अमान्य|अनुपलब्ध|असंभव|अज्ञात|अपूर्ण|अवैध|असफल|अनधिकृत|असमर्थ|निष्क्रिय|विफल)",
    "ar": r"(أبدا|ابدا|لا|لم|لن|ليس|ليست|غير|بدون|دون|عدم|تعذر|يتعذر|لست|فشل)",
    "he": r"(לעולם|אסור|אי |שום|לא|אין|אל |בלי|ללא|אף|מעולם|אינ|נכשל)",
    "ja": r"(いいえ|まだ|ない|なく|ません|ず|無|不|未|非|なし|できな|禁止|失敗)",
    "zh": r"(不|没|沒|无|無|未|非|别|勿|否|失败|失敗)",
    # 30-locale catalogue (2026-12-26). Lenient on purpose, as above.
    "pl": r"\b(nie\w*|bez|brak\w*|żaden\w*|żadn\w*|nigdy|nic\w*|ani)\b|\bnie",
    "vi": r"(không|chưa|chẳng|đừng|chớ|thất bại|vô hiệu)",
    "ms": r"\b(tidak|tak|bukan|belum|tanpa|jangan|tiada|gagal|nyah\w*)\b",
    "fil": r"\b(hindi|wala\w*|huwag|bigo|nabigo|di)\b",
    "sw": r"\b(si|sio|siyo|bila|hakuna|kamwe|ha\w+|hu\w+|imeshindwa|ilishindwa)\b",
    "bn": r"(না|নয়|নেই|নি|বিনা|ছাড়া|অক্ষম|অবৈধ|অজানা|ব্যর্থ|অনুপলব্ধ|কখনো)",
    "ur": r"(نہیں|نہ|مت|بغیر|بنا|ناکام|غیر|کبھی|نا)",
    "th": r"(ไม่|ห้าม|ไร้|ปราศจาก|ล้มเหลว|มิ)",
    "ko": r"(않|안 |못|없|아니|불|비|미|무|실패|금지)",
}


_MARKS = re.compile("[\u064b-\u065f\u0670\u0591-\u05c7]")  # Arabic harakat, Hebrew niqqud/cantillation


def negation_missing(src: str, out: str, lang: str) -> str | None:
    pat = NEGATION.get(lang)
    if pat and _SRC_NEG.search(src) and not re.search(pat, _MARKS.sub("", out), re.I):
        return f"negation in the source ({_SRC_NEG.search(src).group(0)!r}) has no counterpart in the output"
    return None


_SCRIPTS_OK = {"ar": ("ARABIC",), "he": ("HEBREW",), "hi": ("DEVANAGARI",), "ru": ("CYRILLIC",), "uk": ("CYRILLIC",),
               "ja": ("CJK", "HIRAGANA", "KATAKANA", "FULLWIDTH", "HALFWIDTH", "IDEOGRAPHIC"), "zh": ("CJK", "FULLWIDTH", "IDEOGRAPHIC"),
               "bn": ("BENGALI",), "ur": ("ARABIC",), "th": ("THAI",), "ko": ("HANGUL", "FULLWIDTH")}


def foreign_script(out: str, lang: str) -> str | None:
    """Letters from a script that is neither Latin nor the target's (e.g. Cyrillic inside Hindi)."""
    import unicodedata  # noqa: PLC0415
    ok = ("LATIN",) + _SCRIPTS_OK.get(lang, ())
    for ch in out:
        if ch.isalpha():
            name = unicodedata.name(ch, "")
            if name and not name.startswith(ok):
                return f"letter from an unexpected script: {ch!r} ({name.split(' ')[0].lower()})"
    return None


FORBIDDEN = GLOSSARY.get("forbidden_renderings", {}).get("entries", [])
CONTEXT_RULES = GLOSSARY.get("context_senses", {}).get("rules", [])


def contextualize(fk: str, text: str) -> tuple[str, str | None]:
    """Context-aware drafting (report 31): an ambiguous short label whose key selects a sense is sent
    to the model in explicit form ("Production" under an env key -> "Production environment").
    Returns (text to translate, rule id or None). The English UI string itself is never changed."""
    core = re.sub(r"[\s.:!?…]+$", "", text.strip())
    if not core or "{" in core:
        return text, None
    key = fk.split(".", 1)[-1]
    for r in CONTEXT_RULES:
        if not re.fullmatch(r["source_regex"], core, re.I):
            continue
        if r.get("key_regex") and not re.search(r["key_regex"], key):
            continue
        if r.get("ns_regex") and not re.search(r["ns_regex"], fk.split(".", 1)[0]):
            continue
        mt = r["mt_source"].upper() if core.isupper() and len(core) > 1 else r["mt_source"]
        return text.replace(core, mt, 1), r["id"]
    return text, None




def forbidden_rendering(src: str, out: str, lang: str) -> str | None:
    """A rendering the glossary records as the wrong sense of a term (e.g. Hindi सगाई = betrothal for
    'Engagement')."""
    for f in FORBIDDEN:
        if f.get("unless_source_contains") and f["unless_source_contains"].lower() in src.lower():
            continue
        if f["lang"] != lang:
            continue
        term_rx = f.get("term_pattern") or rf"\b{re.escape(f['term'])}"
        if not re.search(term_rx, src, re.I):
            continue
        hit = re.search(f["pattern"], out, re.I) if f.get("pattern") else (f["rendering"] if f["rendering"] in out else None)
        if hit:
            shown = hit.group(0) if hasattr(hit, "group") else hit
            return f"'{f['term']}' rendered as {shown!r}, which means {f['actual_meaning']}"
    return None


_SYMBOLS = "=%×→←≥≤±"
_SYMBOL_EQUIV = {"%": ("%", "٪", "％", "百分", "パーセント")}


def symbols_missing(src: str, out: str) -> str | None:
    """Operators and arrows carry meaning ("1 USD = 0.92 EUR", "A → B", "≥ 95%")."""
    lost = []
    for c in _SYMBOLS:
        if c not in src or any(e in out for e in _SYMBOL_EQUIV.get(c, (c,))):
            continue
        # A leading/trailing arrow is decoration ("Connect an account →"); between words it is a path.
        if c in "→←" and not re.search(rf"\w\W*{c}\W*\w", src):
            continue
        lost.append(c)
    return f"symbol(s) missing from the output: {' '.join(lost)}" if lost else None


def dangling_connector(src: str, out: str) -> str | None:
    """'Inbox & Engagement' -> '受信箱 &': one side of a connector came back empty."""
    def ends(x: str) -> bool:
        x = x.strip()
        return bool(re.match(r"^[&/·]", x) or re.search(r"[&/·]$", x))
    if ends(out) and not ends(src):
        return "a connector (& / ·) is left dangling: one side of it was lost"
    return None


def wrong_cyrillic(out: str, lang: str) -> str | None:
    """Russian text in a Ukrainian catalogue (or the reverse): both are Cyrillic, so the script
    check cannot see it. Letters unique to each language decide."""
    if lang == "uk" and re.search("[ыэъё]", out, re.I):
        return "Russian letters (ы/э/ъ/ё) in Ukrainian text"
    if lang == "ru" and re.search("[іїєґ]", out, re.I):
        return "Ukrainian letters (і/ї/є/ґ) in Russian text"
    return None


_BAD_CHARS = re.compile("[\ufffd\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b\ue000-\uf8ff]")
_BOXES = re.compile("[\u25a0-\u25ff\u2b1b\u2b1c]")  # □ ▪ ■ ◆ (Geometric Shapes): stand-ins for lost symbols or model noise (◆ in the rejected ms-MY draft, report §30)
_BIDI = re.compile("[\u200e\u200f\u202a-\u202e\u2066-\u2069]")


def bad_characters(src: str, out: str) -> str | None:
    m = _BAD_CHARS.search(out)
    if m:
        return f"unexpected character U+{ord(m.group(0)):04X}"
    if _BOXES.search(out) and not _BOXES.search(src):
        return f"box character {_BOXES.search(out).group(0)!r} in place of a symbol"
    if _BIDI.search(out) and not _BIDI.search(src):
        return "unexpected bidi control character (breaks RTL layout)"
    return None


def numbers_missing(src: str, out: str) -> str | None:
    """A number of the source must appear in the output. Small counts (1-10, 100, 1000) may be
    written as words or as a grammatical dual (Hebrew "שני משתמשים", Arabic "حرفين"), so only
    other numbers are required. Thousands separators are ignored ("1,000" == "1000")."""
    def nums(x: str) -> set[str]:
        x = re.sub(r"(?<=\d)[,.\u00a0\u202f\u066c](?=\d{3}\b)", "", ascii_digits(x))
        return set(re.findall(r"\d+", x))
    lost = {n for n in nums(src) - nums(out) if n not in {str(i) for i in range(1, 11)} | {"100", "1000"}}
    return f"numbers missing from the output: {sorted(lost)[:3]}" if lost else None


def placeholder_signature(msg: str) -> tuple:
    """Argument names, rich-text tags and plural/select selectors of an ICU message."""
    try:
        parts = split_icu(msg)
    except ValueError:
        return ("unparseable",)
    names, tags = [], []
    for k, t in parts:
        if k != "p":
            continue
        if TAG.fullmatch(t):
            tags.append(t)
        elif t.startswith("{"):
            names.append(re.match(r"\{\s*([\w.]+)", t).group(1))
    return tuple(sorted(names)), tuple(sorted(tags))


def suspicious(src: str, out: str, lang: str, fragment: bool = False) -> str | None:
    """Reason a machine output looks hallucinated or corrupted, else None. Such outputs are
    withheld (the key falls back to en-US) and listed for the reviewer; never "repaired"."""
    src, out = src.strip(), out.strip()
    if not out:
        return "empty output"
    if fragment and re.fullmatch(r"[A-Za-z]{1,3}", src):
        # e.g. the " of " in "{used} of {limit}": translated without context, models invent text.
        return f"fragment {src!r} is too short to translate without context"
    if set(re.findall(r"\d+", out)) - set(re.findall(r"\d+", src)):
        return "digits not in the source"
    # Hebrew writes abbreviations with gershayim, typed as '"' between letters (סה"כ total, דוא"ל email):
    # that is correct spelling, not a stray quote. A quote with a space next to it is still rejected.
    checked = re.sub(r'(?<=[\u05D0-\u05EA])["\u05F4](?=[\u05D0-\u05EA])', "", out) if lang == "he" else out
    for marker in ("^", '"', "_", "[", "]", "<", ">", "|", "\\", "http", "www."):
        if marker in checked and marker not in src:
            return f"unexpected {marker!r}"
    if re.search(r"\.{4,}", out) or (re.search(r"\.{2,}", out) and not re.search(r"\.\.|\u2026", src)):
        return "stray dots"
    if len(out) > 3 * len(src) + 15:
        return "output far longer than the source"
    for check in (protected_missing(src, out), script_mismatch(src, out, lang), repeated_word(src, out),
                  bad_characters(src, out), foreign_script(out, lang), wrong_cyrillic(out, lang),
                  forbidden_rendering(src, out, lang), symbols_missing(src, out),
                  negation_missing(src, out, lang),
                  numbers_missing(src, out)):
        if check:
            return check
    if lang in NON_LATIN_TARGETS:
        src_words = {w.lower() for w in _LATIN_WORD.findall(src)}
        # ICU plural categories a target language adds (ru/pl/uk 'few'/'many', ar 'zero'/'two') are syntax, not text.
        icu_kw = re.sub(r"\b(?:zero|one|two|few|many|other)\b(?=\s*\{)", " ", out)
        stray = [w for w in _LATIN_WORD.findall(icu_kw) if w.lower() not in src_words]
        if stray:
            return f"Latin fragments not in the source: {stray[:3]}"
    return None


# Acronyms kept verbatim in any language (metric and protocol names).
ACRONYMS = {"CPM", "CPC", "CPP", "CTR", "ROI", "ROAS", "KPI", "ID", "URL", "UTM", "API", "CAPI", "EMQ", "CSV", "PDF", "AI", "SLA", "DM", "DMS"} \
    | {t for t in _DNT["acronyms"]["terms"] if t.isupper()}
_UPPER_RUN = re.compile(r"[^a-z]*[A-Z][^a-z]*")


def casing_plan(text: str) -> tuple[str, str]:
    """How to send an ALL-CAPS run. Models drop accented capitals ("COÛT" -> "COT") and lose
    context on shouting labels, so an all-caps run is sent in sentence case and upper-cased
    afterwards. Returns (mode, text_to_send): mode "keep" (only acronyms/symbols: never sent),
    "upper" (send lowered, upper-case the output) or "as-is"."""
    core = text.strip()
    if not core or not _UPPER_RUN.fullmatch(core):
        return "as-is", text
    words = re.findall(r"[A-Za-z]+", core)
    if words and all(w in ACRONYMS for w in words):
        return "keep", text
    lowered = core.lower()
    for a in ACRONYMS:
        lowered = re.sub(rf"\b{a.lower()}\b", a, lowered)
    return "upper", lowered[:1].upper() + lowered[1:]


def flatten(msgs: dict, pre: str = "") -> dict[str, str]:
    """{"plans": {"pro": {"name": "Pro"}}} -> {"plans.pro.name": "Pro"} (next-intl nested messages)."""
    out: dict[str, str] = {}
    for k, v in msgs.items():
        if isinstance(v, dict):
            out.update(flatten(v, f"{pre}{k}."))
        elif isinstance(v, str):
            out[f"{pre}{k}"] = v
        # Anything else (e.g. a list read with t.raw) is not a translatable message: it is never
        # drafted, and the page falls back to the English value.
    return out


def unflatten(flat: dict[str, str]) -> dict:
    out: dict = {}
    for k, v in flat.items():
        node = out
        *path, last = k.split(".")
        for p in path:
            node = node.setdefault(p, {})
        node[last] = v
    return out


def translate(url: str, token: str, model: str, lang: str, segments: list[str]) -> tuple[list[str], str]:
    req = urllib.request.Request(
        f"{url}/v1/translate", method="POST",
        data=json.dumps({"source_lang": "en", "target_lang": lang, "model_id": model, "segments": segments}).encode(),
        headers={"X-Internal-Token": token, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=600) as r:  # noqa: S310 (localhost service)
        j = json.loads(r.read())
    return j["translations"], j["revision"]


# --- Whole-unit drafting --------------------------------------------------------------------
# Translating text runs one by one loses context: the " of " in "{used} of {limit}" or a
# two-word label is ambiguous on its own. A unit (the text between structural ICU syntax,
# with its simple arguments, '#' and rich-text tags) is therefore sent WHOLE, with every
# placeholder and protected name replaced by a unique number token. The output is accepted
# only if every token comes back exactly once and every quality check passes; the tokens are
# then restored verbatim. Variants are tried in order; the old per-run method is the fallback.
SENTINEL_START = 901
_NATIVE_DIGITS = {zero + i: str(i) for zero in (0x0966, 0x0660, 0x06F0, 0xFF10) for i in range(10)}


def ascii_digits(s: str) -> str:
    return s.translate(_NATIVE_DIGITS)


_THAI_SARA_AM = re.compile("\u0e4d\u0e32")          # NIKHAHIT + SARA AA, as some models emit it
_URDU_FULL_STOP = re.compile(r"(?<=[\u0600-\u06ff\u0750-\u077f])\.(?=\s|$)")


def script_normalize(text: str, lang: str) -> str:
    """Deterministic spelling-system fixes (no wording change; report §30):
    * Thai: the decomposed SARA AM (U+0E4D U+0E32) becomes U+0E33 (NFC leaves it decomposed, because
      U+0E33's decomposition is a compatibility one); the decomposed form breaks search and line breaking.
    * Urdu: a Latin full stop right after Urdu text becomes the Urdu full stop U+06D4."""
    if lang == "th":
        return _THAI_SARA_AM.sub("\u0e33", text)
    if lang == "ur":
        return _URDU_FULL_STOP.sub("\u06d4", text)
    return text


def _inline(p: str) -> bool:
    return p == "#" or bool(TAG.fullmatch(p)) or (p.startswith("{") and p.endswith("}") and len(p) > 2)


def units(parts: list[tuple[str, str]]) -> list[tuple[str, object]]:
    """Group split_icu parts into ("u", [parts]) translation units and ("s", literal) syntax."""
    out: list[tuple[str, object]] = []
    cur: list[tuple[str, str]] = []
    for k, t in parts:
        if k == "t" or _inline(t):
            cur.append((k, t))
        else:
            if cur:
                out.append(("u", cur))
                cur = []
            out.append(("s", t))
    if cur:
        out.append(("u", cur))
    return out


_PROTECTED_RE = re.compile(r"(?<![A-Za-z0-9])(" + "|".join(re.escape(t) for t in DNT_TERMS) + r")(?![A-Za-z0-9])")


_SYM_RE = re.compile(r"[ \t]*[=×≥≤±→←][ \t]*")
# The em dash (and a spaced en dash) is <unk> in the source vocabulary of most OPUS-MT models
# (tc-big en-es/fr/pt/ar/it/tr, en-nl, ...): sent as text, the model never sees it and the clauses
# run together ("Could not reach Meta — check" -> "... Meta verifique ..."). Always masked (report §30).
_DASH_RE = re.compile(r"[ \t]*\u2014[ \t]*|[ \t]+\u2013[ \t]+")


def mask_unit(unit: list[tuple[str, str]], connectors: bool = False, sentence: bool = False) -> tuple[str, dict[str, tuple[str, str]]]:
    """Unit -> (text with number tokens, {token: (literal, kind)})."""
    n = SENTINEL_START
    repl: dict[str, tuple[str, str]] = {}
    def tok(lit: str, kind: str) -> str:
        nonlocal n
        t = str(n)
        n += 1
        repl[t] = (lit, kind)
        return t
    buf = ""
    for k, t in unit:
        if k == "p":
            if TAG.fullmatch(t):
                buf += f" {tok(t, 'close' if t.startswith('</') else 'open')} "
            else:
                buf += tok(t, "arg")
        else:
            t = _PROTECTED_RE.sub(lambda m: tok(m.group(0), "name"), t)
            # Operators and arrows are never translatable; models drop them or emit boxes (□ ▪).
            t = _SYM_RE.sub(lambda m: f" {tok(m.group(0), 'conn')} ", t)
            t = _DASH_RE.sub(lambda m: f" {tok(m.group(0), 'conn')} ", t)
            if connectors:
                t = CONNECTOR.sub(lambda m: f" {tok(m.group(0), 'conn')} ", t)
            buf += t
    lead = buf[: len(buf) - len(buf.lstrip())]
    trail = buf[len(buf.rstrip()):]
    core = re.sub(r"[ ]{2,}", " ", buf.strip())
    if sentence:
        words = core.split(" ")
        core = " ".join([words[0]] + [w if (w.isupper() or not w[:1].isupper() or any(c.isupper() for c in w[1:]))
                                       else w[:1].lower() + w[1:] for w in words[1:]])
    return lead + core + trail, repl


def restore(out: str, repl: dict[str, tuple[str, str]]) -> str | None:
    """Put literals back; None unless every token appears exactly once."""
    out = ascii_digits(out)
    for t, (lit, kind) in repl.items():
        if len(re.findall(rf"(?<!\d){t}(?!\d)", out)) != 1:
            return None
        pat = {"open": rf"{t}\s*", "close": rf"\s*{t}", "conn": rf"\s*{t}\s*"}.get(kind, rf"(?<!\d){t}(?!\d)")
        out = re.sub(pat, lambda _m, lit=lit: lit, out)
    return out


def title_case(text: str) -> bool:
    words = re.findall(r"[A-Za-z][\w'-]*", text)
    return 2 <= len(words) <= 6 and all(w[0].isupper() for w in words)


def check_unit(sent: str, out: str, lang: str) -> str | None:
    return suspicious(ascii_digits(sent), ascii_digits(out), lang)


def per_run(text: str, lang: str, cache: dict[str, str]) -> tuple[list[str], callable]:
    """The original run-by-run method: (segments to translate, finish() -> (output, reason))."""
    parts = [("p", t) if k == "t" and (not any(ch.isalpha() for ch in t) or casing_plan(t)[0] == "keep") else (k, t)
             for k, t in split_connectors(split_icu(text))]
    segs = [(casing_plan(t)[1] if casing_plan(t)[0] == "upper" else t).strip() for k, t in parts if k == "t" and t.strip()]
    def finish() -> tuple[str, str | None]:
        buf, reason = [], None
        fragment = any(k == "p" for k, _ in parts)
        for k, t in parts:
            if k == "p" or not t.strip():
                buf.append(t)
                continue
            lead, trail = t[: len(t) - len(t.lstrip())], t[len(t.rstrip()):]
            mode, send = casing_plan(t)
            o = cache[(send if mode == "upper" else t).strip()]
            reason = reason or suspicious(send if mode == "upper" else t, o, lang, fragment)
            if mode == "upper":
                o = o.upper()
            buf.append(lead + icu_safe(o.strip()) + trail)
        return "".join(buf), reason
    return segs, finish


LATIN_TARGETS_CAP = {"de", "fr", "es", "pt", "it", "nl", "sv", "tr", "id", "pl", "vi", "ms", "fil", "sw"}


def draft_messages(todo: list[tuple[str, str, str]], lang: str, run_batch, cache: dict[str, str]) -> list[tuple[str, str | None]]:
    """Draft every (ns, key, text); returns [(output, withhold_reason_or_None)] in order."""
    plans = []
    for _ns, _key, text in todo:
        us = units(split_icu(text))
        slots = []
        for kind, val in us:
            if kind == "s":
                slots.append({"lit": val})
                continue
            plain = "".join(t for _k, t in val)
            letters = "".join(t for k, t in val if k == "t")
            if not any(c.isalpha() for c in _PROTECTED_RE.sub("", letters)) or casing_plan(letters)[0] == "keep":
                slots.append({"lit": plain})
                continue
            variants = []
            for conn, sent in ((False, False), (True, False), (True, True)):
                if sent and not title_case(letters):
                    continue
                m, repl = mask_unit(val, conn, sent)
                mode, send = casing_plan(m)
                v = (m, repl, mode, (send if mode == "upper" else m))
                if all(v[3] != w[3] for w in variants):
                    variants.append(v)
            bare = letters.strip()
            # A bare short word between ICU structures ("of") has no context; "# key" carries its own.
            short = bare if (len(us) > 1 and re.fullmatch(r"[A-Za-z]{1,3}", bare)
                             and not any(k == "p" for k, _t in val)) else None
            slots.append({"variants": variants, "i": 0, "done": None, "why": None, "short": short})
        plans.append(slots)

    for rnd in range(3):
        batch = [sl["variants"][sl["i"]][3].strip() for slots in plans for sl in slots
                 if "variants" in sl and sl["done"] is None and sl["i"] < len(sl["variants"])]
        if not batch:
            break
        run_batch(batch)
        for slots in plans:
            for sl in slots:
                if "variants" not in sl or sl["done"] is not None or sl["i"] >= len(sl["variants"]):
                    continue
                m, repl, mode, send = sl["variants"][sl["i"]]
                o = icu_safe(cache[send.strip()].strip())
                why = check_unit(send, o, lang)
                if not why and sl["short"]:
                    why = f"fragment {sl['short']!r} is too short to translate without context"
                if mode == "upper":
                    o = o.upper()
                elif sl["i"] == 2 and lang in LATIN_TARGETS_CAP and o[:1].islower():
                    o = o[:1].upper() + o[1:]  # sentence-cased source; restore an initial capital
                r = restore(o, repl) if not why else None
                if not why and r is None:
                    why = "placeholder or protected name lost, duplicated or changed"
                if r is not None and not why:
                    lead, trail = m[: len(m) - len(m.lstrip())], m[len(m.rstrip()):]
                    sl["done"] = lead + r.strip() + trail
                else:
                    sl["why"] = sl["why"] or why
                    sl["i"] += 1

    results: list[tuple[str, str | None]] = [("", None)] * len(todo)
    fallbacks = []
    for idx, slots in enumerate(plans):
        if all("variants" not in sl or sl["done"] is not None for sl in slots):
            out = "".join(sl.get("lit", sl.get("done")) for sl in slots)
            out = script_normalize(out, lang)
            results[idx] = (out, protected_missing(todo[idx][2], out) or dangling_connector(todo[idx][2], out))
        else:
            fallbacks.append(idx)
    finishers = {}
    segs = []
    for idx in fallbacks:
        s_, fin = per_run(todo[idx][2], lang, cache)
        segs.extend(s_)
        finishers[idx] = fin
    if segs:
        run_batch(segs)
    for idx in fallbacks:
        out, reason = finishers[idx]()
        if reason:
            whole_why = next((sl["why"] for sl in plans[idx] if sl.get("why")), None)
            reason = f"{reason} (whole-unit attempt: {whole_why})" if whole_why else reason
        results[idx] = (script_normalize(out, lang), reason)
    return results


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--locale", required=True)
    ap.add_argument("--lang", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--url", default=os.environ.get("TS_URL", "http://127.0.0.1:8088"))
    ap.add_argument("--only-missing", action="store_true",
                    help="keep every existing entry of the target catalog; draft only keys it lacks")
    ap.add_argument("--retry-automated", action="store_true",
                    help="also re-draft keys the automated audit withheld (new output must differ and pass every check)")
    ap.add_argument("--retry-reviewed", action="store_true",
                    help="also re-draft keys withheld at local review; accepted ones are listed in needs_local_review")
    ap.add_argument("--dry-run", metavar="REPORT.json",
                    help="write {key: {output, reason}} to this file and leave the catalogue untouched")
    ap.add_argument("--keys", help="comma-separated key prefixes to limit drafting to (e.g. shell.)")
    a = ap.parse_args()
    dest = REPO / "frontend" / "messages" / f"{a.locale}.json"
    # A catalogue whose machine draft was rejected at quality review must not be re-drafted with
    # the same model (with or without --only-missing): that would bring the rejected text back.
    if dest.exists():
        prior = json.loads(dest.read_text("utf-8")).get("_meta", {})
        if prior.get("status") == "MACHINE_DRAFT_REJECTED" and prior.get("rejected_model") == a.model:
            sys.exit(f"{a.locale}: the {a.model} draft was rejected at quality review ({prior.get('rejected_at')}); refusing to re-draft with it")
    token = os.environ["TS_INTERNAL_TOKEN"]
    existing: dict = json.loads(dest.read_text("utf-8")) if (a.only_missing and dest.exists()) else {}
    # Work on flat dotted keys inside each namespace; nested groups are rebuilt on write.
    existing = {ns: (flatten(v) if not ns.startswith("_") else v) for ns, v in existing.items()}

    src = {ns: flatten(v) for ns, v in json.loads(SRC.read_text("utf-8")).items() if not ns.startswith("_")}
    # Keys a human/local review or the automated audit withheld stay withheld unless a retry flag
    # asks for a fresh attempt; a retry never brings back the exact output that was rejected.
    # Read from the catalogue itself, so a full re-draft (without --only-missing) honours them too.
    dest_meta = json.loads(dest.read_text("utf-8")).get("_meta", {}) if dest.exists() else {}
    prior_withheld = {w["key"]: w for w in dest_meta.get("withheld_keys", [])}
    def excluded(fk: str) -> bool:
        r = str(prior_withheld.get(fk, {}).get("reason", ""))
        if r.startswith("withheld at local"):
            return not a.retry_reviewed
        if r.startswith("withheld at automated audit"):
            return not a.retry_automated
        return False
    # Policy v2 (report 31): strings the acceptance policy keeps in English are not drafted at all.
    todo = [(ns, key, text) for ns, msgs in src.items() for key, text in msgs.items()
            if key not in existing.get(ns, {}) and not excluded(f"{ns}.{key}")
            and not qp.preview_block(a.locale, f"{ns}.{key}", text)
            and (not a.keys or f"{ns}.{key}".startswith(tuple(a.keys.split(","))))]
    ctx = [contextualize(f"{ns}.{key}", text) for ns, key, text in todo]

    cache: dict[str, str] = {}
    revision = None
    def run_batch(strings: list[str]) -> None:
        nonlocal revision
        need = list(dict.fromkeys(x for x in strings if x not in cache))
        for i in range(0, len(need), 8):
            chunk = need[i: i + 8]
            res, revision = translate(a.url, token, a.model, a.lang, chunk)
            cache.update(zip(chunk, res))
            print(f"\r{len(cache)} unique segments translated", end="", flush=True)

    # --lang is the service target and may name a variant (pt-PT, zh-Hant); the checks, glossary
    # and capitalisation rules are per language.
    drafts = draft_messages([(ns, key, mt) for (ns, key, _t), (mt, _r) in zip(todo, ctx)],
                            a.lang.split("-")[0], run_batch, cache)
    print()
    if a.dry_run:
        Path(a.dry_run).write_text(json.dumps({f"{ns}.{k}": {"source": t, "output": o, "reason": r, "previous": prior_withheld.get(f"{ns}.{k}"),
                                                             **({"mt_source": mt, "context_rule": rid} if rid else {})}
                                              for (ns, k, t), (o, r), (mt, rid) in zip(todo, drafts, ctx)}, ensure_ascii=False, indent=1), "utf-8")
        print(f"dry run: {sum(1 for _o, r in drafts if not r)}/{len(drafts)} accepted -> {a.dry_run}")
        return
    catalog: dict[str, dict[str, str]] = {}
    withheld: list[dict[str, str]] = []
    retried_reviewed: list[str] = []
    superseded: list[dict] = []
    for (ns, key, _text), (out, reason) in zip(todo, drafts):
        fk = f"{ns}.{key}"
        prev = prior_withheld.get(fk)
        if not reason and prev and out == prev.get("output"):
            reason = "same output as the previously withheld draft"
        if reason:
            withheld.append({"key": fk, "reason": reason, "output": out})
            continue
        catalog.setdefault(ns, {})[key] = out
        if prev:
            superseded.append(prev)
            if str(prev.get("reason", "")).startswith("withheld at local"):
                retried_reviewed.append(fk)
    if withheld:
        print(f"withheld {len(withheld)} key(s) that look hallucinated or corrupted (they fall back to en-US)")

    if existing:
        merged = {k: dict(v) for k, v in existing.items() if not k.startswith("_")}
        for ns, msgs in catalog.items():
            merged.setdefault(ns, {}).update(msgs)
        merged = {ns: unflatten(v) for ns, v in merged.items()}
        meta = dict(existing.get("_meta", {}))
        meta["status"] = "MACHINE_DRAFT_UNREVIEWED"
        gone = {w["key"] for w in superseded}
        meta["withheld_keys"] = [w for w in meta.get("withheld_keys", []) if w["key"] not in gone]
        meta.setdefault("partial_drafts", []).append({
            "method": "whole-unit masked drafting with variants (draft_messages)",
            "keys": [f"{ns}.{k}" for ns, msgs in catalog.items() for k in msgs],
            "withheld_keys": withheld,
            "superseded_withholds": superseded,
            "needs_local_review": retried_reviewed,
            "model": a.model, "model_revision": revision,
            "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        })
        dest.write_text(json.dumps({"_meta": meta, **merged}, ensure_ascii=False, indent=2) + "\n", "utf-8")
        print(f"merged {sum(len(m) for m in catalog.values())} drafted key(s) into {dest}")
        return

    out = {
        "_meta": {
            "locale": a.locale,
            "status": "MACHINE_DRAFT_UNREVIEWED",
            "source": "en-US.json",
            "model": a.model,
            "model_revision": revision,
            "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "note": "Machine draft for reviewer convenience only. Not enabled for users until reviewed and approved.",
            "withheld_keys": withheld,
        },
        **{ns: unflatten(v) for ns, v in catalog.items()},
    }
    dest.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(f"wrote {dest} ({sum(len(m) for m in catalog.values())} drafted key(s))")


if __name__ == "__main__":
    main()
