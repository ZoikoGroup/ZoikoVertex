"""Model adapters. Heavy imports (torch/transformers) happen only when a model
is actually loaded, so the API, auth, limits and tests run without them."""
from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Protocol

from .registry import ModelSpec

# IndicTrans2 FLORES-style language tags.
_IT2_TAGS = {"en": "eng_Latn", "hi": "hin_Deva"}
# OPUS-MT multi-target models need a target-language token.
_MARIAN_TARGET_TOKEN = {
    "opus-mt-en-ar": ">>ara<<", "opus-mt-tc-big-en-ar": ">>ara<<",
    "opus-mt-tc-big-en-pt": ">>pob<<",      # Brazilian Portuguese (pt-BR)
    "opus-mt-en-zh": ">>cmn_Hans<<",        # Mandarin, Simplified script (zh-Hans-CN)
    "opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc": ">>hin<<",  # Hindi (hi-IN)
}
# Per-target tokens for multi-target models that serve more than one locale (30-locale catalogue,
# 2026-12-26). Keyed by (model_id, target_lang); a model's default above still applies otherwise.
_MARIAN_VARIANT_TOKEN = {
    ("opus-mt-tc-big-en-pt", "pt-PT"): ">>por<<",            # European Portuguese (pt-PT)
    ("opus-mt-en-zh", "zh-Hant"): ">>cmn_Hant<<",            # Mandarin, Traditional script (zh-Hant-TW)
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc", "hi"): ">>hin<<",
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc", "bn"): ">>ben<<",   # Bengali (bn-BD)
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-inc", "ur"): ">>urd<<",   # Urdu (ur-PK)
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-sla", "pl"): ">>pol<<",   # Polish (pl-PL)
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mkh", "vi"): ">>vie<<",   # Vietnamese (vi-VN)
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul", "th"): ">>tha<<",   # Thai (th-TH)
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul", "ms"): ">>zsm_Latn<<",  # Standard Malay (ms-MY)
    # Phase-3 evaluation against the current ja/zh models (report §30); replaces only on a clear QE gain.
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul", "ja"): ">>jpn<<",
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul", "zh"): ">>cmn_Hans<<",
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-mul", "zh-Hant"): ">>cmn_Hant<<",
    # Phase 4 (report §30): replacements for drafts that failed local sample review.
    ("opus-mt-tc-big-en-zle", "ru"): ">>rus<<",                          # Russian (ru-RU)
    ("opus-mt-tc-bible-big-deu_eng_fra_por_spa-bnt", "sw"): ">>swa<<",   # Swahili (sw-KE)
    ("opus-mt-en-map", "ms"): ">>zsm_Latn<<",                            # Standard Malay (ms-MY)
}


def marian_prefix(model_id: str, target: str) -> str | None:
    return _MARIAN_VARIANT_TOKEN.get((model_id, target), _MARIAN_TARGET_TOKEN.get(model_id))


# Han, kana, CJK punctuation and full-width forms. Japanese and Chinese are written without
# spaces between words; some OPUS/Tatoeba models emit SentencePiece word spaces anyway.
_CJK = "[\u3000-\u303f\u3040-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]"
_CJK_GAP = re.compile(f"(?<={_CJK})[ \t]+(?={_CJK})")


def join_cjk(text: str) -> str:
    """Remove spaces between two CJK characters (detokenisation only; Latin words, numbers and
    placeholder tokens keep their spacing)."""
    return _CJK_GAP.sub("", text)


class Adapter(Protocol):
    device: str

    def translate(self, segments: list[str], source: str, target: str) -> list[str]: ...


def pick_device(pref: str) -> str:
    import torch  # noqa: PLC0415

    if pref == "auto":
        if torch.cuda.is_available():
            return "cuda"
        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            return "mps"
        return "cpu"
    if pref == "mps" and not torch.backends.mps.is_available():
        return "cpu"
    if pref == "cuda" and not torch.cuda.is_available():
        return "cpu"
    return pref


class _Seq2Seq:
    """Shared generate() loop. One lock per model: HF models are not re-entrant-safe."""

    def __init__(self, model, tokenizer, device: str, max_new_tokens: int, num_beams: int):
        self.model = model
        self.tok = tokenizer
        self.device = device
        self.max_new_tokens = max_new_tokens
        self.num_beams = num_beams
        self._lock = threading.Lock()

    def _generate(self, inputs: list[str], **tok_kwargs) -> list[str]:
        import torch  # noqa: PLC0415

        with self._lock, torch.inference_mode():
            batch = self.tok(inputs, return_tensors="pt", padding=True, truncation=True, max_length=512, **tok_kwargs)
            batch = {k: v.to(self.device) for k, v in batch.items()}
            # Cap output length relative to input to stop degenerate repetition loops.
            cap = min(self.max_new_tokens, int(batch["input_ids"].shape[1] * 2) + 16)
            out = self.model.generate(**batch, max_new_tokens=cap, num_beams=self.num_beams,
                                      early_stopping=True)
            return [self._decode(seq) for seq in out]

    def _decode(self, seq) -> str:
        """Decode one output; a generated <unk> becomes U+FFFD instead of vanishing.

        Several OPUS-MT target vocabularies lack characters such as capital Ú/Í/Ó or the em
        dash. skip_special_tokens would delete them silently ("Última" -> "ltima"); a visible
        replacement character is caught by the quality checks instead (report §30)."""
        unk = self.tok.unk_token_id
        ids = [int(i) for i in seq]
        if unk is None or unk not in ids:
            return self.tok.decode(ids, skip_special_tokens=True, clean_up_tokenization_spaces=True)
        parts, cur = [], []
        for i in ids:
            if i == unk:
                parts.append(cur)
                cur = []
            else:
                cur.append(i)
        parts.append(cur)
        texts = [self.tok.decode(p, skip_special_tokens=True, clean_up_tokenization_spaces=True) for p in parts]
        return "\ufffd".join(texts).strip()


class MarianAdapter(_Seq2Seq):
    @classmethod
    def load(cls, spec: ModelSpec, path: Path, device: str, max_new_tokens: int, num_beams: int) -> "MarianAdapter":
        from transformers import MarianMTModel, MarianTokenizer  # noqa: PLC0415

        tok = MarianTokenizer.from_pretrained(str(path), local_files_only=True)
        model = MarianMTModel.from_pretrained(str(path), local_files_only=True, use_safetensors=True).to(device).eval()
        a = cls(model, tok, device, max_new_tokens, num_beams)
        a.spec = spec
        return a

    def translate(self, segments: list[str], source: str, target: str) -> list[str]:
        prefix = marian_prefix(self.spec.model_id, target)
        inputs = [f"{prefix} {s}" if prefix else s for s in segments]
        out = self._generate(inputs)
        return [join_cjk(o) for o in out] if target.split("-")[0] in ("ja", "zh") else out


class IndicTrans2Adapter(_Seq2Seq):
    """IndicTrans2 via its reviewed, hash-locked remote code loaded from local disk.

    Pre-processing is minimal (language tags only). The upstream IndicTransToolkit
    adds normalisation and transliteration; it is not installed here, which is
    acceptable for hi (native Devanagari) but is a documented limitation.
    """

    @classmethod
    def load(cls, spec: ModelSpec, path: Path, device: str, max_new_tokens: int, num_beams: int) -> "IndicTrans2Adapter":
        from transformers import AutoModelForSeq2SeqLM, AutoTokenizer  # noqa: PLC0415

        tok = AutoTokenizer.from_pretrained(str(path), local_files_only=True, trust_remote_code=True)
        model = AutoModelForSeq2SeqLM.from_pretrained(str(path), local_files_only=True, trust_remote_code=True).to(device).eval()
        a = cls(model, tok, device, max_new_tokens, num_beams)
        a.spec = spec
        return a

    def translate(self, segments: list[str], source: str, target: str) -> list[str]:
        src, tgt = _IT2_TAGS[source], _IT2_TAGS[target]
        inputs = [f"{src} {tgt} {s}" for s in segments]
        return [o.strip() for o in self._generate(inputs)]


_M2M_CODE = {"fil": "tl", "pt-PT": "pt"}


class M2M100Adapter(_Seq2Seq):
    """facebook/m2m100_418M: the source language is set on the tokenizer and the target language
    is forced as the first generated token (forced_bos_token_id)."""

    @classmethod
    def load(cls, spec: ModelSpec, path: Path, device: str, max_new_tokens: int, num_beams: int) -> "M2M100Adapter":
        import torch  # noqa: PLC0415
        from transformers import M2M100ForConditionalGeneration, M2M100Tokenizer  # noqa: PLC0415

        tok = M2M100Tokenizer.from_pretrained(str(path), local_files_only=True)
        # Stored as fp16 safetensors (disk floor); computed in fp32.
        model = M2M100ForConditionalGeneration.from_pretrained(
            str(path), local_files_only=True, use_safetensors=True, dtype=torch.float32).to(device).eval()
        a = cls(model, tok, device, max_new_tokens, num_beams)
        a.spec = spec
        return a

    def translate(self, segments: list[str], source: str, target: str) -> list[str]:
        import torch  # noqa: PLC0415

        src, tgt = _M2M_CODE.get(source, source.split("-")[0]), _M2M_CODE.get(target, target.split("-")[0])
        self.tok.src_lang = src
        with self._lock, torch.inference_mode():
            batch = self.tok(segments, return_tensors="pt", padding=True, truncation=True, max_length=512)
            batch = {k: v.to(self.device) for k, v in batch.items()}
            cap = min(self.max_new_tokens, int(batch["input_ids"].shape[1] * 2) + 16)
            out = self.model.generate(**batch, forced_bos_token_id=self.tok.get_lang_id(tgt),
                                      max_new_tokens=cap, num_beams=self.num_beams, early_stopping=True)
            res = [self._decode(seq) for seq in out]
        return [join_cjk(o) for o in res] if tgt in ("ja", "zh") else res


def load_adapter(spec: ModelSpec, path: Path, device_pref: str, max_new_tokens: int, num_beams: int) -> Adapter:
    device = pick_device(device_pref)
    if spec.family == "marian":
        return MarianAdapter.load(spec, path, device, max_new_tokens, num_beams)
    if spec.family == "indictrans2":
        return IndicTrans2Adapter.load(spec, path, device, max_new_tokens, num_beams)
    if spec.family == "m2m100":
        return M2M100Adapter.load(spec, path, device, max_new_tokens, num_beams)
    raise RuntimeError(f"{spec.model_id}: family {spec.family} is not loadable on this host")
