#!/usr/bin/env bash
# Company-machine runner for the context-aware translation pipeline (report §32.6).
# Every step is local: models are served on 127.0.0.1 by vLLM, catalogue text never leaves the host.
# Nothing here commits, pushes, deploys or enables a locale; merged drafts stay MACHINE_DRAFT_UNREVIEWED.
#
#   pipeline/company_machine.sh check
#   pipeline/company_machine.sh revision <repo>               # pinned revision (fails for excluded models)
#   pipeline/company_machine.sh fetch  <repo>                 # pinned revision from candidates.lock.json
#   pipeline/company_machine.sh serve  <repo> [tp]            # vLLM OpenAI-compatible server on :8000
#   pipeline/company_machine.sh bench  <repo> [locales]       # ui_bench run (default: all 24 catalogue locales)
#   pipeline/company_machine.sh sheets                        # blind review sheets for every benchmarked model
#   pipeline/company_machine.sh draft  <repo> <locale> [keys] # llm_draft -> work/<locale>.dry.json
#   pipeline/company_machine.sh qe     <reverse-repo> <locale> # LLM back-translation QE (reverse model != drafter)
#   pipeline/company_machine.sh apply  <locale> <drafter-repo> [min-chrf]  # existing gates, then TM sync + coverage
set -euo pipefail

TS="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$TS/.." && pwd)"
LOCK="$TS/pipeline/candidates.lock.json"
WORK="${WORK:-$TS/work}"
BENCH="${BENCH:-$TS/benchmark/results/company-$(date +%Y%m%d)}"
PORT="${PORT:-8000}"
URL="http://127.0.0.1:$PORT/v1"
PY="${PY:-python3}"
CATALOGUE_LOCALES="es-ES,fr-FR,de-DE,pt-BR,ar-SA,hi-IN,ja-JP,zh-Hans-CN,pt-PT,it-IT,nl-NL,ko-KR,zh-Hant-TW,sw-KE,id-ID,tr-TR,bn-BD,vi-VN,th-TH,pl-PL,ru-RU,ms-MY,ur-PK,fil-PH"

lock() { "$PY" - "$LOCK" "$1" "$2" <<'EOF'
import json, sys
d = json.load(open(sys.argv[1])); repo, field = sys.argv[2], sys.argv[3]
for x in d["drafting_candidates"] + d["qe_models"]:
    if x["repo"] == repo:
        print(x[field]); break
else:
    sys.exit(f"{repo} is not in candidates.lock.json (excluded or not shortlisted)")
EOF
}

case "${1:-}" in
  check)
    "$PY" -c 'import sys; assert sys.version_info >= (3, 10), "Python >= 3.10 required"'
    command -v nvidia-smi >/dev/null && nvidia-smi --query-gpu=name,memory.total --format=csv || echo "WARN: no NVIDIA GPU visible"
    df -h "$TS" | tail -1
    "$PY" -m pytest -q "$TS/tests"                      # validators, policy, TM, pipeline self-test
    ;;
  revision)
    lock "$2" revision ;;
  fetch)
    rev="$(lock "$2" revision)"
    # Weights only from the pinned revision; no code is executed here.
    huggingface-cli download "$2" --revision "$rev"
    ;;
  serve)
    rev="$(lock "$2" revision)"
    echo "serving $2@$rev on 127.0.0.1:$PORT (no --trust-remote-code)"
    exec vllm serve "$2" --revision "$rev" --host 127.0.0.1 --port "$PORT" \
      --tensor-parallel-size "${3:-1}" --max-model-len "${MAX_LEN:-16384}" --served-model-name "$2"
    ;;
  bench)
    "$PY" "$TS/benchmark/ui_bench.py" run --model "$2" --base-url "$URL" --locales "${3:-$CATALOGUE_LOCALES}" --out-dir "$BENCH/raw"
    ;;
  sheets)
    "$PY" "$TS/benchmark/ui_bench.py" export-qe --out-dir "$BENCH/raw" --dest "$BENCH/metricx-input"
    "$PY" "$TS/benchmark/ui_bench.py" sheets --out-dir "$BENCH/raw" --dest "$BENCH/review"
    ;;
  draft)
    mkdir -p "$WORK"
    "$PY" "$TS/scripts/llm_draft.py" --locale "$3" --backend openai --base-url "$URL" --model "$2" \
      --out "$WORK/$3.dry.json" ${4:+--keys "$4"}
    ;;
  qe)
    "$PY" "$TS/scripts/backtranslate_qe.py" --locale "$3" --lang "${3%%-*}" --model "$2" --llm-base-url "$URL" \
      --input "$WORK/$3.dry.json" --out "$WORK/$3.qe.json"
    ;;
  apply)
    "$PY" "$TS/scripts/apply_drafts.py" --locale "$2" --dry "$WORK/$2.dry.json" --qe "$WORK/$2.qe.json" \
      --model "$3" --min-chrf "${4:-35}" --report "$WORK/$2.apply.json"
    "$PY" "$TS/scripts/quality_policy.py" apply "$2"
    "$PY" "$TS/scripts/translation_memory.py" sync "$2"
    "$PY" "$TS/scripts/coverage_report.py" --out "$WORK/coverage.json"
    ;;
  *)
    sed -n '2,14p' "$0"; exit 2 ;;
esac
