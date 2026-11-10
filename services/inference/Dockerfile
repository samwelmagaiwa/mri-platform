# ── Stage 1: Dependencies ─────────────────────────────────────────────────────
FROM python:3.11-slim AS deps
WORKDIR /app

# Raise uv download timeout — torch and MONAI are large packages
ENV UV_HTTP_TIMEOUT=300

RUN pip install --no-cache-dir uv

COPY pyproject.toml .

# Install CPU-only PyTorch from the official CPU index first so uv does NOT
# pull the CUDA build (~2.5 GB of nvidia-* wheels + triton).
# torch+MONAI CPU: ~400 MB total vs ~3+ GB with CUDA.
RUN uv pip install --system --no-cache-dir \
      --extra-index-url https://download.pytorch.org/whl/cpu \
      torch torchvision \
  && uv pip install --system --no-cache-dir .

# ── Stage 2: Runtime ──────────────────────────────────────────────────────────
FROM python:3.11-slim AS runtime
WORKDIR /app

# Non-root user
RUN addgroup --system mri && adduser --system --ingroup mri mri
USER mri

COPY --from=deps /usr/local/lib/python3.11 /usr/local/lib/python3.11
COPY --from=deps /usr/local/bin /usr/local/bin
COPY app ./app

# Model weights mounted at runtime (Git LFS — not baked into image)
VOLUME ["/app/weights"]

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
