# One stage on purpose: copying site-packages from a build stage over the base image left the old and
# new versions of its own packages (packaging, setuptools) side by side.
FROM python:3.11-slim
WORKDIR /app

# torch and MONAI are large downloads
ENV PIP_DEFAULT_TIMEOUT=300

# Exact, hash-checked versions: a rebuild installs what CI tested, not whatever was released since.
# Refresh with scripts/lock_dependencies.py. The extra index holds the CPU builds of torch and
# torchvision; the CUDA builds would add ~2.5 GB of nvidia-* wheels.
COPY requirements.txt .
RUN pip install --no-cache-dir --require-hashes \
      --extra-index-url https://download.pytorch.org/whl/cpu \
      -r requirements.txt

# Non-root user
RUN addgroup --system mri && adduser --system --ingroup mri mri
USER mri

# The MONAI bundles (brain MRI, chest CT, abdominal CT — see the script) are
# pre-downloaded to ./bundles/ on the host by running:
#   python services/inference/scripts/download_bundle.py
# Docker Desktop's build network cannot resolve GitHub/NGC, so we COPY the
# pre-downloaded bundle from the host build context into the image.
COPY --chown=mri:mri bundles ./bundles
COPY app ./app

# Custom model weights mounted at runtime (Git LFS — not baked into image)
VOLUME ["/app/weights"]

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
