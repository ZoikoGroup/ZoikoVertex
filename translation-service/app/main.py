"""ZoikoVertex internal translation inference service.

Internal only: binds to 127.0.0.1 by default and requires X-Internal-Token on
every /v1 route. It stores nothing: no request text, no output and no logs of
content (only ids, sizes and timings).
"""
from __future__ import annotations

import asyncio
import gc
import hmac
from collections import OrderedDict
import logging
import os
import time
from contextlib import asynccontextmanager
from typing import Callable

os.environ.setdefault("HF_HUB_OFFLINE", "1")          # never reach the Hub at runtime
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

from fastapi import Depends, FastAPI, Header, HTTPException, Request  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from pydantic import BaseModel, Field  # noqa: E402

from . import detect as detect_mod  # noqa: E402
from .config import Settings, get_settings  # noqa: E402
from .registry import CATALOGUE, IntegrityError, load_lock, verify_model_files  # noqa: E402

log = logging.getLogger("translation-service")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


class DetectIn(BaseModel):
    text: str = Field(min_length=1, max_length=50_000)


class TranslateIn(BaseModel):
    source_lang: str = Field(min_length=2, max_length=8)
    target_lang: str = Field(min_length=2, max_length=8)
    model_id: str = Field(min_length=1, max_length=64)
    segments: list[str] = Field(min_length=1, max_length=512)


class ModelManager:
    """Loads verified models lazily, one at a time, and keeps them in memory."""

    def __init__(self, settings: Settings, loader: Callable | None = None):
        self.s = settings
        self.lock = load_lock(settings.lock_file)
        self.loaded: OrderedDict[str, object] = OrderedDict()
        self.errors: dict[str, str] = {}
        self._load_lock = asyncio.Lock()
        self._loader = loader  # injectable for tests

    def status(self) -> list[dict]:
        out = []
        for mid, spec in CATALOGUE.items():
            le = self.lock.get(mid)
            enabled = mid in self.s.enabled_models and le is not None and spec.family != "madlad"
            a = self.loaded.get(mid)
            out.append({
                "model_id": mid,
                "family": spec.family,
                "revision": le.revision if le else None,
                "license": spec.license,
                "pairs": [list(p) for p in spec.pairs],
                "enabled": enabled and mid not in self.errors,
                "loaded": a is not None,
                "device": getattr(a, "device", None),
                **({"error": self.errors[mid]} if mid in self.errors else {}),
            })
        return out

    async def get(self, model_id: str):
        if model_id in self.loaded:
            self.loaded.move_to_end(model_id)
            return self.loaded[model_id]
        spec = CATALOGUE.get(model_id)
        le = self.lock.get(model_id)
        if not spec or model_id not in self.s.enabled_models or not le or spec.family == "madlad":
            raise HTTPException(422, detail={"code": "MODEL_NOT_ENABLED", "message": f"{model_id} is not enabled"})
        if model_id in self.errors:
            raise HTTPException(503, detail={"code": "MODEL_FAILED", "message": self.errors[model_id]})
        async with self._load_lock:
            if model_id in self.loaded:
                return self.loaded[model_id]
            try:
                path = verify_model_files(self.s.model_dir, spec, le)
                loader = self._loader
                if loader is None:
                    from .adapters import load_adapter  # noqa: PLC0415
                    loader = load_adapter
                t0 = time.perf_counter()
                adapter = await asyncio.to_thread(loader, spec, path, self.s.device, self.s.max_new_tokens, self.s.num_beams)
                log.info("loaded %s rev=%s device=%s in %.1fs", model_id, le.revision, getattr(adapter, "device", "?"),
                         time.perf_counter() - t0)
            except IntegrityError as e:
                self.errors[model_id] = str(e)
                log.error("integrity check failed: %s", e)
                raise HTTPException(503, detail={"code": "MODEL_INTEGRITY", "message": "Model files failed verification"})
            except Exception as e:  # noqa: BLE001
                self.errors[model_id] = f"load failed: {type(e).__name__}"
                log.exception("load failed for %s", model_id)
                raise HTTPException(503, detail={"code": "MODEL_FAILED", "message": "Model could not be loaded"})
            self.loaded[model_id] = adapter
            cap = self.s.max_loaded_models
            while cap and len(self.loaded) > cap:
                # In-flight requests keep their own reference; memory is freed once they finish.
                evicted, _ = self.loaded.popitem(last=False)
                log.info("unloaded %s (TS_MAX_LOADED_MODELS=%d)", evicted, cap)
                gc.collect()
            return adapter


def create_app(settings: Settings | None = None, loader: Callable | None = None) -> FastAPI:
    s = settings or get_settings()
    s.validate()
    models = ModelManager(s, loader)
    sem = asyncio.Semaphore(s.concurrency)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if s.preload:
            for mid in s.enabled_models:
                try:
                    await models.get(mid)
                except HTTPException:
                    pass
        yield

    app = FastAPI(title="ZoikoVertex translation service", version="0.1.0", lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.state.models = models

    def auth(x_internal_token: str | None = Header(default=None)) -> None:
        if not x_internal_token or not hmac.compare_digest(x_internal_token, s.internal_token):
            raise HTTPException(401, detail={"code": "UNAUTHORIZED", "message": "Invalid internal token"})

    @app.exception_handler(HTTPException)
    async def _http(_req: Request, exc: HTTPException):
        headers = {"Retry-After": "2"} if exc.status_code in (429, 503) else None
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail}, headers=headers)

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/ready")
    async def ready():
        st = models.status()
        usable = [m["model_id"] for m in st if m["enabled"]]
        return JSONResponse(status_code=200 if usable else 503, content={"ready": bool(usable), "enabled_models": usable})

    @app.get("/v1/capabilities", dependencies=[Depends(auth)])
    async def capabilities():
        return {"models": models.status()}

    @app.post("/v1/detect", dependencies=[Depends(auth)])
    async def detect(body: DetectIn):
        if len(body.text) > s.max_total_chars:
            raise HTTPException(413, detail={"code": "TOO_LARGE", "message": "Text exceeds size limit"})
        return detect_mod.detect(body.text)

    @app.post("/v1/translate", dependencies=[Depends(auth)])
    async def translate(body: TranslateIn):
        spec = CATALOGUE.get(body.model_id)
        if not spec or (body.source_lang, body.target_lang) not in spec.pairs:
            raise HTTPException(422, detail={"code": "UNSUPPORTED_PAIR",
                                             "message": f"{body.model_id} does not support {body.source_lang}->{body.target_lang}"})
        if len(body.segments) > s.max_segments:
            raise HTTPException(422, detail={"code": "TOO_MANY_SEGMENTS", "message": f"At most {s.max_segments} segments"})
        if any(len(x) > s.max_segment_chars for x in body.segments) or sum(len(x) for x in body.segments) > s.max_total_chars:
            raise HTTPException(413, detail={"code": "TOO_LARGE", "message": "Segments exceed size limits"})
        adapter = await models.get(body.model_id)
        try:
            await asyncio.wait_for(sem.acquire(), timeout=s.queue_timeout_s)
        except asyncio.TimeoutError:
            raise HTTPException(429, detail={"code": "BUSY", "message": "Translation capacity exhausted"})
        t0 = time.perf_counter()
        # Empty/whitespace segments are passed through, not sent to the model.
        idx = [i for i, x in enumerate(body.segments) if x.strip()]
        todo = [body.segments[i] for i in idx]
        out = list(body.segments)
        if not todo:
            sem.release()
        else:
            task = asyncio.ensure_future(asyncio.to_thread(adapter.translate, todo, body.source_lang, body.target_lang))
            # Capacity is released when the model call really finishes, even after a timeout,
            # so a stuck generation cannot be overtaken by more concurrent work.
            task.add_done_callback(lambda _t: sem.release())
            try:
                res = await asyncio.wait_for(asyncio.shield(task), timeout=s.request_timeout_s)
            except asyncio.TimeoutError:
                raise HTTPException(503, detail={"code": "TIMEOUT", "message": "Translation timed out"})
            if not isinstance(res, list) or len(res) != len(todo):
                raise HTTPException(500, detail={"code": "BAD_OUTPUT", "message": "Model returned wrong segment count"})
            for i, r in zip(idx, res):
                out[i] = r
        latency = int((time.perf_counter() - t0) * 1000)
        log.info("translate model=%s %s->%s segments=%d chars=%d latency_ms=%d", body.model_id, body.source_lang,
                 body.target_lang, len(body.segments), sum(len(x) for x in body.segments), latency)
        return {
            "model_id": body.model_id,
            "revision": models.lock[body.model_id].revision,
            "translations": out,
            "device": getattr(adapter, "device", "unknown"),
            "latency_ms": latency,
        }

    return app


def app_factory() -> FastAPI:  # uvicorn --factory app.main:app_factory
    return create_app()
