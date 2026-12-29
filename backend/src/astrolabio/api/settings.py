"""Adapter configuration via environment variables / .env (SPEC §10.6, §10.7)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

#: Repository backend directory (``backend/``) and repository root.
BACKEND_DIR: Path = Path(__file__).resolve().parents[3]
REPO_ROOT: Path = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Runtime settings; secrets come from env or a git-ignored .env only."""

    model_config = SettingsConfigDict(
        env_file=(str(BACKEND_DIR / ".env"), str(REPO_ROOT / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    google_geocoder_api_key: str | None = Field(default=None)
    geocode_rate_limit_per_second: float = Field(default=10.0, gt=0.0)
    data_dir: Path | None = None

    @field_validator("google_geocoder_api_key", mode="before")
    @classmethod
    def _blank_key_to_none(cls, value: object) -> object:
        if value is None:
            return None
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
