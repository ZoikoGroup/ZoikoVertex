#!/usr/bin/env python3
"""Archive a rejected UI-catalogue draft and empty the catalogue (report §30).

The whole catalogue is copied to translation-service/rejected_drafts/<locale>.<label>.json, then
frontend/messages/<locale>.json keeps only its _meta: status (default MACHINE_DRAFT_UNREVIEWED, so a
replacement model can re-draft it; NOT_STARTED to reject the locale outright), the rejection record,
and the local-review withholds (those outputs stay rejected). Every key falls back to en-US.

Usage: python scripts/reset_catalog.py --locale ru-RU --label opus-mt-en-ru --reason "..." [--status NOT_STARTED]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MESSAGES = ROOT / "frontend" / "messages"
ARCHIVE = ROOT / "translation-service" / "rejected_drafts"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--locale", required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--reason", required=True)
    ap.add_argument("--status", default="MACHINE_DRAFT_UNREVIEWED", choices=("MACHINE_DRAFT_UNREVIEWED", "NOT_STARTED"))
    a = ap.parse_args()
    path = MESSAGES / f"{a.locale}.json"
    cat = json.loads(path.read_text("utf-8"))
    today = dt.date.today().isoformat()
    ARCHIVE.mkdir(exist_ok=True)
    arch = ARCHIVE / f"{a.locale}.{a.label}-{today}.json"
    arch.write_text(json.dumps(cat, ensure_ascii=False, indent=2) + "\n", "utf-8")
    old = cat.get("_meta", {})
    entries = sum(1 for k in cat if not k.startswith("_"))
    meta = {k: old[k] for k in ("locale", "source", "created_at") if k in old}
    meta["status"] = a.status
    meta["rejected_drafts"] = old.get("rejected_drafts", []) + [{
        "label": a.label, "rejected_at": today, "reason": a.reason,
        "archived_as": str(arch.relative_to(ROOT)), "namespaces": entries}]
    meta["note"] = ("Rejected: every key falls back to en-US. See rejected_drafts." if a.status == "NOT_STARTED" else
                    "Previous draft rejected (see rejected_drafts); being re-drafted with a replacement model. "
                    "Not enabled for users until reviewed and approved.")
    if a.status != "NOT_STARTED":
        meta["withheld_keys"] = [w for w in old.get("withheld_keys", []) if "withheld at local review" in w.get("reason", "")]
    path.write_text(json.dumps({"_meta": meta}, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(f"{a.locale}: archived to {arch.relative_to(ROOT)}; catalogue emptied ({a.status})")


if __name__ == "__main__":
    main()
