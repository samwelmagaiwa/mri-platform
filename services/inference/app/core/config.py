"""Application settings loaded from environment variables."""

from pathlib import Path

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    model_dir: Path = Path("/app/weights")
    device: str = "cpu"
    log_level: str = "INFO"
    disable_docs: bool = True

    # Orthanc internal base URL — reachable only within the Docker network
    orthanc_url: str = "http://orthanc:8042"
    # Orthanc REST credentials (set via env; leave empty if auth is disabled)
    orthanc_user: str = ""
    orthanc_password: str = ""

    # Inference tuning
    sliding_window_roi: tuple[int, int, int] = (128, 128, 64)
    sliding_window_overlap: float = 0.25
    confidence_threshold: float = 0.5   # min probability to surface a region
    min_region_voxels: int = 50          # discard tiny false-positive specks

    class Config:
        env_file = ".env"
        case_sensitive = False


settings = Settings()
