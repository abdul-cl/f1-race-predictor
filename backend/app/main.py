"""FastAPI app: wiring, CORS, JSON errors and the background data refresh.

Run:  uvicorn app.main:app --reload --port 8000   (from the backend/ folder)
"""

from __future__ import annotations

import asyncio
import logging
import os
import threading
from contextlib import asynccontextmanager
from datetime import timedelta

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from . import __version__, config, share
from .api import router
from .predictor import Predictor
from .store import DataStore, parse_ts, utcnow

log = logging.getLogger("gridcast")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def _session_ended_since(store: DataStore, since) -> bool:
    """Did any session of a race weekend finish since the last refresh?"""
    now = utcnow()
    for r in store.races.itertuples():
        for col in ("fp1", "fp2", "fp3", "sprint_quali", "sprint", "quali", "race_start"):
            t = parse_ts(getattr(r, col))
            if t is None:
                continue
            end = t + timedelta(hours=3 if col == "race_start" else 1.5)
            if since < end <= now:
                return True
    return False


def build_app(store: DataStore | None = None, predictor: Predictor | None = None,
              background: bool = True) -> FastAPI:
    # Load data and models up front (not in the lifespan hook) so serverless hosts that call the
    # app without running startup events still get a ready app.
    store = store or DataStore()
    if store.races.empty:
        store.load()
    predictor = predictor or Predictor(store)
    log.info("Gridcast %s ready: %s races, models %s%s", __version__, len(store.races),
             "ready" if predictor.ready else "MISSING (python -m app.cli train)",
             " (serverless, read-only)" if config.SERVERLESS else "")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        task = None
        if background and config.REFRESH_INTERVAL_MIN > 0 and not config.READ_ONLY:
            task = asyncio.create_task(refresh_loop(app))
        yield
        if task:
            task.cancel()

    app = FastAPI(title="Gridcast API", version=__version__, lifespan=lifespan,
                  docs_url=None if os.environ.get("GRIDCAST_DISABLE_DOCS") else "/docs")
    app.state.store = store
    app.state.predictor = predictor
    app.state.refreshing = False
    app.state.admin_key = os.environ.get("GRIDCAST_ADMIN_KEY")

    def run_refresh() -> None:
        if app.state.refreshing:
            return
        app.state.refreshing = True
        try:
            report = app.state.store.refresh()
            app.state.store.save()
            log.info("refresh done: %s", report)
            # re-run the next race so its saved pre-qualifying and pre-race predictions include the
            # latest session
            nxt = app.state.store.next_race()
            if nxt and app.state.predictor and app.state.predictor.ready:
                season, rnd = int(nxt["season"]), int(nxt["round"])
                app.state.predictor.predict_quali(season, rnd)
                app.state.predictor.predict_race(season, rnd, explain=False)
        except Exception as exc:
            log.warning("refresh failed: %s", exc)
        finally:
            app.state.refreshing = False

    app.state.run_refresh = run_refresh

    async def refresh_loop(app: FastAPI) -> None:
        await asyncio.sleep(5)
        while True:
            last = parse_ts(app.state.store.meta.get("last_refresh"))
            stale = last is None or utcnow() - last > timedelta(hours=12)
            if stale or _session_ended_since(app.state.store, last):
                await asyncio.to_thread(run_refresh)
            await asyncio.sleep(config.REFRESH_INTERVAL_MIN * 60)

    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.add_middleware(CORSMiddleware, allow_origins=config.ALLOWED_ORIGINS,
                       allow_origin_regex=os.environ.get("GRIDCAST_ALLOWED_ORIGIN_REGEX"),
                       allow_methods=["GET", "POST"], allow_headers=["Content-Type", "X-Admin-Key"])

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        msg = "; ".join(f"{'.'.join(str(p) for p in e['loc'][1:])}: {e['msg']}" for e in exc.errors())
        return JSONResponse(status_code=422, content={"detail": msg or "Invalid request"})

    @app.exception_handler(Exception)
    async def unexpected(request: Request, exc: Exception):
        log.exception("unhandled error on %s", request.url.path)
        return JSONResponse(status_code=500, content={"detail": "Something went wrong"})

    app.include_router(router)

    # Link previews (see share.py). Vercel sends the link-preview fetchers of social apps here for any
    # page of the site; people get the site itself.
    @app.get("/api/og/{page:path}", include_in_schema=False)
    def og_image(page: str, request: Request):
        return share.image(request, page)

    @app.get("/api", include_in_schema=False)
    def about():
        return {"name": "Gridcast API", "version": __version__, "docs": "/docs"}

    @app.get("/", include_in_schema=False)
    def home_preview(request: Request):
        return share.page(request, "/")

    @app.get("/{page:path}", include_in_schema=False)
    def page_preview(page: str, request: Request):
        if page.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": "Not Found"})
        return share.page(request, "/" + page)

    return app


app = build_app()
