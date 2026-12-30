"""KrishiSense private FastAPI service entrypoint (Option C: one owner, SQLite, ESP32 sync).

Contains NO public signup, NO multi-farm administration, and NO remote pump control endpoints.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from api.config import BASE_DIR, settings
from api.db import db
from api.routes import device_sync, fields_zones, owner

WEB_DIR = BASE_DIR / "web"


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    db.init_schema()
    yield


app = FastAPI(
    title="KrishiSense Private API (Option C)",
    description=(
        "Single-farm remote mirror and two-way sync service for KrishiSense. "
        "The ESP32 controller is the authoritative decision writer; pump operation is manual."
    ),
    version="2.0.0-option-c",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Device-Token"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):  # type: ignore[no-untyped-def]
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/v1/health", tags=["system"])
def health() -> dict[str, str]:
    return {"status": "ok", "app": "KrishiSense", "mode": "option_c_private", "rule_version": settings.rule_version}


app.include_router(owner.router, prefix="/api/v1")
app.include_router(fields_zones.router, prefix="/api/v1")
app.include_router(device_sync.router, prefix="/api/v1")

if WEB_DIR.exists():
    for subdir in ("styles", "screens", "data", "locales", "assets"):
        path = WEB_DIR / subdir
        if path.exists():
            app.mount(f"/{subdir}", StaticFiles(directory=str(path)), name=subdir)

    @app.get("/sw.js")
    def service_worker() -> FileResponse:
        return FileResponse(str(WEB_DIR / "sw.js"), media_type="application/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/manifest.webmanifest")
    def manifest() -> FileResponse:
        return FileResponse(str(WEB_DIR / "manifest.webmanifest"), media_type="application/manifest+json")

    @app.get("/app.js")
    def app_js() -> FileResponse:
        return FileResponse(str(WEB_DIR / "app.js"), media_type="application/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/")
    def index_html() -> FileResponse:
        return FileResponse(str(WEB_DIR / "index.html"), media_type="text/html; charset=utf-8")

    @app.get("/{full_path:path}")
    def spa_fallback(full_path: str):  # type: ignore[no-untyped-def]
        if full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": {"code": "not_found", "field": "path", "action": "Check the API endpoint."}})
        candidate = (WEB_DIR / full_path).resolve()
        if str(candidate).startswith(str(WEB_DIR.resolve())) and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(WEB_DIR / "index.html"), media_type="text/html; charset=utf-8")
