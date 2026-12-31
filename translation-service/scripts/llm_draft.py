#!/usr/bin/env python3
"""Context-aware LLM drafting of UI catalogues (report §32.4) — portable to a company GPU machine.

The model sees whole messages with their context (namespace, key, module, the sense of every
glossary term the string contains, wrong renderings to avoid, do-not-translate names, ICU
placeholders, the locale's register) and, as examples, only HUMAN-REVIEWED translation-memory
entries of the same locale. Machine drafts are never shown as examples.

Every output goes through the same validators as the MT drafter (draft_ui_catalog.suspicious:
script, digits, forbidden renderings, protected names, negation, symbols, …) plus ICU checks
(identical argument names/tags; plural branches limited to the language's CLDR categories and
including `other`). A failing output is withheld with its reason; nothing is repaired.

The result is a dry-run report in the format apply_drafts.py and backtranslate_qe.py already read
({key: {source, output, reason, previous, ...}}), so the existing gates still decide what is merged:
QE threshold, risk policy (high-risk strings stay English below grade A/B), human-reviewed
protection. Nothing here writes a catalogue.

Backends
  openai  an OpenAI-compatible /v1/chat/completions server running the model locally
          (vLLM, SGLang, llama.cpp `llama-server`, TGI). Only loopback hosts are allowed unless
          --allow-host names an internal host explicitly: catalogue text is proprietary and must
          not be sent to an external API.
  mock    deterministic offline backend for tests and dry runs of the plumbing.

Resumable: every model answer is cached in a JSONL file keyed by (prompt version, model, locale,
key, source); re-running skips cached keys. Use --max-items to draft a sample first.

Usage
  python scripts/llm_draft.py --locale de-DE --backend openai --base-url http://127.0.0.1:8000/v1 \
      --model Qwen/Qwen3.6-27B --out work/de-DE.dry.json [--keys serverErrors.,campaigns.] [--max-items 200]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import draft_ui_catalog as dc  # noqa: E402
import quality_policy as qp  # noqa: E402
import translation_memory as tmm  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
PROFILES = ROOT / "pipeline" / "locale_profiles.json"
GLOSSARY = ROOT / "glossary" / "glossary.json"
PROMPT_VERSION = "llm-ui-v1"
LOOPBACK = {"127.0.0.1", "localhost", "::1"}
PLURAL_RX = re.compile(r"\{\s*[\w.]+\s*,\s*(plural|selectordinal)\s*,")
SELECTOR_RX = re.compile(r"(?:^|[\s}])(=\d+|zero|one|two|few|many|other)\s*\{")


# ── context ──────────────────────────────────────────────────────────────────────────────────

def load_profiles(path: Path = PROFILES) -> dict:
    return json.loads(path.read_text("utf-8"))["locales"]


def load_glossary(path: Path = GLOSSARY) -> dict:
    return json.loads(path.read_text("utf-8"))


def _term_rx(term: str) -> re.Pattern:
    return re.compile(rf"(?<![A-Za-z]){re.escape(term)}(?![a-z])", re.I)


def glossary_notes(source: str, lang: str, glossary: dict) -> dict:
    """Glossary facts that apply to one source string."""
    terms = []
    for t in glossary["terms"]:
        forms = [t["term"], *t.get("forms", [])] if isinstance(t.get("forms"), list) else [t["term"]]
        if any(_term_rx(f).search(source) for f in forms):
            note = {"term": t["term"], "sense": t.get("sense") or t.get("note") or t.get("domain")}
            if t.get("product_decision"):
                note["product_decision"] = t["product_decision"]
            terms.append(note)
    avoid = []
    fr = glossary.get("forbidden_renderings", {})
    for f in fr.get("entries", fr if isinstance(fr, list) else []):
        if f.get("lang") != lang or not f.get("rendering"):
            continue
        if f.get("unless_source_contains") and f["unless_source_contains"].lower() in source.lower():
            continue
        rx = f.get("term_pattern") or rf"\b{re.escape(f['term'])}"
        if re.search(rx, source, re.I):
            avoid.append({"term": f["term"], "wrong_rendering": f["rendering"], "it_means": f.get("actual_meaning")})
    keep = []
    for group in glossary.get("do_not_translate", {}).values():
        for name in (group.get("terms", []) if isinstance(group, dict) else []):
            if re.search(rf"(?<![A-Za-z]){re.escape(name)}(?![A-Za-z])", source):
                keep.append(name)
    return {"terms": terms, "avoid": avoid, "keep_verbatim": sorted(set(keep))}


def reviewed_examples(locale: str, src: dict[str, str], repo: Path = REPO) -> dict[str, dict]:
    """Human-reviewed TM entries {key: {source, target}} whose English is still current — the only
    examples a prompt may use (machine drafts never are)."""
    out = {}
    for k, e in tmm.load_tm(locale, repo)["entries"].items():
        if e.get("state") != "human_reviewed" or not e.get("target") or k not in src:
            continue
        if e.get("source_sha") != tmm.sha(src[k]):
            continue                      # reviewed against older English: stale, not an example
        out[k] = {"source": src[k], "target": e["target"]}
    return out


def pick_examples(items: list[dict], examples: dict[str, dict], limit: int = 6) -> list[dict]:
    """Reviewed examples sharing a namespace or a glossary term with the batch."""
    if not examples:
        return []
    nss = {i["key"].split(".", 1)[0] for i in items}
    terms = {t["term"].lower() for i in items for t in i["context"]["terms"]}
    scored = []
    for k, e in examples.items():
        s = (k.split(".", 1)[0] in nss) + sum(t in e["source"].lower() for t in terms)
        if s:
            scored.append((-s, k, e))
    return [{"source": e["source"], "translation": e["target"]} for _s, _k, e in sorted(scored)[:limit]]


def build_item(fk: str, source: str, lang: str, glossary: dict) -> dict:
    mt, rule = dc.contextualize(fk, source)
    ph = dc.placeholder_signature(source)
    item = {"id": fk, "key": fk, "source": source, "context": glossary_notes(source, lang, glossary)}
    if rule:
        item["context"]["sense_hint"] = f"In this product the string means: {mt}"
        item["context_rule"] = rule
    if ph and ph != ("unparseable",) and (ph[0] or ph[1]):
        item["context"]["placeholders"] = list(ph[0]) + list(ph[1])
    return item


def system_prompt(locale: str, prof: dict) -> str:
    variant = prof.get("variant", "")
    return "\n".join([
        f"You translate the user interface of ZoikoVertex, an enterprise platform for governed AI agents, "
        f"campaigns, publishing, compliance and billing, from English into {prof['language']} ({variant}).",
        f"Register: {prof.get('register', 'neutral formal')}. {prof.get('notes', '')}".strip(),
        "Rules:",
        "1. Translate the meaning for a UI in this product, using the key and context. Keep it as short as the English allows.",
        "2. Copy ICU placeholders such as {name} or {count, number} and tags such as <b></b> exactly; never translate text inside braces before the first comma.",
        f"3. For ICU plural messages write one branch per {prof['language']} plural category: {', '.join(prof.get('plural', ['other']))} (keep explicit =N branches). Always include other.",
        "4. Keep every 'keep_verbatim' name, product/plan name, acronym, number, URL, currency code and symbol unchanged.",
        "5. Use the glossary 'sense' of each term; never use a listed 'wrong_rendering'.",
        "6. Keep letter case style (ALL CAPS stays all caps where the script has case; sentence case labels stay sentence case).",
        "7. Do not add explanations, quotes or notes. If a string must stay in English (e.g. a code), return it unchanged.",
        'Reply with only a JSON object mapping each "id" to its translation.',
    ])


def user_prompt(items: list[dict], examples: list[dict]) -> str:
    payload = {"strings": [{k: v for k, v in i.items() if k in ("id", "source", "context")} for i in items]}
    if examples:
        payload["reviewed_examples"] = examples
    return json.dumps(payload, ensure_ascii=False)


# ── backends ─────────────────────────────────────────────────────────────────────────────────

def check_endpoint(base_url: str, allow_hosts: list[str]) -> None:
    host = urllib.parse.urlparse(base_url).hostname or ""
    if host not in LOOPBACK and host not in allow_hosts:
        raise SystemExit(f"refusing to send catalogue text to {host!r}: only a local model server is allowed "
                         f"(pass --allow-host {host} if it is an internal company host)")


def openai_backend(base_url: str, model: str, api_key: str | None, timeout: float, temperature: float, max_tokens: int):
    url = base_url.rstrip("/") + "/chat/completions"

    def call(system: str, user: str) -> str:
        body = {"model": model, "temperature": temperature, "seed": 7, "max_tokens": max_tokens,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers)
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    return json.loads(r.read())["choices"][0]["message"]["content"]
            except urllib.error.HTTPError as e:
                if e.code in (429, 503) and attempt < 3:
                    time.sleep(5 * (attempt + 1))
                    continue
                raise
        raise RuntimeError("unreachable")
    return call


def mock_backend(fail_ids: set[str] = frozenset()):
    """Offline: returns '[xx] source' with placeholders intact (or a broken one for fail_ids)."""
    def call(system: str, user: str) -> str:
        strings = json.loads(user)["strings"]
        out = {}
        for s in strings:
            out[s["id"]] = "BROKEN" if s["id"] in fail_ids else s["source"]
        return "```json\n" + json.dumps(out, ensure_ascii=False) + "\n```"
    return call


def parse_reply(text: str) -> dict[str, str]:
    """The first JSON object in a reply (models sometimes wrap it in ``` fences or reasoning)."""
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S)
    start = text.find("{")
    while start != -1:
        depth, in_str, esc = 0, False, False
        for i in range(start, len(text)):
            c = text[i]
            if in_str:
                esc = (c == "\\" and not esc)
                if c == '"' and not esc:
                    in_str = False
                elif c != "\\":
                    esc = False
                continue
            if c == '"':
                in_str = True
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    try:
                        obj = json.loads(text[start: i + 1])
                        if isinstance(obj, dict):
                            return {str(k): v for k, v in obj.items() if isinstance(v, str)}
                    except json.JSONDecodeError:
                        pass
                    break
        start = text.find("{", start + 1)
    return {}


# ── validation ───────────────────────────────────────────────────────────────────────────────

def plural_problem(source: str, out: str, prof: dict) -> str | None:
    if not PLURAL_RX.search(source):
        return None
    allowed = set(prof.get("plural", ["other"]))
    sel = SELECTOR_RX.findall(out)
    bad = sorted({s for s in sel if not s.startswith("=") and s not in allowed})
    if bad:
        return f"plural categories not used by {prof['language']}: {bad}"
    if "other" not in sel:
        return "plural without an 'other' branch"
    return None


def validate(source: str, out: str | None, lang: str, prof: dict) -> str | None:
    if out is None:
        return "no output for this id"
    out = out.strip()
    if not out:
        return "empty output"
    if dc.placeholder_signature(out) != dc.placeholder_signature(source):
        return "ICU placeholders or tags differ from the source"
    if out == source.strip() and re.search(r"[A-Za-z]{4,}", re.sub(r"\{[^}]*\}", "", source)):
        return "returned the English source unchanged"
    pr = plural_problem(source, out, prof)
    if pr:
        return pr
    # Text checks run on the message without its placeholders (names are Latin by design).
    strip = lambda s: re.sub(r"\{[^{}]*\}", " ", s)  # noqa: E731
    return dc.suspicious(strip(source), strip(out), lang)


# ── run ──────────────────────────────────────────────────────────────────────────────────────

def cache_key(model: str, locale: str, fk: str, source: str) -> str:
    return hashlib.sha256("\x1f".join([PROMPT_VERSION, model, locale, fk, source]).encode()).hexdigest()[:24]


def load_cache(path: Path) -> dict[str, dict]:
    out = {}
    if path.exists():
        for line in path.read_text("utf-8").splitlines():
            if line.strip():
                rec = json.loads(line)
                out[rec["ck"]] = rec
    return out


def select_keys(locale: str, src: dict[str, str], keys: str | None, include_existing: bool, repo: Path = REPO) -> list[str]:
    cat_path = repo / "frontend" / "messages" / f"{locale}.json"
    existing: set[str] = set()
    if cat_path.exists() and not include_existing:
        cat = json.loads(cat_path.read_text("utf-8"))
        existing = set(qp._flat({k: v for k, v in cat.items() if not k.startswith("_")}))
    protected = qp.human_reviewed_keys(locale, repo)
    prefixes = tuple(filter(None, (keys or "").split(",")))
    return [k for k in src if k not in existing and k not in protected and (not prefixes or k.startswith(prefixes))]


def run(locale: str, call, model: str, out: Path, cache_path: Path, keys: str | None = None,
        include_existing: bool = False, max_items: int | None = None, batch: int = 20,
        repo: Path = REPO, profiles: dict | None = None, glossary: dict | None = None, log=print) -> dict:
    profiles = profiles or load_profiles()
    prof = profiles[locale]
    if prof.get("overlay_of") and not keys:
        raise SystemExit(f"{locale} is an overlay of {prof['overlay_of']}: pass --keys with the keys it overrides")
    lang = locale.split("-")[0]
    glossary = glossary or load_glossary()
    en = json.loads((repo / "frontend" / "messages" / "en-US.json").read_text("utf-8"))
    src = qp._flat({k: v for k, v in en.items() if not k.startswith("_")})
    todo = select_keys(locale, src, keys, include_existing, repo)
    if max_items:
        todo = todo[:max_items]
    cache = load_cache(cache_path)
    examples = reviewed_examples(locale, src, repo)
    system = system_prompt(locale, prof)
    items = [build_item(fk, src[fk], lang, glossary) for fk in todo]
    pending = [i for i in items if cache_key(model, locale, i["key"], i["source"]) not in cache]
    log(f"{locale}: {len(items)} keys, {len(items) - len(pending)} cached, {len(pending)} to draft")
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    with cache_path.open("a", encoding="utf-8") as fh:
        for b in range(0, len(pending), batch):
            chunk = pending[b: b + batch]
            t0 = time.time()
            reply = call(system, user_prompt(chunk, pick_examples(chunk, examples)))
            got = parse_reply(reply)
            for i in chunk:
                rec = {"ck": cache_key(model, locale, i["key"], i["source"]), "key": i["key"],
                       "output": got.get(i["id"]), "model": model, "prompt": PROMPT_VERSION,
                       "seconds": round((time.time() - t0) / len(chunk), 3)}
                cache[rec["ck"]] = rec
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            fh.flush()
            log(f"  {min(b + batch, len(pending))}/{len(pending)}")
    report = {}
    for i in items:
        rec = cache[cache_key(model, locale, i["key"], i["source"])]
        reason = validate(i["source"], rec.get("output"), lang, prof)
        entry = {"source": i["source"], "output": (rec.get("output") or "").strip(), "reason": reason,
                 "previous": None, "model": model, "prompt": PROMPT_VERSION}
        if i.get("context_rule"):
            entry["context_rule"] = i["context_rule"]
        risk = qp.high_risk(i["key"], i["source"])
        if risk:
            entry["high_risk"] = risk
        report[i["key"]] = entry
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", "utf-8")
    ok = sum(1 for e in report.values() if not e["reason"])
    log(f"{locale}: {ok}/{len(report)} passed automatic checks -> {out}")
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--locale", required=True)
    ap.add_argument("--backend", choices=["openai", "mock"], required=True)
    ap.add_argument("--base-url", default=os.environ.get("LLM_BASE_URL", "http://127.0.0.1:8000/v1"))
    ap.add_argument("--allow-host", action="append", default=[], help="internal non-loopback model host to allow")
    ap.add_argument("--model", required=True, help="model name as served (also recorded in the report)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--cache", help="JSONL cache (default: <out>.cache.jsonl)")
    ap.add_argument("--keys", help="comma-separated key prefixes")
    ap.add_argument("--include-existing", action="store_true", help="also draft keys the catalogue already has (for comparison)")
    ap.add_argument("--max-items", type=int)
    ap.add_argument("--batch", type=int, default=20)
    ap.add_argument("--temperature", type=float, default=0.0)
    ap.add_argument("--max-tokens", type=int, default=4096)
    ap.add_argument("--timeout", type=float, default=600)
    a = ap.parse_args()
    if a.backend == "openai":
        check_endpoint(a.base_url, a.allow_host)
        call = openai_backend(a.base_url, a.model, os.environ.get("LLM_API_KEY"), a.timeout, a.temperature, a.max_tokens)
    else:
        call = mock_backend()
    out = Path(a.out)
    run(a.locale, call, a.model, out, Path(a.cache) if a.cache else out.with_suffix(".cache.jsonl"),
        keys=a.keys, include_existing=a.include_existing, max_items=a.max_items, batch=a.batch)


if __name__ == "__main__":
    main()
