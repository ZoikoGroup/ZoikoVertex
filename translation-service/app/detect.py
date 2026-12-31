"""Lightweight language identification.

Deliberately conservative: script-based for Devanagari (hi), Arabic (ar),
kana (ja) and Han (zh), and function-word/diacritic scoring for Latin script
(en, fr, es, de, pt). Anything uncertain returns a low confidence so the backend
asks the user to choose the source language instead of guessing. No model
download required.

Limitations (documented): Devanagari is also used by Marathi, Nepali and
others, and Arabic script by Urdu and Persian; those are reported with reduced
confidence via simple letter checks, not reliably distinguished. Han-only text
may be Japanese written without kana, so zh is reported below the confident
threshold unless the text is long. Latin text other than English needs at least
five words, and a clear lead over the other Latin languages, to be confident.
"""
from __future__ import annotations

import re
import unicodedata

_EN_WORDS = set(
    "the a an and or but of to in on for with is are was were be been it this that these those you we they he she "
    "i my your our their at by from as not have has had do does did will would can could should if then than so "
    "about what which who when where how all any more most some no yes please thank thanks hello hi".split()
)
# Frequent function words. Overlaps between languages are expected; the margin
# between the best and second-best language lowers confidence.
_LATIN_WORDS = {
    "en": _EN_WORDS,
    "fr": set("le la les un une des du de et est sont dans pour sur avec ce cette ces que qui ne pas vous nous ils "
              "elle il je mon ma votre notre leur au aux par plus être été fait merci bonjour oui non".split()),
    "es": set("el la los las un una unos unas y es son en para con por que no se lo su sus del al este esta estos "
              "como más pero muy gracias hola sí usted nosotros ellos está están".split()),
    "de": set("der die das und ist sind ein eine einen nicht mit für auf von zu im den dem des sie er es ich wir ihr "
              "auch nur noch wie bitte danke hallo ja nein".split()),
    "pt": set("o os as um uma e é são em para com por que não se do da dos das no na nos nas seu sua mais mas muito "
              "obrigado obrigada olá sim você nós eles está estão".split()),
}
# Letters that point to one Latin language (each distinct letter present adds one hit).
_LATIN_HINTS = {"fr": set("èêëîïôœùûç"), "es": set("ñ¿¡"), "de": set("äöüß"), "pt": set("ãõç")}
_WORD = re.compile(r"[^\W\d_]+(?:'[^\W\d_]+)?")
# Letters common in Urdu/Persian but not used in Arabic.
_URDU_PERSIAN = set("پچژگکیےڈٹڑں")
# Marathi/Nepali often use these; Hindi rarely does.
_DEV_NON_HINDI = set("ळ")


def _script_counts(text: str) -> dict[str, int]:
    c = {"deva": 0, "arab": 0, "latn": 0, "kana": 0, "han": 0, "other": 0}
    for ch in text:
        if not ch.isalpha():
            continue
        o = ord(ch)
        if 0x0900 <= o <= 0x097F:
            c["deva"] += 1
        elif 0x0600 <= o <= 0x06FF or 0x0750 <= o <= 0x077F or 0x08A0 <= o <= 0x08FF:
            c["arab"] += 1
        elif 0x3040 <= o <= 0x30FF or 0x31F0 <= o <= 0x31FF or 0xFF66 <= o <= 0xFF9D:
            c["kana"] += 1
        elif 0x4E00 <= o <= 0x9FFF or 0x3400 <= o <= 0x4DBF or 0xF900 <= o <= 0xFAFF:
            c["han"] += 1
        elif "LATIN" in unicodedata.name(ch, ""):
            c["latn"] += 1
        else:
            c["other"] += 1
    return c


def _latin_candidates(text: str, latn_share: float) -> list[tuple[str, float]]:
    words = [w.lower() for w in _WORD.findall(text) if any("LATIN" in unicodedata.name(ch, "") for ch in w)]
    if not words:
        return []
    lowered = text.lower()
    hits = {lang: sum(1 for w in words if w in vocab) for lang, vocab in _LATIN_WORDS.items()}
    for lang, letters in _LATIN_HINTS.items():
        hits[lang] += sum(1 for ch in letters if ch in lowered)
    ranked = sorted(hits.items(), key=lambda kv: -kv[1])
    (best, best_hits), (_, second_hits) = ranked[0], ranked[1]
    if best_hits == 0 or best_hits == hits["en"]:
        best = "en"  # no evidence, or a tie with English: keep the original English scoring
    ratio = min(1.0, hits[best] / len(words))
    if best == "en":
        # Short Latin text without function words is not confidently English.
        conf = latn_share * min(0.95, 0.45 + ratio * 1.5) if len(words) >= 3 else latn_share * 0.5
    else:
        conf = latn_share * min(0.95, 0.45 + ratio * 1.5) if len(words) >= 5 else latn_share * 0.5
    if best_hits:
        runner_up = max(v for k, v in hits.items() if k != best)
        conf *= 0.5 + 0.5 * (hits[best] - runner_up) / hits[best] if hits[best] > runner_up else 0.5
    return [(best, round(conf, 3))]


def detect(text: str) -> dict:
    counts = _script_counts(text)
    letters = sum(counts.values())
    if letters < 3:
        return {"language": None, "confidence": None, "candidates": [], "method": "script-heuristic-v2"}

    cands: list[tuple[str, float]] = []
    share = {k: v / letters for k, v in counts.items()}

    if share["deva"] > 0:
        conf = 0.95 * share["deva"]
        if any(ch in _DEV_NON_HINDI for ch in text):
            conf *= 0.6
        cands.append(("hi", round(conf, 3)))
    if share["arab"] > 0:
        conf = 0.95 * share["arab"]
        if any(ch in _URDU_PERSIAN for ch in text):
            conf *= 0.4
        cands.append(("ar", round(conf, 3)))
    if share["kana"] > 0:
        # Japanese mixes kana with kanji; any kana makes the Han characters Japanese too.
        cands.append(("ja", round(0.95 * (share["kana"] + share["han"]), 3)))
    elif share["han"] > 0:
        # Han only: Chinese, unless it is kana-less Japanese. Confident only for longer text.
        conf = 0.95 * share["han"] * (1.0 if counts["han"] >= 20 else 0.8)
        cands.append(("zh", round(conf, 3)))
    if share["latn"] > 0:
        cands.extend(_latin_candidates(text, share["latn"]))

    cands.sort(key=lambda x: -x[1])
    best = cands[0] if cands else (None, None)
    return {
        "language": best[0],
        "confidence": best[1],
        "candidates": [{"language": l, "confidence": c} for l, c in cands],
        "method": "script-heuristic-v2",
    }
