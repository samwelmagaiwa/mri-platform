"""FastAPI entry point for the MONAI inference service."""

from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.infer import router as infer_router
from app.core.config import settings
from app.core.logging import configure_logging

configure_logging()
log = structlog.get_logger()


@asynccontextmanager
async def lifespan(app: FastAPI):
    log.info(
        "inference_service_starting", device=settings.device, model_dir=str(settings.model_dir)
    )
    yield
    log.info("inference_service_stopped")


app = FastAPI(
    title="MRI Inference Service",
    description="MONAI-based inference for MRI Image Review and Analysis Platform",
    version="1.0.0",
    # Docs disabled in production — internal service only
    docs_url=None if settings.disable_docs else "/docs",
    redoc_url=None,
    lifespan=lifespan,
)

# Internal only — no CORS needed, but explicit for safety
app.add_middleware(
    CORSMiddleware,
    allow_origins=[],  # no browser access
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)

app.include_router(infer_router, prefix="")


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "device": settings.device}
