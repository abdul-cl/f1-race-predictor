"""A small HTTP client with an on-disk JSON cache, rate limits and retries.

Both F1 APIs we use are free community projects with rate limits, so every
response is cached on disk. Completed seasons never change, so they are cached
forever; the current season is re-fetched when the caller asks for fresh data.
"""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any

import httpx

from .. import config

log = logging.getLogger(__name__)


class RateLimiter:
    """Sliding-window limiter: at most `limit` calls in any `window` seconds, for each rule."""

    def __init__(self, rules: list[tuple[int, float]]):
        self.rules = rules
        self.calls: deque[float] = deque()
        self.lock = threading.Lock()

    def wait(self) -> None:
        longest = max(w for _, w in self.rules)
        while True:
            with self.lock:
                now = time.monotonic()
                while self.calls and now - self.calls[0] > longest:
                    self.calls.popleft()
                delay = 0.0
                for limit, window in self.rules:
                    recent = [t for t in self.calls if now - t < window]
                    if len(recent) >= limit:
                        delay = max(delay, window - (now - recent[0]) + 0.01)
                if delay <= 0:
                    self.calls.append(now)
                    return
            time.sleep(delay)


class CachedClient:
    def __init__(self, name: str, base_url: str, rules: list[tuple[int, float]], timeout: float = 30.0):
        self.name = name
        self.base_url = base_url.rstrip("/")
        self.limiter = RateLimiter(rules)
        self.timeout = timeout
        self.cache_dir = config.CACHE_DIR / name
        self._client: httpx.Client | None = None
        self.requests_made = 0

    @property
    def client(self) -> httpx.Client:
        if self._client is None:
            self._client = httpx.Client(
                timeout=self.timeout,
                headers={"User-Agent": config.USER_AGENT, "Accept": "application/json"},
                follow_redirects=True,
            )
        return self._client

    def _cache_path(self, url: str) -> Path:
        digest = hashlib.sha1(url.encode()).hexdigest()[:20]
        return self.cache_dir / f"{digest}.json"

    def get(self, path: str, params: dict[str, Any] | None = None, max_age: float | None = None) -> Any:
        """GET `path` as JSON. `max_age` (seconds): None = any cached copy is fine, 0 = always refetch."""
        url = f"{self.base_url}/{path.lstrip('/')}"
        if params:
            query = "&".join(f"{k}={v}" for k, v in params.items())
            url = f"{url}?{query}"
        cache_file = self._cache_path(url)
        if cache_file.exists() and max_age != 0:
            try:
                cached = json.loads(cache_file.read_text(encoding="utf-8"))
                if max_age is None or time.time() - cached["fetched_at"] <= max_age:
                    return cached["data"]
            except (json.JSONDecodeError, KeyError):
                pass
        data = self._fetch(url)
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache_file.with_suffix(".tmp")
        tmp.write_text(json.dumps({"url": url, "fetched_at": time.time(), "data": data}), encoding="utf-8")
        tmp.replace(cache_file)
        return data

    def _fetch(self, url: str) -> Any:
        delay = 2.0
        last_error: Exception | None = None
        for attempt in range(6):
            self.limiter.wait()
            try:
                self.requests_made += 1
                resp = self.client.get(url)
                if resp.status_code == 429 or resp.status_code >= 500:
                    retry_after = resp.headers.get("Retry-After")
                    wait = float(retry_after) if retry_after and retry_after.isdigit() else delay
                    log.warning("%s %s -> %s, retrying in %.0fs", self.name, url, resp.status_code, wait)
                    time.sleep(min(wait, 90))
                    delay *= 2
                    continue
                if resp.status_code == 404:
                    return None
                resp.raise_for_status()
                return resp.json()
            except (httpx.TransportError, json.JSONDecodeError) as exc:
                last_error = exc
                log.warning("%s %s failed (%s), retry %d", self.name, url, exc, attempt + 1)
                time.sleep(delay)
                delay *= 2
        raise RuntimeError(f"{self.name}: giving up on {url}: {last_error or 'rate limited'}")


# Jolpica: 4 requests/second burst, 500/hour sustained. Stay a little under both.
jolpica_client = CachedClient("jolpica", config.JOLPICA_BASE, rules=[(3, 1.0), (450, 3600.0)])
# OpenF1 free tier: 3 requests/second, 30/minute.
openf1_client = CachedClient("openf1", config.OPENF1_BASE, rules=[(2, 1.0), (28, 60.0)])
