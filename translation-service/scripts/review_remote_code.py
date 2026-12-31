#!/usr/bin/env python3
"""Static review aid for a model's remote code (IndicTrans2 ships *.py files
that transformers runs with trust_remote_code=True).

It NEVER imports or executes the files. It parses each one with `ast` and
reports, for a human reviewer:
  * sha256 of every .py file (what --approve-remote-code will lock),
  * every import,
  * calls that need a reason to exist in model code: process execution,
    network access, dynamic code (eval/exec/compile/__import__/importlib),
    deserialisation (pickle, torch.load, numpy.load allow_pickle), file
    writes/deletes, environment access, and Hub downloads at load time.

A clean report is NOT an approval. Approval is a person reading the code and
then running:  python scripts/download_models.py --approve-remote-code <model_id>

Usage:
  python scripts/review_remote_code.py models/<model_id>/<revision>  [--json out.json]
Exit code: 0 = nothing flagged, 1 = findings to review, 2 = unparsable file.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import sys
from pathlib import Path

# (module-or-object prefix, attribute) patterns, matched on dotted call names.
FLAG_CALLS = {
    "process": ("os.system", "os.popen", "os.exec", "os.spawn", "subprocess.", "pty.", "commands."),
    "network": ("socket.", "urllib.", "requests.", "http.client", "httpx.", "aiohttp.", "ftplib.", "smtplib.",
                "huggingface_hub.hf_hub_download", "huggingface_hub.snapshot_download", "hf_hub_download", "snapshot_download",
                "cached_file", "cached_path"),
    "dynamic_code": ("eval", "exec", "compile", "__import__", "importlib.import_module", "importlib.util", "runpy.", "marshal.loads"),
    "deserialisation": ("pickle.load", "pickle.loads", "cPickle.", "dill.", "joblib.load", "torch.load", "shelve.", "yaml.load"),
    "filesystem_write": ("os.remove", "os.unlink", "os.rmdir", "shutil.rmtree", "shutil.move", "os.rename", "os.chmod", "os.chown"),
    "environment": ("os.environ", "os.getenv", "os.putenv", "sys.path"),
}
FLAG_IMPORTS = {"subprocess", "socket", "urllib", "requests", "httpx", "aiohttp", "pickle", "dill", "marshal", "ctypes",
                "importlib", "runpy", "shutil", "pty", "multiprocessing", "ftplib", "smtplib", "webbrowser"}


def dotted(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = dotted(node.value)
        return f"{base}.{node.attr}" if base else node.attr
    if isinstance(node, ast.Call):
        return dotted(node.func)
    return ""


def review_file(path: Path) -> dict:
    src = path.read_bytes()
    out: dict = {"file": path.name, "sha256": hashlib.sha256(src).hexdigest(), "imports": [], "findings": []}
    try:
        tree = ast.parse(src.decode("utf-8"), filename=str(path))
    except (SyntaxError, UnicodeDecodeError) as e:
        out["error"] = f"unparsable: {e}"
        return out
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for a in node.names:
                out["imports"].append(a.name)
                if a.name.split(".")[0] in FLAG_IMPORTS:
                    out["findings"].append({"line": node.lineno, "kind": "import", "detail": a.name})
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            out["imports"].append(mod + ":" + ",".join(a.name for a in node.names))
            if mod.split(".")[0] in FLAG_IMPORTS:
                out["findings"].append({"line": node.lineno, "kind": "import", "detail": mod})
        elif isinstance(node, ast.Call):
            name = dotted(node.func)
            for kind, pats in FLAG_CALLS.items():
                if any(name == p or name.startswith(p) or name.endswith("." + p) for p in pats):
                    out["findings"].append({"line": node.lineno, "kind": kind, "detail": name})
            # numpy.load(..., allow_pickle=True)
            if name.endswith("load") and any(k.arg == "allow_pickle" and isinstance(k.value, ast.Constant) and k.value.value is True for k in node.keywords):
                out["findings"].append({"line": node.lineno, "kind": "deserialisation", "detail": f"{name}(allow_pickle=True)"})
            # open(..., "w"/"a"/"x")
            if name == "open" and len(node.args) > 1 and isinstance(node.args[1], ast.Constant) and isinstance(node.args[1].value, str) and any(m in node.args[1].value for m in "wax"):
                out["findings"].append({"line": node.lineno, "kind": "filesystem_write", "detail": f"open(mode={node.args[1].value!r})"})
        elif isinstance(node, ast.Attribute) and dotted(node).startswith("os.environ"):
            out["findings"].append({"line": node.lineno, "kind": "environment", "detail": "os.environ"})
    # de-duplicate (os.environ attribute + call)
    seen = set()
    out["findings"] = [f for f in out["findings"] if not ((f["line"], f["kind"], f["detail"]) in seen or seen.add((f["line"], f["kind"], f["detail"])))]
    out["imports"] = sorted(set(out["imports"]))
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("model_dir", type=Path)
    ap.add_argument("--json", type=Path)
    a = ap.parse_args()
    files = sorted(a.model_dir.rglob("*.py"))
    if not files:
        print(f"No .py files under {a.model_dir}: nothing to review.")
        return 0
    reports = [review_file(f) for f in files]
    status = 2 if any("error" in r for r in reports) else (1 if any(r["findings"] for r in reports) else 0)
    for r in reports:
        print(f"\n== {r['file']}  sha256={r['sha256']}")
        if "error" in r:
            print(f"   ERROR {r['error']}")
            continue
        print(f"   imports: {', '.join(r['imports']) or '-'}")
        for f in r["findings"]:
            print(f"   line {f['line']:>5}  {f['kind']:<17} {f['detail']}")
        if not r["findings"]:
            print("   no flagged calls")
    print("\nA clean report is not an approval: read every file, then run\n"
          "  python scripts/download_models.py --approve-remote-code <model_id>")
    if a.json:
        a.json.write_text(json.dumps({"model_dir": str(a.model_dir), "status": status, "files": reports}, indent=2), "utf-8")
    return status


if __name__ == "__main__":
    sys.exit(main())
