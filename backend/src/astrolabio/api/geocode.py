"""Geocoding proxy client (adapter-only, SPEC §10.7 / Q8).

Google Geocoding API lookups are made server-side only, never cached or
persisted (Google ToS), bounded by a 5 s timeout and an in-process token
bucket (~10 rps default) protecting the paid key. Any failure — missing key,
rate limit, timeout, provider error/quota — becomes a generic
:class:`GeocodeUpstreamError` (HTTP 502 ``upstream_unavailable``); upstream
detail, the API key and quota internals are never exposed.
"""

from __future__ import annotations

import json
import threading
import time
import urllib.parse
import urllib.request
from collections.abc import Callable
from typing import Any

from astrolabio.api.schemas import GeocodeResult

GOOGLE_GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json"
DEFAULT_TIMEOUT_SECONDS = 5.0
DEFAULT_RATE_LIMIT_PER_SECOND = 10.0


class GeocodeUpstreamError(RuntimeError):
    """Upstream geocoder unavailable; message is safe for the client."""

    def __init__(self) -> None:
        super().__init__("Geocoding service unavailable")


class TokenBucket:
    """Thread-safe in-process token bucket (operations per second)."""

    def __init__(
        self,
        rate_per_second: float,
        capacity: float | None = None,
        *,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if rate_per_second <= 0.0:
            raise ValueError("rate must be positive")
        self._rate = float(rate_per_second)
        self._capacity = float(capacity if capacity is not None else rate_per_second)
        self._tokens = self._capacity
        self._clock = clock
        self._last = self._clock()
        self._lock = threading.Lock()

    def acquire(self, tokens: float = 1.0) -> bool:
        with self._lock:
            now = self._clock()
            elapsed = max(0.0, now - self._last)
            self._last = now
            self._tokens = min(self._capacity, self._tokens + elapsed * self._rate)
            if self._tokens >= tokens:
                self._tokens -= tokens
                return True
            return False


def _default_transport(url: str, timeout: float) -> bytes:
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        data: bytes = response.read()
    return data


class GoogleGeocoder:
    """Thin Google Geocoding API proxy client returning normalized results."""

    def __init__(
        self,
        api_key: str | None,
        *,
        rate_limit_per_second: float = DEFAULT_RATE_LIMIT_PER_SECOND,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        transport: Callable[[str, float], bytes] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._api_key = api_key.strip() if api_key and api_key.strip() else None
        self._timeout = timeout
        self._transport = transport if transport is not None else _default_transport
        self._limiter = TokenBucket(rate_limit_per_second, clock=clock)

    def search(self, address: str, language: str | None = None) -> list[GeocodeResult]:
        """Forward-trimmed address query; raises GeocodeUpstreamError on failure."""
        if self._api_key is None:
            raise GeocodeUpstreamError()
        if not self._limiter.acquire():
            raise GeocodeUpstreamError()
        params: dict[str, str] = {"address": address, "key": self._api_key}
        if language:
            params["language"] = language
        url = f"{GOOGLE_GEOCODE_URL}?{urllib.parse.urlencode(params)}"
        try:
            raw = self._transport(url, self._timeout)
            payload: Any = json.loads(raw.decode("utf-8"))
        except Exception:
            raise GeocodeUpstreamError() from None
        return self._parse_payload(payload)

    @staticmethod
    def _parse_payload(payload: Any) -> list[GeocodeResult]:
        if not isinstance(payload, dict):
            raise GeocodeUpstreamError()
        status = payload.get("status")
        if status == "ZERO_RESULTS":
            return []
        if status != "OK":
            raise GeocodeUpstreamError()
        raw_results = payload.get("results")
        if not isinstance(raw_results, list):
            raise GeocodeUpstreamError()
        results: list[GeocodeResult] = []
        for item in raw_results:
            try:
                if not isinstance(item, dict):
                    raise ValueError
                location = item["geometry"]["location"]
                latitude = float(location["lat"])
                longitude = float(location["lng"])
                place_id = item.get("place_id")
                formatted = item.get("formatted_address")
                types = item.get("types")
                if not isinstance(place_id, str) or not isinstance(formatted, str):
                    raise ValueError
                if not isinstance(types, list) or not all(
                    isinstance(value, str) for value in types
                ):
                    raise ValueError
                results.append(
                    GeocodeResult(
                        formatted_address=formatted,
                        latitude=latitude,
                        longitude=longitude,
                        place_id=place_id,
                        types=types,
                    )
                )
            except (KeyError, TypeError, ValueError):
                raise GeocodeUpstreamError() from None
        return results
