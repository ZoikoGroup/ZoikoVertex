# ZoikoVertex translation service (internal)

A self-hosted machine translation service built on FastAPI. Only the ZoikoVertex backend calls it, using a shared token. Browsers never call it. It stores no text and logs no content: only model ids, sizes and timings are logged.

| Status | |
|---|---|
| Local development | Working with OPUS-MT en↔ar on CPU (macOS arm64) |
| Sandbox | Not deployed |
| Production | **Not approved.** Every language pair is `PENDING_HUMAN_REVIEW` |

## Models

| model_id | Pairs | Licence | Installed here | Notes |
|---|---|---|---|---|
| `opus-mt-en-ar` | en→ar | Apache-2.0 per the HF model card. Upstream OPUS-MT releases cite CC-BY-4.0, so **legal must confirm** | Yes, rev `03087980…` | Needs the `>>ara<<` target token (added by the adapter) |
| `opus-mt-ar-en` | ar→en | Same as above | Yes, rev `c5b2a50d…` | |
| `indictrans2-en-indic-dist-200m` | en→hi | MIT | **No.** Disk space too low | Needs `trust_remote_code`. The code must be reviewed and approved first |
| `indictrans2-indic-en-dist-200m` | hi→en | MIT | **No.** Disk space too low | Same as above |
| `madlad400-3b-mt` | en↔hi, en↔ar | Apache-2.0 | Never on this host | About 12 GB, which an 8 GB RAM machine cannot run. Listed for routing only |

## Safety model

* **Approved catalogue only.** The service can only download or load a model listed in `app/registry.py`.
* **Pinned and hash-checked.** `models.lock.json` pins each model to one Hugging Face commit and records the sha256 of every file. Before each load, the service re-hashes every file. A missing, extra or modified file blocks the load (HTTP 503 `MODEL_INTEGRITY`).
* **No pickle at runtime.** The OPUS-MT repos only publish legacy `pytorch_model.bin` pickles, which `torch.load(weights_only=True)` refuses. `scripts/convert_to_safetensors.py` handles them in three steps:
  1. It statically walks every pickle opcode without executing it. Only `collections.OrderedDict`, `torch.*Storage` and `torch._utils._rebuild_tensor_v2` / `_rebuild_parameter` are allowed.
  2. Only if that scan is clean does it load the weights.
  3. It writes `model.safetensors`, records the original `.bin` hash as provenance, and deletes the `.bin`.

  Both OPUS-MT files passed the scan: they reference only `OrderedDict`, `FloatStorage` and `_rebuild_tensor_v2`.
* **Remote code needs approval.** A `*.py` file runs only after someone has read it and run `--approve-remote-code <model_id>`, which records its exact hash. A changed file blocks loading.
* **Offline at runtime.** `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1` and `local_files_only=True` are all set.
* **Limits.** Segment count, characters per segment, total characters, generation length (capped at about twice the input tokens), a concurrency semaphore, queue timeout (429) and request timeout (503). After a timeout, capacity is released only when the model call has actually finished.
* **Locked-down API.** Every `/v1` route requires `X-Internal-Token`, compared in constant time. There are no `/docs` or `/openapi.json` endpoints. The service binds to 127.0.0.1 by default.

## Install (local)

```bash
cd translation-service
python3.12 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt          # torch CPU wheel, about 1 GB installed
# download (pins the current commit on first run), then convert pickles:
.venv/bin/python scripts/download_models.py --resolve opus-mt-en-ar opus-mt-ar-en
.venv/bin/python scripts/convert_to_safetensors.py opus-mt-en-ar opus-mt-ar-en
# IndicTrans2 (when disk allows): download, READ the .py files, then approve
.venv/bin/python scripts/download_models.py --resolve indictrans2-en-indic-dist-200m
.venv/bin/python scripts/download_models.py --approve-remote-code indictrans2-en-indic-dist-200m
```

`download_models.py` refuses to start if fewer than 3 GB would remain free afterwards. Change this with `--min-free-gb`.

## Run

```bash
export TS_INTERNAL_TOKEN="$(python3 -c 'import secrets;print(secrets.token_urlsafe(32))')"
TS_ENABLED_MODELS=opus-mt-en-ar,opus-mt-ar-en TS_DEVICE=cpu \
  .venv/bin/uvicorn --factory app.main:app_factory --host 127.0.0.1 --port 8088
```

The backend needs the same value in `TRANSLATION_SERVICE_TOKEN`, plus `TRANSLATION_SERVICE_URL=http://127.0.0.1:8088`.

| Variable | Default | Meaning |
|---|---|---|
| `TS_INTERNAL_TOKEN` | (required, ≥24 chars) | Shared secret |
| `TS_ENABLED_MODELS` | empty | Comma-separated model ids |
| `TS_DEVICE` | `cpu` | `cpu`, `mps`, `cuda` or `auto` |
| `TS_CONCURRENCY` | 1 | Simultaneous generations |
| `TS_MAX_SEGMENTS` / `TS_MAX_SEGMENT_CHARS` / `TS_MAX_TOTAL_CHARS` | 64 / 1200 / 12000 | Request limits |
| `TS_REQUEST_TIMEOUT_S` / `TS_QUEUE_TIMEOUT_S` | 55 / 5 | Timeouts |
| `TS_MAX_NEW_TOKENS` / `TS_NUM_BEAMS` | 512 / 4 | Generation settings |
| `TS_MODEL_DIR` / `TS_LOCK_FILE` | `./models`, `./models.lock.json` | Paths |
| `TS_PRELOAD` | false | Load enabled models at startup |

## API

* `GET /health`: liveness.
* `GET /ready`: 200 when at least one model is enabled.
* `GET /v1/capabilities` returns `{models:[{model_id,family,revision,license,pairs,enabled,loaded,device}]}`.
* `POST /v1/detect {text}` returns `{language,confidence,candidates,method}`. The detector is a script heuristic. Confidence is below 0.8 when unsure, and the backend then asks the user to pick the source language.
* `POST /v1/translate {source_lang,target_lang,model_id,segments[]}` returns `{model_id,revision,translations[],device,latency_ms}`.

## Tests and benchmark

```bash
.venv/bin/python -m pytest -q tests          # 12 tests, no torch or model needed
TS_INTERNAL_TOKEN=... .venv/bin/python benchmark/run_benchmark.py \
  --flores-dir /path/to/flores200_dataset --n 100 --batch 4
```

Results are written to `benchmark/results/`. They contain automatic metrics only. COMET and human review are reported as `PENDING` and are never estimated.

## Docker

The `Dockerfile` builds a CPU image without models. Mount a prepared model directory at `/srv/models`, including `models.lock.json`. *This image has not been built or tested yet.*
