#!/usr/bin/env python3
"""Back-translation quality estimation (QE) for UI catalogue drafts.

Each drafted message is translated back to English with a licensed reverse model
(e.g. opus-mt-hi-en) and compared with the en-US source using chrF++ (sacrebleu).
The score is an AUTOMATED ESTIMATE only:
  * a low score is a strong hint of a meaning error or hallucination;
  * a high score does NOT prove the translation is right (ambiguous words survive the
    round trip: "engagement" -> "सगाई" (betrothal) -> "engagement");
  * it is never reported as accuracy and never replaces human review.

Placeholders, tags and ICU syntax are removed from both sides before scoring.

Usage (MT service, or --llm-base-url for a local LLM server; the reverse model must differ from the drafter):
  TS_INTERNAL_TOKEN=... python scripts/backtranslate_qe.py --locale hi-IN --lang hi --model opus-mt-hi-en \
      [--input dry-run.json | --catalog] --out qe.json
"""
from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from draft_ui_catalog import REPO, SRC, flatten, split_icu  # noqa: E402

import sacrebleu  # noqa: E402


def text_only(msg: str) -> str:
    try:
        return " ".join(t.strip() for k, t in split_icu(msg) if k == "t" and t.strip())
    except ValueError:
        return msg


def back_translate(url: str, token: str, model: str, lang: str, texts: list[str]) -> list[str]:
    out: list[str] = []
    for i in range(0, len(texts), 16):
        chunk = texts[i: i + 16]
        req = urllib.request.Request(
            f"{url}/v1/translate", method="POST",
            data=json.dumps({"source_lang": lang, "target_lang": "en", "model_id": model, "segments": chunk}).encode(),
            headers={"X-Internal-Token": token, "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=900) as r:  # noqa: S310 (localhost service)
            out.extend(json.loads(r.read())["translations"])
        print(f"\r{len(out)}/{len(texts)}", end="", flush=True)
    print()
    return out


def back_translate_llm(base_url: str, model: str, lang: str, texts: list[str], allow_hosts: list[str]) -> list[str]:
    """Reverse translation by a local OpenAI-compatible LLM server (company machine, report §32).
    Literal on purpose: the point is to expose meaning drift, not to produce good English."""
    import llm_draft as ld  # noqa: PLC0415
    ld.check_endpoint(base_url, allow_hosts)
    call = ld.openai_backend(base_url, model, os.environ.get("LLM_API_KEY"), 900, 0.0, 4096)
    system = (f"Translate each {lang} user-interface string into English as literally as possible, keeping its "
              "exact meaning, even if the result sounds odd. Do not correct or improve anything. "
              'Reply with only a JSON object mapping each id to its English translation.')
    out: list[str] = []
    for i in range(0, len(texts), 20):
        chunk = texts[i: i + 20]
        got = ld.parse_reply(call(system, json.dumps({"strings": [{"id": str(n), "text": t} for n, t in enumerate(chunk)]},
                                                     ensure_ascii=False)))
        out.extend(got.get(str(n), "") for n in range(len(chunk)))
        print(f"\r{len(out)}/{len(texts)}", end="", flush=True)
    print()
    return out


def chrf(hyp: str, ref: str) -> float:
    return round(sacrebleu.sentence_chrf(hyp.lower(), [ref.lower()], word_order=2).score, 1)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--locale", required=True)
    ap.add_argument("--lang", required=True)
    ap.add_argument("--model", required=True, help="reverse (X->en) model id")
    ap.add_argument("--input", help="dry-run JSON from draft_ui_catalog.py ({key: {source, output, reason}})")
    ap.add_argument("--catalog", action="store_true", help="score every translated entry of the locale catalogue")
    ap.add_argument("--extra", help="JSON {key: output} of further candidates to score (e.g. rejected outputs)")
    ap.add_argument("--sample", type=int, default=0, help="with --catalog: score a deterministic sample of N entries")
    ap.add_argument("--always", default="shell.", help="with --sample: key prefixes always included (comma-separated)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--url", default=os.environ.get("TS_URL", "http://127.0.0.1:8088"))
    ap.add_argument("--llm-base-url", help="back-translate with this local OpenAI-compatible LLM server instead of the MT service")
    ap.add_argument("--allow-host", action="append", default=[], help="with --llm-base-url: internal non-loopback host to allow")
    a = ap.parse_args()

    src = {f"{ns}.{k}": v for ns, msgs in json.loads(SRC.read_text("utf-8")).items() if not ns.startswith("_")
           for k, v in flatten(msgs).items()}
    items: dict[str, tuple[str, str]] = {}
    if a.input:
        dry = json.loads(Path(a.input).read_text("utf-8"))
        drafters = {v.get("model") for v in dry.values() if v.get("model")}
        if a.model in drafters:
            sys.exit(f"reverse model {a.model} also drafted these strings: a model agrees with itself, so its "
                     "back-translation hides its own errors; use a different reverse model")
        for k, v in dry.items():
            if v.get("output") and not v.get("reason"):
                # a context-expanded source (draft_ui_catalog.contextualize) is what was translated
                items[k] = (v.get("mt_source") or v["source"], v["output"])
    if a.catalog:
        cat = json.loads((REPO / "frontend" / "messages" / f"{a.locale}.json").read_text("utf-8"))
        for ns, msgs in cat.items():
            if ns.startswith("_"):
                continue
            for k, v in flatten(msgs).items():
                if f"{ns}.{k}" in src:
                    items.setdefault(f"{ns}.{k}", (src[f"{ns}.{k}"], v))
    if a.extra:
        for k, v in json.loads(Path(a.extra).read_text("utf-8")).items():
            if k in src:
                items[f"extra:{k}"] = (src[k], v)
    keys = [k for k, (s, o) in items.items() if any(c.isalpha() for c in text_only(o))]
    if a.sample:
        import hashlib  # noqa: PLC0415
        pref = tuple(filter(None, a.always.split(",")))
        ranked = sorted((k for k in keys if not k.startswith(pref)), key=lambda k: hashlib.sha256(k.encode()).hexdigest())
        keys = [k for k in keys if k.startswith(pref)] + ranked[: a.sample]
    uniq = list(dict.fromkeys(text_only(items[k][1]) for k in keys))
    if a.llm_base_url:
        bt = dict(zip(uniq, back_translate_llm(a.llm_base_url, a.model, a.lang, uniq, a.allow_host)))
    else:
        bt = dict(zip(uniq, back_translate(a.url, os.environ["TS_INTERNAL_TOKEN"], a.model, a.lang, uniq)))
    res = {}
    for k in keys:
        s, o = items[k]
        b = bt[text_only(o)]
        res[k] = {"source": s, "output": o, "back_translation": b, "chrf": chrf(b, text_only(s))}
    scores = [v["chrf"] for k, v in res.items() if not k.startswith("extra:")]
    summary = {"locale": a.locale, "reverse_model": a.model, "n": len(scores), "sampled": bool(a.sample),
               "median_chrf": statistics.median(scores) if scores else None,
               "share_below_30": round(sum(x < 30 for x in scores) / len(scores), 3) if scores else None}
    Path(a.out).write_text(json.dumps({"summary": summary, "items": res}, ensure_ascii=False, indent=1), "utf-8")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
