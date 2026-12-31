#!/usr/bin/env python3
"""
Split the uncommitted feat/i18n-fx working tree into independent, ordered patch sets.

Read-only for the repository: it never touches the real index, the working tree, branches or
refs. It uses a temporary index (GIT_INDEX_FILE) and writes only git objects (blobs/trees, no
refs) plus the .patch files in docs/i18n-fx/prs/patches/.

Each patch applies on top of `main` + the patches before it (the order below). The script proves:
  1. every changed path is assigned to exactly one patch set (server.ts is split by hunk);
  2. applying all patches in order to HEAD gives exactly the current working tree (same tree id).

Usage:  python3 docs/i18n-fx/prs/build_patchsets.py
To turn a patch set into a branch later (only with authorization):
  git switch -c <branch> main && git apply --index docs/i18n-fx/prs/patches/<NN>-<name>.patch
"""
from __future__ import annotations

import fnmatch
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip())
OUT = ROOT / "docs/i18n-fx/prs/patches"

# Ordered patch sets: (name, title, glob patterns). First match wins, so specific before general.
SETS: list[tuple[str, str, list[str]]] = [
    ("01-security-fixes", "Security: AI token quota on AI routes, operations access guards, review-queue tenant isolation", [
        "backend/src/domains/governance/reviewQueueController.ts",
        "backend/src/test/operations/*",
        "backend/src/test/i18nfx/securityFixes.test.ts",
        # + the security hunks of backend/src/server.ts (see SERVER_SECURITY below)
    ]),
    ("02-test-hygiene", "Tests: align stale RBAC assertions with committed code; mock the LLM SDK; isolated DB fixture", [
        "backend/src/test/promptGovernance.test.ts",
        "backend/src/test/prompts/*",
        "backend/src/test/workflows/phase1.rbac.test.ts",
    ]),
    ("03-emergency-locks-proposal", "Proposal (off by default): durable emergency autonomy locks + migration 94", [
        "backend/src/shared/emergencyLocks/*",
        "backend/src/test/i18nfx/emergencyLocks.test.ts",
        "db_migrations/94_*",
        "db_migrations/tests/94_*",
    ]),
    ("04-i18nfx-backend", "i18n/FX backend (flag-gated OFF): preferences, translation, ISO 4217 display catalogue, FX rates, migration 93", [
        "backend/package.json", "backend/package-lock.json",
        "backend/scripts/*", "backend/scripts/*/*",
        "backend/src/domains/fx/*", "backend/src/domains/fx/*/*",
        "backend/src/domains/localization/*", "backend/src/domains/localization/*/*",
        "backend/src/shared/i18nfx/*",
        "backend/src/workers/fxIngestionWorker.ts",
        "backend/src/services/agentCapability.service.ts",
        "backend/src/modules/prompts/GovernedPromptResolver.ts",
        "backend/src/domains/campaigns/campaignsV2Controller.ts",
        "backend/src/domains/campaigns/budgetTierProposal.ts",
        "backend/src/test/i18nfx/*",            # remaining i18nfx tests (specific ones matched earlier/later)
        "db_migrations/93_i18n_*", "db_migrations/tests/*",
        "docs/i18n-fx/reference/*",
        # + the i18n/FX hunks of backend/src/server.ts
    ]),
    ("05-campaign-spend-accuracy", "Campaigns: count each Meta campaign's spend once; per-currency boost spend (depends on 04)", [
        "backend/src/domains/campaigns/adsController.ts",
        "backend/src/domains/campaigns/spendAggregation.ts",
        "backend/src/test/i18nfx/spendAggregation.test.ts",
        "backend/src/test/i18nfx/insightsSpendController.test.ts",
    ]),
    ("06-frontend-i18nfx-foundation", "Frontend i18n/FX foundation: next-intl, language/currency controls, Money, preferences, en-US catalogue", [
        "frontend/package.json", "frontend/package-lock.json", "frontend/next.config.ts", "frontend/src/proxy.ts",
        "frontend/src/lib/api.ts",
        "frontend/src/i18n/*", "frontend/src/lib/i18nfx/*", "frontend/src/lib/i18nfx/*/*",
        "frontend/src/components/i18n/*", "frontend/src/components/tools/*", "frontend/src/components/finance/*",
        "frontend/src/components/settings/*",
        "frontend/src/components/Header.tsx", "frontend/src/components/Sidebar.tsx", "frontend/src/components/Breadcrumbs.tsx",
        "frontend/src/components/ui/primitives/Drawer.tsx",
        "frontend/src/app/layout.tsx", "frontend/src/app/(dashboard)/layout.tsx",
        "frontend/messages/en-US.json", "frontend/messages/en-GB.json",
        "frontend/scripts/i18nfx-*/*", "frontend/scripts/i18nfx-*/*/*",
        "@USES_I18NFX",                          # pages that render Money / display preferences / translator
    ]),
    ("07-frontend-string-extraction", "Frontend: move UI text of all remaining modules into the en-US catalogue (English output unchanged)", [
        "frontend/src/*", "frontend/src/*/*", "frontend/src/*/*/*", "frontend/src/*/*/*/*", "frontend/src/*/*/*/*/*",
        "frontend/src/*/*/*/*/*/*", "frontend/src/*/*/*/*/*/*/*",
    ]),
    ("08-machine-draft-catalogues", "Machine-draft UI catalogues (Preview, unreviewed) + local OPUS-MT translation service", [
        "frontend/messages/*.json",
        "translation-service/*", "translation-service/*/*", "translation-service/*/*/*", "translation-service/*/*/*/*",
        "docs/i18n-fx/review-sheets/*",
    ]),
    ("09-docs", "Docs: implementation report, proposals, screenshots, this split tooling", [
        "docs/*", "docs/*/*", "docs/*/*/*", "docs/*/*/*/*",
    ]),
]

SERVER = "backend/src/server.ts"
SECURITY_LINE = re.compile(r"checkAiTokenQuota, (generate|analyze)|agentOpsGuard, requireOperationsAccess, scopeGuard\('read:analytics'")


def git(*args: str, env: dict | None = None, text: bool = True, input: str | bytes | None = None) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, env=env, check=True, capture_output=True, text=text, input=input).stdout


def server_security_version() -> str:
    """HEAD's server.ts plus ONLY the security changes (AI quota on AI routes, operations guards)."""
    head = git("show", f"HEAD:{SERVER}").splitlines(keepends=True)
    final = (ROOT / SERVER).read_text("utf-8").splitlines(keepends=True)

    def key(line: str) -> str | None:                      # route identity: method + path
        m = re.match(r"app\.(get|post|put|patch|delete)\('([^']+)'", line.strip())
        return f"{m.group(1)} {m.group(2)}" if m else None

    final_routes = {key(l): l for l in final if key(l) and SECURITY_LINE.search(l)}
    out, done = [], set()
    for line in head:
        k = key(line)
        if k in final_routes:
            out.append(final_routes[k]); done.add(k)
        elif line.startswith("import { getResourceUsage, getTokenQuota, getStorageQuota, purchaseStorageAddon }"):
            out.append(line.replace("purchaseStorageAddon }", "purchaseStorageAddon, checkAiTokenQuota }"))
        else:
            out.append(line)
    missing = set(final_routes) - done
    if missing:
        sys.exit(f"security routes not found in HEAD server.ts: {missing}")
    return "".join(out)


def uses_i18nfx(path: str) -> bool:
    if not path.startswith("frontend/src/app/") or not path.endswith(".tsx"):
        return False
    try:
        src = (ROOT / path).read_text("utf-8")
    except FileNotFoundError:
        return False
    return bool(re.search(r"@/components/(i18n|tools|finance|settings)/|@/lib/i18nfx/(displayPrefs|client|campaignMoney|money)", src))


def assign(path: str) -> str:
    # Exact paths win over wildcards in any set; then wildcards/markers in set order.
    for name, _, pats in SETS:
        if path in pats:
            return name
    for name, _, pats in SETS:
        for p in pats:
            if p == "@USES_I18NFX":
                if uses_i18nfx(path):
                    return name
            elif any(c in p for c in "*?[") and fnmatch.fnmatchcase(path, p):
                return name
    sys.exit(f"unassigned path: {path}")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.patch"):
        old.unlink()
    with tempfile.TemporaryDirectory() as td:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(td) / "index")}
        # Full target: HEAD + every change in the working tree (gitignore respected).
        git("read-tree", "HEAD", env=env)
        git("add", "-A", "--", ".", env=env)
        target_tree = git("write-tree", env=env).strip()
        changed = [l.split("\t", 1)[1] for l in git("diff", "--cached", "--name-status", "--no-renames", "HEAD", env=env).splitlines()]
        status = {l.split("\t", 1)[1]: l.split("\t", 1)[0] for l in git("diff", "--cached", "--name-status", "--no-renames", "HEAD", env=env).splitlines()}

        groups: dict[str, list[str]] = {name: [] for name, _, _ in SETS}
        for p in changed:
            groups["04-i18nfx-backend" if p == SERVER else assign(p)].append(p)

        # Build the series on a fresh index.
        git("read-tree", "HEAD", env=env)
        prev = git("write-tree", env=env).strip()
        sec_blob = git("hash-object", "-w", "--stdin", input=server_security_version()).strip()
        mode = "100644"
        summary = []
        for name, title, _ in SETS:
            paths = groups[name]
            if name == "01-security-fixes":
                git("update-index", "--add", "--cacheinfo", f"{mode},{sec_blob},{SERVER}", env=env)
            for p in paths:
                if status[p] == "D":
                    git("update-index", "--force-remove", "--", p, env=env)
                else:
                    git("add", "-f", "--", p, env=env)
            tree = git("write-tree", env=env).strip()
            patch = subprocess.run(["git", "diff", "--binary", "--no-renames", prev, tree], cwd=ROOT, check=True, capture_output=True).stdout
            files = git("diff", "--name-only", "--no-renames", prev, tree).split()
            stat = git("diff", "--shortstat", "--no-renames", prev, tree).strip()
            (OUT / f"{name}.patch").write_bytes(patch)
            summary.append((name, title, len(files), stat, files))
            prev = tree

        if prev != target_tree:
            sys.exit(f"FAILED: series result {prev} != working tree {target_tree}")

    lines = ["# Patch sets (generated by build_patchsets.py; apply in order on top of main)", "",
             f"Verified: applying 01..{len(SETS):02d} in order to HEAD reproduces the working tree exactly (tree {target_tree}).", "",
             "| # | Patch | Files | Size |", "|---|---|---|---|"]
    for name, title, n, stat, _ in summary:
        lines.append(f"| {name[:2]} | **{name}** — {title} | {n} | {stat} |")
    lines += ["", "## Files per patch set", ""]
    for name, _, n, _, files in summary:
        lines.append(f"<details><summary>{name} ({n})</summary>\n")
        lines += [f"- `{f}`" for f in files]
        lines.append("\n</details>\n")
    (OUT / "PATCHSETS.md").write_text("\n".join(lines) + "\n", "utf-8")
    for name, title, n, stat, _ in summary:
        print(f"{name:34} {n:4} files  {stat}")
    print(f"OK: series == working tree ({target_tree})")


if __name__ == "__main__":
    main()
