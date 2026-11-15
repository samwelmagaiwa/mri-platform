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

# ── Stage 2: Bundle download ───────────────────────────────────────────────────
# Download the MONAI Model Zoo bundle at build time so the container works
# without internet access at runtime (the internal Docker network has no egress).
# The bundle (~200 MB) is baked into the image layer.
FROM deps AS bundle-download
RUN mkdir -p /app/bundles && \
    python -c "from monai.bundle import download; download('brain_tumor_mri_segmentation', bundle_dir='/app/bundles', source='monaihosting'); print('Bundle downloaded OK')" \
    || echo "WARNING: Bundle download failed — rebuild when internet is available"

# ── Stage 3: Runtime ──────────────────────────────────────────────────────────
FROM python:3.11-slim AS runtime
WORKDIR /app

# Non-root user
RUN addgroup --system mri && adduser --system --ingroup mri mri
USER mri

COPY --from=deps /usr/local/lib/python3.11 /usr/local/lib/python3.11
COPY --from=deps /usr/local/bin /usr/local/bin
COPY --from=bundle-download --chown=mri:mri /app/bundles ./bundles
COPY app ./app

# Custom model weights mounted at runtime (Git LFS — not baked into image)
VOLUME ["/app/weights"]

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
