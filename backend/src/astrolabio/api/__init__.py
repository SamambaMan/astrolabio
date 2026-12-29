"""Astrolabio FastAPI adapter package (thin web layer over the pure core)."""

from astrolabio.api.app import app, create_app

__all__ = ["app", "create_app"]
