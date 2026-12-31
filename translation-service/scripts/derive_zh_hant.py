#!/usr/bin/env python3
"""Derive the zh-Hant-TW UI catalogue from zh-Hans-CN by deterministic script conversion (report §30).

Why: the direct en->zh-Hant machine draft failed local sample review (11 meaning errors in 30), while
the zh-Hans-CN catalogue sampled at 3 in 30. Simplified->Traditional conversion with Taiwan
vocabulary is a deterministic, dictionary-driven step; it adds no new translation decisions, so the
derived catalogue inherits the zh-Hans-CN wording (and its review status: MACHINE_DRAFT_UNREVIEWED).

Method = OpenCC's "s2twp" configuration (Simplified -> Traditional, Taiwan standard, with phrases),
re-implemented here over the OpenCC dictionaries in scripts/data/opencc/ (Apache License 2.0, see
scripts/data/OpenCC-LICENSE.txt; files copied from opencc-python-reimplemented 0.1.7):
  1. segment by maximum forward matching against STPhrases (unmatched runs form one segment);
  2. per segment, maximum forward matching over STPhrases + STCharacters (first candidate);
  3. per segment, maximum forward matching over TWPhrases (Taiwan vocabulary: 軟件 -> 軟體, ...);
  4. character variants TWVariants.
ICU placeholders, tags and plural selectors are ASCII and pass through unchanged.

Then the usual checks apply: scripts/audit_ui_catalogs.py zh-Hant-TW withholds any remaining mainland
term, Simplified character or glossary wrong sense (English fallback). Keys withheld from zh-Hant-TW at
local review stay withheld; keys missing or withheld in zh-Hans-CN stay missing (English fallback).

Usage: python scripts/derive_zh_hant.py [--check]
"""
from __future__ import annotations

import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from draft_ui_catalog import flatten, unflatten  # noqa: E402

DATA = Path(__file__).resolve().parent / "data" / "opencc"
MESSAGES = Path(__file__).resolve().parents[2] / "frontend" / "messages"


def _load(name: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in (DATA / name).read_text("utf-8").splitlines():
        if "\t" in line:
            k, v = line.split("\t", 1)
            out.setdefault(k, v.split(" ")[0])
    return out


class _Dict:
    def __init__(self, *tables: dict[str, str]):
        self.map: dict[str, str] = {}
        for t in tables:
            for k, v in t.items():
                self.map.setdefault(k, v)
        self.maxlen = max((len(k) for k in self.map), default=1)

    def match(self, s: str, i: int) -> tuple[int, str] | None:
        for n in range(min(self.maxlen, len(s) - i), 0, -1):
            v = self.map.get(s[i:i + n])
            if v is not None:
                return n, v
        return None

    def convert(self, s: str) -> str:
        out, i = [], 0
        while i < len(s):
            m = self.match(s, i)
            if m:
                out.append(m[1])
                i += m[0]
            else:
                out.append(s[i])
                i += 1
        return "".join(out)


# Local adjustments to the OpenCC tables, each a documented rule (no new wording):
#   * TWPhrases 發佈 -> 釋出 is dropped: 釋出 means "release (software / a hostage)"; for publishing a post
#     Taiwan uses 發布/發佈, which the plain character conversion already gives (280 zh-Hans entries).
#   * 賬 -> 帳: Taiwan's Ministry of Education standard form for "account / bill" (帳戶, 帳單); the
#     regional audit already treats 賬 as a mainland form.
_TW_PHRASE_EXCLUDE = {"發佈"}
_TW_EXTRA_VARIANTS = {"賬": "帳"}

_ST_PHRASES = _load("STPhrases.txt")
_SEG = _Dict(_ST_PHRASES)
_STEP1 = _Dict(_ST_PHRASES, _load("STCharacters.txt"))
_STEP2 = _Dict({k: v for k, v in _load("TWPhrases.txt").items() if k not in _TW_PHRASE_EXCLUDE})
_STEP3 = _Dict(_load("TWVariants.txt"), _TW_EXTRA_VARIANTS)


def segments(s: str) -> list[str]:
    segs, buf, i = [], "", 0
    while i < len(s):
        m = _SEG.match(s, i)
        if m:
            if buf:
                segs.append(buf)
                buf = ""
            segs.append(s[i:i + m[0]])
            i += m[0]
        else:
            buf += s[i]
            i += 1
    if buf:
        segs.append(buf)
    return segs


def s2twp(text: str) -> str:
    return "".join(_STEP3.convert(_STEP2.convert(_STEP1.convert(seg))) for seg in segments(text))


def derive(check_only: bool = False) -> dict:
    hans = json.loads((MESSAGES / "zh-Hans-CN.json").read_text("utf-8"))
    path = MESSAGES / "zh-Hant-TW.json"
    old = json.loads(path.read_text("utf-8"))
    old_meta = old.get("_meta", {})
    local = [w for w in old_meta.get("withheld_keys", []) if "withheld at local review" in w.get("reason", "")]
    local_keys = {w["key"] for w in local}
    cat: dict = {}
    n = 0
    for ns, nested in hans.items():
        if ns.startswith("_") or not isinstance(nested, dict):
            continue
        flat = {k: s2twp(v) for k, v in flatten(nested).items()
                if isinstance(v, str) and f"{ns}.{k}" not in local_keys}
        if flat:
            cat[ns] = unflatten(flat)
            n += len(flat)
    today = dt.date.today().isoformat()
    meta = {
        "locale": "zh-Hant-TW",
        "status": "MACHINE_DRAFT_UNREVIEWED",
        "source": "zh-Hans-CN.json",
        "derived_from": "zh-Hans-CN",
        "method": "deterministic Simplified->Traditional conversion with Taiwan vocabulary: OpenCC s2twp dictionaries "
                  "(Apache-2.0), scripts/derive_zh_hant.py; then scripts/audit_ui_catalogs.py",
        "generated_at": today,
        "note": "Derived from the zh-Hans-CN machine draft, which therefore sets its wording and quality. Not enabled "
                "for users until a native Taiwan reviewer approves it. The earlier direct en->zh-Hant draft "
                "(opus-mt-en-zh >>cmn_Hant<< / mul) failed local sample review (11 meaning errors in 30) and is archived "
                "in translation-service/rejected_drafts/.",
        "withheld_keys": local,
    }
    out = {"_meta": meta, **cat}
    if not check_only:
        path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", "utf-8")
    return {"entries": n, "local_review_withheld": len(local)}


if __name__ == "__main__":
    print(derive("--check" in sys.argv))
