"""Application settings loaded from environment variables."""

from pathlib import Path

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    model_dir: Path = Path("/app/weights")
    device: str = "cpu"
    log_level: str = "INFO"
    disable_docs: bool = True

    class Config:
        env_file = ".env"
        case_sensitive = False


settings = Settings()
