#!/bin/zsh
# Accuracy pass for UI catalogues, one locale at a time (8 GB RAM: one model loaded at a time).
#   1. forward model: dry-run draft of every missing key (whole-unit masked drafting, retries of
#      automated-audit and local-review withholds; rejected outputs are never brought back);
#   2. reverse model: back-translation QE of the new candidates + a deterministic catalogue sample;
#   3. apply_drafts.py: merge only candidates that pass every check AND the QE gate; audit.
#   4. weights downloaded by this script are deleted again (they stay pinned in models.lock.json).
# Resumable: a finished locale leaves $OUT/<locale>.done. Disk floor enforced before downloads.
#
# Usage: TS_TOKEN_FILE=... OUT=... MIN_CHRF=35 accuracy_pipeline.zsh "ar-SA ar fwd-model rev-model rev-lang" ...
set -u
TS=${0:A:h:h}
OUT=${OUT:?set OUT}
TOKEN=$(cat ${TS_TOKEN_FILE:?set TS_TOKEN_FILE})
START=${TS_START:?set TS_START (script that starts the service with one model)}
MIN_CHRF=${MIN_CHRF:-35}
RETRY_REVIEWED_FLAG=${RETRY_REVIEWED:-1}; [[ $RETRY_REVIEWED_FLAG == 1 ]] && RETRY_REVIEWED_FLAG=--retry-reviewed || RETRY_REVIEWED_FLAG=""
FLOOR_GB=${FLOOR_GB:-4}
LOG=$OUT/pipeline.log
mkdir -p $OUT
log() { print -r -- "$(date '+%H:%M:%S') $*" | tee -a $LOG; }
free_gb() { df -g / | awk 'NR==2{print $4}'; }
have() { ls $TS/models/$1/*/model.safetensors >/dev/null 2>&1; }

ensure() { # model -> 0 if usable; sets FETCHED+=model when downloaded here
  have $1 && return 0
  if (( $(free_gb) < FLOOR_GB + 1 )); then log "SKIP download $1: free $(free_gb) GB"; return 1; fi
  log "download $1"
  (cd $TS && .venv/bin/python scripts/download_models.py $1 --resolve --min-free-gb $FLOOR_GB) >> $LOG 2>&1 || { log "FAILED download $1"; return 1; }
  if ! have $1 && ls $TS/models/$1/*/pytorch_model.bin >/dev/null 2>&1; then
    (cd $TS && .venv/bin/python scripts/convert_to_safetensors.py $1) >> $LOG 2>&1 || { log "FAILED convert $1"; rm -rf $TS/models/$1; return 1; }
  fi
  FETCHED+=($1)
}

SPECS=("$@"); FETCHED=()
# Weights fetched here are deleted as soon as no later locale of this run needs them, so a model
# shared by consecutive locales (e.g. one multi-target model for bn-BD and ur-PK) is fetched once.
prune() { # index of the locale just finished
  local -a later=(); local j
  for (( j = $1 + 1; j <= $#SPECS; j++ )); do later+=(${${=SPECS[j]}[3]} ${${=SPECS[j]}[4]}); done
  local -a keep=()
  for m in $FETCHED; do
    if (( ${later[(Ie)$m]} )); then keep+=($m); else rm -rf $TS/models/$m; log "removed weights of $m (pinned in models.lock.json)"; fi
  done
  FETCHED=($keep)
}
for (( i = 1; i <= $#SPECS; i++ )); do
  (( i > 1 )) && prune $((i - 1))   # also after a locale that failed part-way
  spec=$SPECS[i]
  a=(${=spec}); loc=$a[1]; lang=$a[2]; fwd=$a[3]; rev=$a[4]; rlang=${a[5]:-$lang}
  [[ -e $OUT/$loc.done ]] && { log "skip $loc (done)"; continue; }
  if [[ ! -s $OUT/dry-$loc.json ]]; then
    ensure $fwd || continue
    $START $fwd 4 >> $LOG 2>&1 || { log "service failed for $fwd"; continue; }
    log "draft $loc with $fwd"
    (cd $TS && TS_INTERNAL_TOKEN=$TOKEN .venv/bin/python -u scripts/draft_ui_catalog.py --locale $loc --lang $lang --model $fwd \
        --only-missing --retry-automated ${=RETRY_REVIEWED_FLAG} --dry-run $OUT/dry-$loc.json) >> $LOG 2>&1 || { log "FAILED draft $loc"; continue; }
  fi
  ensure $rev || continue
  $START $rev 2 >> $LOG 2>&1 || { log "service failed for $rev"; continue; }
  log "QE $loc with $rev"
  (cd $TS && TS_INTERNAL_TOKEN=$TOKEN .venv/bin/python -u scripts/backtranslate_qe.py --locale $loc --lang $rlang --model $rev \
      --input $OUT/dry-$loc.json --out $OUT/qe-new-$loc.json) >> $LOG 2>&1 || { log "FAILED QE new $loc"; continue; }
  (cd $TS && TS_INTERNAL_TOKEN=$TOKEN .venv/bin/python -u scripts/backtranslate_qe.py --locale $loc --lang $rlang --model $rev \
      --catalog --sample 600 --out $OUT/qe-before-$loc.json) >> $LOG 2>&1 || log "FAILED QE sample $loc"
  (cd $TS && .venv/bin/python -I scripts/apply_drafts.py --locale $loc --dry $OUT/dry-$loc.json --qe $OUT/qe-new-$loc.json \
      --model $fwd --min-chrf $MIN_CHRF --report $OUT/apply-$loc.json) >> $LOG 2>&1 || { log "FAILED apply $loc"; continue; }
  (cd $TS && .venv/bin/python -I scripts/audit_ui_catalogs.py $loc) >> $LOG 2>&1
  (cd $TS && TS_INTERNAL_TOKEN=$TOKEN .venv/bin/python -u scripts/backtranslate_qe.py --locale $loc --lang $rlang --model $rev \
      --catalog --sample 600 --out $OUT/qe-after-$loc.json) >> $LOG 2>&1 || log "FAILED QE after $loc"
  prune $i
  touch $OUT/$loc.done
  log "done $loc (free $(free_gb) GB)"
done
pkill -f "uvicorn --factory app.main:app_factory"
for m in $FETCHED; do rm -rf $TS/models/$m; log "removed weights of $m (pinned in models.lock.json)"; done
log "pipeline finished"
