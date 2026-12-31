"""Model registry.

Static catalogue of the models this service knows about, joined with
models.lock.json, which pins each model to an exact Hugging Face commit and
records the sha256 of every file that was reviewed and downloaded.

A model can only be loaded when:
  * it is listed in TS_ENABLED_MODELS,
  * it has a lock entry (revision + file hashes), and
  * every locked file is present on disk with the recorded sha256.
Remote code (IndicTrans2) is executed only from those verified local files.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, replace
from pathlib import Path


@dataclass(frozen=True)
class ModelSpec:
    model_id: str
    family: str             # marian | indictrans2 | m2m100 | madlad
    hf_repo: str
    license: str
    pairs: tuple[tuple[str, str], ...]
    trust_remote_code: bool
    approx_disk_mb: int
    # Files fetched from the repo. Weight files prefer safetensors where the repo has them.
    allow_patterns: tuple[str, ...]
    notes: str = ""


_MARIAN_FILES = ("config.json", "generation_config.json", "model.safetensors", "pytorch_model.bin", "source.spm",
                 "target.spm", "tokenizer_config.json", "vocab.json", "special_tokens_map.json", "README.md")

INDIC_EN_PAIRS = (("hi", "en"),)
EN_INDIC_PAIRS = (("en", "hi"),)

# Service language codes served by m2m100-418m (the adapter maps fil -> tl and pt-PT -> pt).
M2M_TARGETS = ("ar", "bn", "de", "es", "fil", "fr", "hi", "id", "it", "ja", "ko", "ms", "nl", "pl", "pt", "pt-PT",
               "ru", "sw", "th", "tr", "ur", "vi", "zh")

CATALOGUE: dict[str, ModelSpec] = {
    "opus-mt-en-ar": ModelSpec(
        model_id="opus-mt-en-ar", family="marian", hf_repo="Helsinki-NLP/opus-mt-en-ar",
        license="Apache-2.0", pairs=(("en", "ar"),), trust_remote_code=False, approx_disk_mb=310,
        allow_patterns=("config.json", "generation_config.json", "pytorch_model.bin", "source.spm", "target.spm",
                        "tokenizer_config.json", "vocab.json", "README.md"),
        notes="Target needs language token >>ara<< (multi-target ar group). License per HF model card metadata; "
              "upstream OPUS-MT/Tatoeba releases cite CC-BY-4.0 - legal to confirm.",
    ),
    "opus-mt-ar-en": ModelSpec(
        model_id="opus-mt-ar-en", family="marian", hf_repo="Helsinki-NLP/opus-mt-ar-en",
        license="Apache-2.0", pairs=(("ar", "en"),), trust_remote_code=False, approx_disk_mb=310,
        allow_patterns=("config.json", "generation_config.json", "pytorch_model.bin", "source.spm", "target.spm",
                        "tokenizer_config.json", "vocab.json", "README.md"),
    ),
    "opus-mt-en-hi": ModelSpec(
        model_id="opus-mt-en-hi", family="marian", hf_repo="Helsinki-NLP/opus-mt-en-hi",
        license="Apache-2.0", pairs=(("en", "hi"),), trust_remote_code=False, approx_disk_mb=320,
        allow_patterns=("config.json", "generation_config.json", "pytorch_model.bin", "source.spm", "target.spm",
                        "tokenizer_config.json", "vocab.json", "README.md"),
        notes="Ungated alternative to IndicTrans2 for en->hi. License per HF model card; legal to confirm.",
    ),
    "opus-mt-hi-en": ModelSpec(
        model_id="opus-mt-hi-en", family="marian", hf_repo="Helsinki-NLP/opus-mt-hi-en",
        license="Apache-2.0", pairs=(("hi", "en"),), trust_remote_code=False, approx_disk_mb=320,
        allow_patterns=("config.json", "generation_config.json", "pytorch_model.bin", "source.spm", "target.spm",
                        "tokenizer_config.json", "vocab.json", "README.md"),
    ),
    "opus-mt-tc-big-en-ar": ModelSpec(
        model_id="opus-mt-tc-big-en-ar", family="marian", hf_repo="Helsinki-NLP/opus-mt-tc-big-en-ar",
        license="CC-BY-4.0", pairs=(("en", "ar"),), trust_remote_code=False, approx_disk_mb=500,
        allow_patterns=("config.json", "generation_config.json", "model.safetensors", "source.spm", "target.spm",
                        "tokenizer_config.json", "vocab.json", "special_tokens_map.json", "README.md"),
        notes="Larger Tatoeba-Challenge model; candidate to replace opus-mt-en-ar. CC-BY-4.0 requires attribution.",
    ),
    # --- Release 1 European / East Asian pairs (added 2026-12-24) ---------------------------------
    # All ungated Helsinki-NLP repos with no remote code. Licences are taken from each repo's model
    # card metadata; upstream OPUS-MT/Tatoeba releases cite CC-BY-4.0, so attribution applies and
    # legal must confirm. Every pair stays PENDING_HUMAN_REVIEW in backend routing.
    **{
        mid: ModelSpec(
            model_id=mid, family="marian", hf_repo=f"Helsinki-NLP/{mid}", license=lic, pairs=(pair,),
            trust_remote_code=False, approx_disk_mb=mb, allow_patterns=_MARIAN_FILES, notes=notes,
        )
        for mid, lic, pair, mb, notes in (
            ("opus-mt-tc-big-en-fr", "CC-BY-4.0", ("en", "fr"), 500, "Tatoeba-Challenge tc-big; attribution required."),
            ("opus-mt-fr-en", "Apache-2.0", ("fr", "en"), 320, ""),
            ("opus-mt-tc-big-en-es", "CC-BY-4.0", ("en", "es"), 500, "Tatoeba-Challenge tc-big; attribution required."),
            ("opus-mt-es-en", "Apache-2.0", ("es", "en"), 330, ""),
            ("opus-mt-en-de", "CC-BY-4.0", ("en", "de"), 320, "Attribution required."),
            ("opus-mt-de-en", "Apache-2.0", ("de", "en"), 320, ""),
            ("opus-mt-en-nl", "Apache-2.0", ("en", "nl"), 320,
             "Added 2026-12-25 for the nl-NL preview. Model card: Apache-2.0; upstream OPUS-MT cites CC-BY-4.0 (legal to confirm). Legacy .bin only: converted to safetensors after the static pickle scan."),
            ("opus-mt-tc-big-en-pt", "CC-BY-4.0", ("en", "pt"), 500,
             "Multi-target (pob/por); the adapter forces >>pob<< (Brazilian Portuguese) for pt-BR."),
            ("opus-mt-ROMANCE-en", "Apache-2.0", ("pt", "en"), 330,
             "Multi-source Romance->en model; used for pt->en because no dedicated pt->en OPUS-MT exists."),
            ("opus-tatoeba-en-ja", "Apache-2.0", ("en", "ja"), 170,
             "Weak: model card reports Tatoeba-test BLEU 15.2 / chrF 0.258. Only available commercially "
             "licensed en->ja OPUS model; drafts need full native review. (opus-mt-en-jap targets "
             "Jaruara, not Japanese, and must never be used.)"),
            ("opus-mt-ja-en", "Apache-2.0", ("ja", "en"), 320, ""),
            ("opus-mt-en-zh", "Apache-2.0", ("en", "zh"), 330,
             "Multi-target Chinese group; the adapter forces >>cmn_Hans<< (Simplified, Mandarin) for zh-Hans-CN."),
            ("opus-mt-zh-en", "CC-BY-4.0", ("zh", "en"), 330, "Attribution required."),
        )
    },
    # --- Global expansion (added 2026-12-25): UI-catalogue drafting for preview locales -------------
    # Licence = the repo's model-card metadata on 2026-12-25 (Hugging Face API); upstream OPUS-MT /
    # Tatoeba releases cite CC-BY-4.0, so attribution applies and legal must confirm. All ungated, no
    # remote code. Weights are pinned in models.lock.json; legacy .bin files are statically scanned and
    # converted to safetensors before first load. Draft output is MACHINE_DRAFT_UNREVIEWED only.
    **{
        mid: ModelSpec(
            model_id=mid, family="marian", hf_repo=f"Helsinki-NLP/{mid}", license=lic, pairs=(pair,),
            trust_remote_code=False, approx_disk_mb=mb, allow_patterns=_MARIAN_FILES, notes=notes,
        )
        for mid, lic, pair, mb, notes in (
            ("opus-mt-tc-big-en-it", "CC-BY-4.0", ("en", "it"), 460, "Tatoeba-Challenge tc-big; attribution required."),
            ("opus-mt-en-ru", "Apache-2.0", ("en", "ru"), 310, ""),
            ("opus-mt-tc-big-en-tr", "CC-BY-4.0", ("en", "tr"), 470, "Tatoeba-Challenge tc-big; attribution required."),
            ("opus-mt-tc-big-en-ko", "CC-BY-4.0", ("en", "ko"), 420, "Tatoeba-Challenge tc-big; attribution required."),
            ("opus-mt-en-id", "Apache-2.0", ("en", "id"), 300, ""),
            ("opus-mt-en-vi", "Apache-2.0", ("en", "vi"), 300, ""),
            ("opus-mt-en-he", "Apache-2.0", ("en", "he"), 320, "Hebrew (RTL)."),
            ("opus-mt-en-uk", "Apache-2.0", ("en", "uk"), 310, ""),
            ("opus-mt-en-sv", "Apache-2.0", ("en", "sv"), 300, ""),
        )
    },
    # --- Accuracy pass (added 2026-12-26) -------------------------------------------------------------
    # Licence = repo model-card metadata on 2026-12-26 (Hugging Face API). Ungated, no remote code.
    # The X->en models are used ONLY for back-translation quality estimation of UI drafts
    # (scripts/backtranslate_qe.py); they never produce user-facing text.
    **{
        mid: ModelSpec(
            model_id=mid, family="marian", hf_repo=f"Helsinki-NLP/{mid}", license=lic, pairs=(pair,),
            trust_remote_code=False, approx_disk_mb=mb, allow_patterns=_MARIAN_FILES, notes=notes,
        )
        for mid, lic, pair, mb, notes in (
            ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc", "Apache-2.0", ("en", "hi"), 960,
             "Multi-target Indic model; the adapter forces >>hin<<. Model card eng-hin: Tatoeba BLEU 28.1, "
             "newstest2014 BLEU 24.0, FLORES-200 BLEU 34.4 / chrF 0.588 (opus-mt-en-hi: Tatoeba 16.1, newstest2014 9.9). "
             "Training data includes Bible text: register must be checked in review."),
            ("opus-mt-it-en", "Apache-2.0", ("it", "en"), 300, "Back-translation QE only."),
            ("opus-mt-ru-en", "CC-BY-4.0", ("ru", "en"), 300, "Back-translation QE only. Attribution required."),
            ("opus-mt-tr-en", "Apache-2.0", ("tr", "en"), 300, "Back-translation QE only."),
            ("opus-mt-id-en", "Apache-2.0", ("id", "en"), 300, "Back-translation QE only."),
            ("opus-mt-tc-big-he-en", "CC-BY-4.0", ("he", "en"), 480, "Back-translation QE only. Attribution required."),
            ("opus-mt-uk-en", "Apache-2.0", ("uk", "en"), 300, "Back-translation QE only."),
            ("opus-mt-sv-en", "Apache-2.0", ("sv", "en"), 300, "Back-translation QE only."),
            ("opus-mt-nl-en", "Apache-2.0", ("nl", "en"), 300, "Back-translation QE only."),
        )
    },
    # --- 30-locale catalogue (added 2026-12-26, ZoikoVertex_Global_Language_Dropdown v1.0) -----------
    # Licence = repo model-card metadata on 2026-12-26 (Hugging Face API). Ungated, no remote code.
    # Forward models draft UI catalogues (MACHINE_DRAFT_UNREVIEWED); X->en models are used only for
    # back-translation quality estimation. None of these pairs is offered by the content Translator.
    **{
        mid: ModelSpec(
            model_id=mid, family="marian", hf_repo=f"Helsinki-NLP/{mid}", license=lic, pairs=pairs,
            trust_remote_code=False, approx_disk_mb=mb, allow_patterns=_MARIAN_FILES, notes=notes,
        )
        for mid, lic, pairs, mb, notes in (
            ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-sla", "Apache-2.0", (("en", "pl"),), 960,
             "Multi-target Slavic model; the adapter forces >>pol<< for pl-PL. No per-pair score on the model card."),
            ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mkh", "Apache-2.0", (("en", "vi"),), 950,
             "Multi-target Mon-Khmer model; >>vie<< for vi-VN. Model card eng-vie: FLORES-200 BLEU 42.6 / chrF 0.600. "
             "Replaces opus-mt-en-vi, whose draft was rejected on 2026-12-25."),
            ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul", "Apache-2.0", (("en", "th"), ("en", "ms")), 970,
             "Generic multilingual model: the only Apache-2.0 OPUS-MT option for Thai; also tried for Malay (>>zsm_Latn<<) "
             "No per-pair score published: expect weak output. Korean is NOT a target of this model (draft rejected 2026-12-27)."),
            ("opus-mt-en-sw", "Apache-2.0", (("en", "sw"),), 300, "Single-target Swahili model (sw-KE)."),
            ("opus-mt-en-tl", "Apache-2.0", (("en", "fil"),), 300,
             "Tagalog model used for Filipino (fil-PH), whose standard is Tagalog-based. Model card: Tatoeba BLEU 26.6 / chrF 0.577."),
            ("opus-mt-pl-en", "Apache-2.0", (("pl", "en"),), 310, "Back-translation QE only."),
            ("opus-mt-vi-en", "Apache-2.0", (("vi", "en"),), 290, "Back-translation QE only."),
            ("opus-mt-th-en", "Apache-2.0", (("th", "en"),), 310, "Back-translation QE only."),
            ("opus-mt-ko-en", "Apache-2.0", (("ko", "en"),), 320, "Back-translation QE only."),
            ("opus-mt-bn-en", "Apache-2.0", (("bn", "en"),), 310, "Back-translation QE only."),
            ("opus-mt-ur-en", "Apache-2.0", (("ur", "en"),), 310, "Back-translation QE only."),
            ("opus-mt-tl-en", "Apache-2.0", (("fil", "en"),), 300, "Back-translation QE only (Tagalog source)."),
            ("opus-mt-mul-en", "Apache-2.0", (("ms", "en"), ("sw", "en")), 310,
             "Multi-source model; back-translation QE only for Malay and Swahili (no dedicated ms->en / sw->en OPUS-MT)."),
        )
    },
    # --- Accuracy phase 4 (added 2026-12-27, report §30) ----------------------------------------------
    # Replacements for drafts that failed local sample review (ru-RU 40 %, sw-KE 57 %, ms-MY mostly
    # untranslated). Licence = repo model-card metadata on 2026-12-27 (Hugging Face API). Ungated, no
    # remote code. UI-catalogue drafting only: none of these pairs is offered by the content Translator.
    **{
        mid: ModelSpec(
            model_id=mid, family="marian", hf_repo=f"Helsinki-NLP/{mid}", license=lic, pairs=pairs,
            trust_remote_code=False, approx_disk_mb=mb, allow_patterns=_MARIAN_FILES, notes=notes,
        )
        for mid, lic, pairs, mb, notes in (
            ("opus-mt-tc-big-en-zle", "CC-BY-4.0", (("en", "ru"),), 480,
             "Tatoeba-Challenge tc-big East Slavic model; the adapter forces >>rus<<. Model card eng-rus: FLORES-101 "
             "devtest chrF 0.597 / BLEU 32.7, newstest2019 BLEU 31.8 (opus-mt-en-ru: newstest2019 BLEU 27.1). "
             "Attribution required."),
            ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-bnt", "Apache-2.0", (("en", "sw"),), 960,
             "Multi-target Bantu model; the adapter forces >>swa<< (the token of the model card's eng-swa results: "
             "NTREX-128 BLEU 33.4, Tatoeba BLEU 32.7). Training data includes Bible text: register must be checked."),
            ("opus-mt-en-map", "Apache-2.0", (("en", "ms"),), 310,
             "Multi-target Austronesian model; the adapter forces >>zsm_Latn<< (Standard Malay). Model card: "
             "Tatoeba eng-msa BLEU 31.1 / chrF 0.565."),
        )
    },
    "indictrans2-en-indic-dist-200m": ModelSpec(
        model_id="indictrans2-en-indic-dist-200m", family="indictrans2", hf_repo="ai4bharat/indictrans2-en-indic-dist-200M",
        license="MIT", pairs=EN_INDIC_PAIRS, trust_remote_code=True, approx_disk_mb=900,
        allow_patterns=("config.json", "generation_config.json", "model.safetensors", "pytorch_model.bin",
                        "configuration_indictrans.py", "modeling_indictrans.py", "tokenization_indictrans.py",
                        "dict.SRC.json", "dict.TGT.json", "model.SRC", "model.TGT", "special_tokens_map.json",
                        "tokenizer_config.json", "README.md"),
    ),
    "indictrans2-indic-en-dist-200m": ModelSpec(
        model_id="indictrans2-indic-en-dist-200m", family="indictrans2", hf_repo="ai4bharat/indictrans2-indic-en-dist-200M",
        license="MIT", pairs=INDIC_EN_PAIRS, trust_remote_code=True, approx_disk_mb=900,
        allow_patterns=("config.json", "generation_config.json", "model.safetensors", "pytorch_model.bin",
                        "configuration_indictrans.py", "modeling_indictrans.py", "tokenization_indictrans.py",
                        "dict.SRC.json", "dict.TGT.json", "model.SRC", "model.TGT", "special_tokens_map.json",
                        "tokenizer_config.json", "README.md"),
    ),
    # Report 31: M2M100-418M (MIT), one many-to-many model for every UI-catalogue language. Used for
    # benchmarking against the per-locale OPUS-MT models, for the locales that have no usable
    # OPUS-MT model (ko, ms) and as an independent second model for back-translation checks.
    # The repo ships only pytorch_model.bin; scripts/convert_to_safetensors.py scans it statically
    # and stores fp16 safetensors (0.97 GB) to respect the 3 GB disk floor; loaded as fp32.
    "m2m100-418m": ModelSpec(
        model_id="m2m100-418m", family="m2m100", hf_repo="facebook/m2m100_418M",
        license="MIT", pairs=tuple(("en", t) for t in M2M_TARGETS) + tuple((t, "en") for t in M2M_TARGETS),
        trust_remote_code=False, approx_disk_mb=1940,
        allow_patterns=("config.json", "generation_config.json", "model.safetensors", "pytorch_model.bin",
                        "sentencepiece.bpe.model", "vocab.json", "tokenizer_config.json", "special_tokens_map.json",
                        "README.md"),
        notes="Weaker than tc-big OPUS-MT on most high-resource pairs (published FLORES-101 spBLEU); "
              "evaluated per locale before any use (report 31).",
    ),
    "madlad400-3b-mt": ModelSpec(
        model_id="madlad400-3b-mt", family="madlad", hf_repo="google/madlad400-3b-mt",
        license="Apache-2.0", pairs=(("en", "hi"), ("hi", "en"), ("en", "ar"), ("ar", "en")),
        trust_remote_code=False, approx_disk_mb=12000, allow_patterns=(),
        notes="Not installable on this host (about 12 GB, 8 GB RAM). Listed for routing only; never loaded.",
    ),
}

# Variant targets served by existing multi-target models (30-locale catalogue, 2026-12-26). The
# adapter selects the target token per variant (app/adapters.py _MARIAN_VARIANT_TOKEN).
for _mid, _extra in {
    "opus-mt-tc-big-en-pt": (("en", "pt-PT"),),
    "opus-mt-en-zh": (("en", "zh-Hant"),),
    "opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc": (("en", "bn"), ("en", "ur")),
    "opus-mt-zh-en": (("zh-Hant", "en"),),
    "opus-mt-ROMANCE-en": (("pt-PT", "en"),),
    # UI-catalogue evaluation only (phase 3, report §30): not Content Translator pairs.
    "opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul": (("en", "ja"), ("en", "zh"), ("en", "zh-Hant")),
}.items():
    CATALOGUE[_mid] = replace(CATALOGUE[_mid], pairs=CATALOGUE[_mid].pairs + _extra)


@dataclass
class LockEntry:
    revision: str
    files: dict[str, str]           # relative path -> sha256
    reviewed_remote_code: dict[str, str]  # .py file -> sha256 a human approved


def load_lock(lock_file: Path) -> dict[str, LockEntry]:
    if not lock_file.exists():
        return {}
    raw = json.loads(lock_file.read_text("utf-8"))
    out: dict[str, LockEntry] = {}
    for mid, e in (raw.get("models") or {}).items():
        out[mid] = LockEntry(revision=e["revision"], files=dict(e.get("files") or {}),
                             reviewed_remote_code=dict(e.get("reviewed_remote_code") or {}))
    return out


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class IntegrityError(RuntimeError):
    pass


def verify_model_files(model_dir: Path, spec: ModelSpec, lock: LockEntry) -> Path:
    """Check every locked file's sha256. Returns the local directory to load from."""
    root = model_dir / spec.model_id / lock.revision
    if not root.is_dir():
        raise IntegrityError(f"{spec.model_id}: files for revision {lock.revision} not found")
    if not lock.files:
        raise IntegrityError(f"{spec.model_id}: lock entry lists no files")
    for rel, expected in lock.files.items():
        p = (root / rel).resolve()
        if root.resolve() not in p.parents:
            raise IntegrityError(f"{spec.model_id}: path escapes model dir: {rel}")
        if not p.is_file():
            raise IntegrityError(f"{spec.model_id}: missing {rel}")
        if sha256_file(p) != expected:
            raise IntegrityError(f"{spec.model_id}: sha256 mismatch for {rel}")
    # Every .py on disk must be locked AND explicitly reviewed (no unreviewed remote code).
    for py in root.rglob("*.py"):
        rel = str(py.relative_to(root))
        if not spec.trust_remote_code:
            raise IntegrityError(f"{spec.model_id}: unexpected code file {rel}")
        if rel not in lock.files or lock.reviewed_remote_code.get(rel) != lock.files[rel]:
            raise IntegrityError(f"{spec.model_id}: remote code {rel} has not been reviewed at this hash")
    return root
