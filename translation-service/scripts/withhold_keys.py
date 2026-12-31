#!/usr/bin/env python3
"""Withhold UI catalogue entries found wrong at local review (they fall back to en-US).

Moves each named key out of frontend/messages/<locale>.json into _meta.withheld_keys with the reason
"withheld at local review <date>: <reason>" and the rejected output, so the drafter never brings the
same output back. Nothing is rewritten or "corrected".

Usage: python scripts/withhold_keys.py --locale pt-PT --reason "select branch 'post' rendered as 'E-mail'" KEY [KEY ...]
       python scripts/withhold_keys.py --propagate [--check] [LOCALE ...]

--propagate (report §33): a rejection applies to the output, not only to the key it was found on.
Any other key with the same English source still showing the same rejected output (from local review
or the automated audit) is withheld too, with a reason naming the original rejection.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from draft_ui_catalog import flatten, unflatten  # noqa: E402

MESSAGES = Path(__file__).resolve().parents[2] / "frontend" / "messages"


def withhold(locale: str, keys: list[str], reason: str, messages: Path = MESSAGES) -> list[str]:
    path = messages / f"{locale}.json"
    cat = json.loads(path.read_text("utf-8"))
    meta = cat.setdefault("_meta", {})
    today = dt.date.today().isoformat()
    done = []
    for fk in keys:
        ns, key = fk.split(".", 1)
        flat = flatten(cat.get(ns, {})) if isinstance(cat.get(ns), dict) else {}
        if key not in flat:
            print(f"   {fk}: not in the {locale} catalogue (skipped)")
            continue
        out = flat.pop(key)
        cat[ns] = unflatten(flat)
        if not cat[ns]:
            del cat[ns]
        meta.setdefault("withheld_keys", []).append(
            {"key": fk, "reason": f"withheld at local review {today}: {reason}", "output": out})
        done.append(fk)
    path.write_text(json.dumps(cat, ensure_ascii=False, indent=2) + "\n", "utf-8")
    return done


REJECTED = ("withheld at local review", "withheld at automated audit")


def _flat_all(cat: dict) -> dict[str, object]:
    return {f"{ns}.{k}": v for ns, m in cat.items() if not ns.startswith("_") and isinstance(m, dict)
            for k, v in flatten(m).items()}


def siblings(locale: str, messages: Path = MESSAGES) -> list[tuple[str, str, str]]:
    """(key, origin key, origin reason) for live entries equal to an output rejected for the same English."""
    en = _flat_all(json.loads((messages / "en-US.json").read_text("utf-8")))
    cat = json.loads((messages / f"{locale}.json").read_text("utf-8"))
    rejected: dict[tuple[str, str], tuple[str, str]] = {}
    for w in cat.get("_meta", {}).get("withheld_keys", []):
        out, reason, k = w.get("output"), str(w.get("reason", "")), w.get("key")
        if isinstance(out, str) and out and reason.startswith(REJECTED) and isinstance(en.get(k), str):
            rejected.setdefault((en[k], out), (k, reason))
    hits = []
    for k, v in _flat_all(cat).items():
        if isinstance(v, str) and isinstance(en.get(k), str) and (en[k], v) in rejected:
            hits.append((k, *rejected[(en[k], v)]))
    return hits


def propagate(locale: str, check: bool = False, messages: Path = MESSAGES) -> list[str]:
    hits = siblings(locale, messages)
    if check:
        return [k for k, _o, _r in hits]
    done = []
    for k, origin, reason in hits:
        why = reason.split(": ", 1)[-1][:120]
        done += withhold(locale, [k], f"same output as rejected {origin} ({why})", messages)
    return done


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--propagate", action="store_true")
    ap.add_argument("--check", action="store_true", help="with --propagate: report only")
    ap.add_argument("--locale")
    ap.add_argument("--reason")
    ap.add_argument("keys", nargs="*")
    a = ap.parse_args()
    if a.propagate:
        locales = a.keys or sorted(p.stem for p in MESSAGES.glob("*.json") if not p.stem.startswith("en-"))
        total = 0
        for loc in locales:
            done = propagate(loc, a.check)
            total += len(done)
            if done:
                print(f"{loc}: {len(done)} {'would be ' if a.check else ''}withheld")
        print(f"total {total}")
        if a.check and total:
            sys.exit(1)
        return
    if not (a.locale and a.reason and a.keys):
        ap.error("--locale, --reason and KEYs are required (or use --propagate)")
    done = withhold(a.locale, a.keys, a.reason)
    print(f"{a.locale}: {len(done)} withheld")


if __name__ == "__main__":
    main()
