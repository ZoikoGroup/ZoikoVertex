#!/usr/bin/env python3
"""Persistent translation memory for the UI catalogues (report section 31).

One file per locale: translation-service/tm/<locale>.json, version-controlled. Each entry records
the en-US source it was translated FROM (sha256 prefix), its state and provenance:

  machine_draft    generated, not yet through the automated audit
  machine_checked  in the catalogue after the drafter checks, QE gate and automated audit
  human_reviewed   accepted or corrected by a named, qualified reviewer (imported from a review
                   sheet); the target text is stored so it can be restored, and nothing automatic
                   may overwrite it (apply_drafts.py and tm_fill.py read this file)

Commands
  sync    [locale ...]            add/refresh entries from the catalogues (new entries record the
                                  CURRENT en-US source; bootstrapped entries say so in provenance)
  stale   [--apply] [locale ...]  entries whose en-US source changed since translation; --apply
                                  withholds them (English fallback) until re-translated/re-reviewed
  todo    [locale ...]            keys with no entry (to translate) - never includes stale ones twice
  import-review SHEET.csv         import rows of a review sheet (docs/i18n-fx/review-sheets/ or
                                  review-queue/) that carry reviewer_id, reviewer_qualification and
                                  review_date, and either acceptable=yes or a corrected_translation /
                                  translation. Rows whose source_en no longer matches en-US are
                                  rejected as stale. High-risk rows are flagged as still needing
                                  specialist sign-off.
  verify  [locale ...]            every human_reviewed entry is present, unchanged, in the catalogue
Nothing is machine-translated here, and no review is ever created without a reviewer row.
"""
from __future__ import annotations

import csv
import datetime as dt
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import quality_policy as qp  # noqa: E402

REPO = qp.REPO
STATES = ("machine_draft", "machine_checked", "human_reviewed")


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def _paths(repo: Path):
    return repo / "frontend" / "messages", repo / "translation-service" / "tm"


def en_source(repo: Path = REPO) -> dict:
    msgs, _ = _paths(repo)
    return {k: v for ns, m in json.loads((msgs / "en-US.json").read_text("utf-8")).items()
            if not ns.startswith("_") and isinstance(m, dict) for k, v in qp._flat(m, f"{ns}.").items()}


def load_catalog(locale: str, repo: Path = REPO) -> tuple[dict, dict]:
    msgs, _ = _paths(repo)
    cat = json.loads((msgs / f"{locale}.json").read_text("utf-8"))
    flat = {k: v for ns, m in cat.items() if not ns.startswith("_") and isinstance(m, dict)
            for k, v in qp._flat(m, f"{ns}.").items()}
    return cat, flat


def save_catalog(locale: str, cat: dict, flat: dict, repo: Path = REPO) -> None:
    msgs, _ = _paths(repo)
    body: dict = {}
    for k, v in flat.items():
        ns, rest = k.split(".", 1)
        body.setdefault(ns, {})[rest] = v
    out = {"_meta": cat.get("_meta", {}), **{ns: qp._unflat(v) for ns, v in body.items()}}
    (msgs / f"{locale}.json").write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", "utf-8")


_CODES = {"machine_draft": "d", "machine_checked": "c"}
_STATES = {v: k for k, v in _CODES.items()}


def load_tm(locale: str, repo: Path = REPO) -> dict:
    """In memory: {"entries": {key: {source_sha, target_sha, state, provenance, updated, ...}}}.
    On disk (compact): machine entries as [source_sha, target_sha, state code, provenance index, updated];
    human_reviewed entries in full under "reviewed" (they carry the target text and reviewer)."""
    _, tmdir = _paths(repo)
    p = tmdir / f"{locale}.json"
    tm = {"_about": "Translation memory, report section 31. Edit only via scripts/translation_memory.py.",
          "locale": locale, "entries": {}}
    if not p.exists():
        return tm
    raw = json.loads(p.read_text("utf-8"))
    if "entries" in raw:                      # expanded form (tests, older files)
        return raw
    prov = raw.get("provenance", [])
    for k, (ssha, tsha, code, pi, upd) in raw.get("machine", {}).items():
        tm["entries"][k] = {"source_sha": ssha, "target_sha": tsha, "state": _STATES[code],
                            "provenance": prov[pi], "updated": upd}
    tm["entries"].update(raw.get("reviewed", {}))
    tm["bootstrapped"] = raw.get("bootstrapped")
    return tm


def save_tm(locale: str, tm: dict, repo: Path = REPO) -> None:
    _, tmdir = _paths(repo)
    tmdir.mkdir(parents=True, exist_ok=True)
    prov: list = []
    machine, reviewed = {}, {}
    for k, e in sorted(tm["entries"].items()):
        if e["state"] == "human_reviewed":
            reviewed[k] = e
            continue
        pv = e.get("provenance") or "unknown"
        if pv not in prov:
            prov.append(pv)
        machine[k] = [e["source_sha"], e.get("target_sha", ""), _CODES[e["state"]], prov.index(pv), e.get("updated", "")]
    out = {"_about": tm.get("_about"), "locale": locale, "bootstrapped": tm.get("bootstrapped"),
           "format": "machine: key -> [source_sha16, target_sha16, state (c=machine_checked, d=machine_draft), provenance index, updated]",
           "provenance": prov, "reviewed": reviewed, "machine": machine}
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    (tmdir / f"{locale}.json").write_text(text.replace('],"', '],\n"') + "\n", "utf-8")


def _provenance(meta: dict) -> dict:
    """key -> method/model of the drafting run that last merged it (from _meta.partial_drafts)."""
    out = {}
    for pd in meta.get("partial_drafts") or []:
        label = pd.get("model") or pd.get("method") or "unknown"
        for k in pd.get("keys") or []:
            out[k] = label
        for r in pd.get("replaced") or []:
            out[r["key"]] = label
    return out


def sync(locale: str, repo: Path = REPO) -> dict:
    src = en_source(repo)
    cat, flat = load_catalog(locale, repo)
    tm = load_tm(locale, repo)
    prov = _provenance(cat.get("_meta", {}))
    today = dt.date.today().isoformat()
    added = updated = 0
    for k, target in flat.items():
        if k not in src:
            continue
        e = tm["entries"].get(k)
        tsha = sha(target)
        if e and e["state"] == "human_reviewed":
            continue                     # verify() reports any divergence; never re-labelled here
        if e and e.get("target_sha") == tsha:
            continue
        if e is None:
            added += 1
            origin = prov.get(k, "pre-existing catalogue entry")
            e = {"source_sha": sha(src[k]), "state": "machine_checked", "provenance": origin, "updated": today}
        else:
            updated += 1
            e.update({"source_sha": sha(src[k]), "state": "machine_checked",
                      "provenance": prov.get(k, e.get("provenance")), "updated": today})
        e["target_sha"] = tsha
        tm["entries"][k] = e
    for k in [k for k, e in tm["entries"].items() if k not in flat and e["state"] != "human_reviewed"]:
        del tm["entries"][k]             # withheld or removed: the catalogue says English
    # Entries created at bootstrap record the en-US text current on that date as their source.
    tm["bootstrapped"] = tm.get("bootstrapped") or today
    save_tm(locale, tm, repo)
    return {"locale": locale, "entries": len(tm["entries"]), "added": added, "updated": updated}


def stale(locale: str, apply_: bool, repo: Path = REPO) -> list[str]:
    src = en_source(repo)
    tm = load_tm(locale, repo)
    out = [k for k, e in tm["entries"].items() if k in src and e["source_sha"] != sha(src[k])]
    gone = [k for k in tm["entries"] if k not in src]
    if apply_ and (out or gone):
        cat, flat = load_catalog(locale, repo)
        meta = cat.setdefault("_meta", {})
        today = dt.date.today().isoformat()
        for k in out:
            if k in flat:
                meta.setdefault("withheld_keys", []).append({
                    "key": k, "output": flat.pop(k),
                    "reason": f"withheld at source change {today}: the en-US text changed after this was "
                              f"translated{' and reviewed' if tm['entries'][k]['state'] == 'human_reviewed' else ''}; "
                              "re-translate and re-review"})
            tm["entries"].pop(k)
        for k in gone:
            tm["entries"].pop(k)
        save_catalog(locale, cat, flat, repo)
        save_tm(locale, tm, repo)
    return out


def todo(locale: str, repo: Path = REPO) -> list[str]:
    src = en_source(repo)
    _, flat = load_catalog(locale, repo)
    return [k for k in src if k not in flat]


def _yes(v: str) -> bool:
    return (v or "").strip().lower() in {"yes", "y", "true", "1", "ok", "accept", "accepted"}


def import_review(sheet: Path, repo: Path = REPO) -> dict:
    src = en_source(repo)
    rows = list(csv.DictReader(sheet.open(encoding="utf-8-sig")))
    by_loc: dict = {}
    rejected = []
    for r in rows:
        if not all((r.get(c) or "").strip() for c in ("reviewer_id", "reviewer_qualification", "review_date")):
            continue                              # unreviewed row: ignored, never imported
        k, loc = r["item_id"], r["locale"]
        corrected = (r.get("corrected_translation") or r.get("translation") or "").strip()
        target = corrected or ((r.get("machine_translation") or "").strip() if _yes(r.get("acceptable", "")) else "")
        if not target:
            continue
        if src.get(k) != r.get("source_en"):
            rejected.append({"key": k, "why": "source_en differs from the current en-US text (stale review)"})
            continue
        by_loc.setdefault(loc, []).append((k, target, r))
    out = {"imported": 0, "rejected": rejected}
    for loc, items in by_loc.items():
        cat, flat = load_catalog(loc, repo)
        tm = load_tm(loc, repo)
        meta = cat.setdefault("_meta", {})
        for k, target, r in items:
            flat[k] = target
            meta["withheld_keys"] = [w for w in meta.get("withheld_keys", []) if w["key"] != k]
            cats = qp.high_risk(k, src[k])
            tm["entries"][k] = {"source_sha": sha(src[k]), "target_sha": sha(target), "target": target,
                                "state": "human_reviewed", "provenance": f"review sheet {sheet.name}",
                                "reviewer_id": r["reviewer_id"], "reviewer_qualification": r["reviewer_qualification"],
                                "review_date": r["review_date"], "updated": dt.date.today().isoformat(),
                                **({"specialist_signoff_required": cats} if cats else {})}
            out["imported"] += 1
        save_catalog(loc, cat, flat, repo)
        save_tm(loc, tm, repo)
    return out


def verify(locale: str, repo: Path = REPO) -> list[str]:
    _, flat = load_catalog(locale, repo)
    tm = load_tm(locale, repo)
    return [k for k, e in tm["entries"].items()
            if e["state"] == "human_reviewed" and flat.get(k) != e.get("target")]


def _locales(args: list[str]) -> list[str]:
    locs = [a for a in args if not a.startswith("--")]
    if locs:
        return locs
    p = qp.policy()
    return [l for l, g in p["locale_grades"].items() if g["grade"] != "SOURCE"]


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == "sync":
        for l in _locales(args):
            print(json.dumps(sync(l)))
    elif cmd == "stale":
        for l in _locales(args):
            print(l, len(stale(l, "--apply" in args)), "stale")
    elif cmd == "todo":
        for l in _locales(args):
            print(l, len(todo(l)), "without an entry")
    elif cmd == "import-review":
        print(json.dumps(import_review(Path(args[0]))))
    elif cmd == "verify":
        bad = {l: verify(l) for l in _locales(args)}
        bad = {l: v for l, v in bad.items() if v}
        print(json.dumps(bad or "OK"))
        sys.exit(1 if bad else 0)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
