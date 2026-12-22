#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""MML 配置管理 Web 服务的 FastAPI 入口。"""

from contextlib import asynccontextmanager
import asyncio
import mimetypes
from pathlib import Path
import sys

import uvicorn
from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from ._version import __version__
from .api.routes import api
from .api.model_routes import model_api
from .core.config import load_config, FROZEN
from .api.project_routes import projects
from .services.projects import Projects

# Ensure RFC 9239 JavaScript MIME types on Windows where the registry may map .js to application/javascript.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")

STATIC_DIR = Path(__file__).resolve().parent / "static"
frontend = APIRouter()


@asynccontextmanager
async def lifespan(application: FastAPI):
    load_config()
    application.state.lock = asyncio.Lock()
    application.state.projects = Projects()
    try:
        yield
    finally:
        application.state.projects.close()


def create_app() -> FastAPI:
    """Build the ASGI application and register the current API routes."""
    application = FastAPI(title="MML Manager API", version=__version__, lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.include_router(api)
    application.include_router(model_api)
    application.include_router(projects)

    @application.middleware("http")
    async def isolate(request, call_next):
        if not request.url.path.startswith("/api/") or not hasattr(application.state, "lock"):
            return await call_next(request)
        async with application.state.lock:
            expected = request.headers.get("x-mml-session")
            manager = application.state.projects
            if expected and expected != manager.session:
                return JSONResponse({"error": "Project changed. Refresh before editing."}, status_code=409)
            response = await call_next(request)
            response.headers["X-MML-Session"] = manager.session
            return response

    application.mount("/static", StaticFiles(directory=STATIC_DIR, check_dir=False), name="static")
    # The SPA catch-all must be registered last or it will return index.html for
    # JavaScript and CSS requests that belong to the static mount.
    application.include_router(frontend)
    return application


@frontend.get("/")
def serve_index():
    index_path = STATIC_DIR / "index.html"
    return (
        FileResponse(index_path) if index_path.is_file() else JSONResponse({"error": "前端尚未构建"}, status_code=404)
    )


@frontend.get("/{path:path}")
def serve_static_or_fallback(path: str):
    static_root = STATIC_DIR.resolve()
    file_path = (static_root / path).resolve()
    if file_path.is_relative_to(static_root) and file_path.is_file():
        return FileResponse(file_path)
    if not path.startswith("api/"):
        return serve_index()
    return JSONResponse({"error": "Not found"}, status_code=404)


app = create_app()


def run(argv: list[str] | None = None) -> None:
    """Run the development server using repository configuration."""
    from .cli.utils import configure_stdio

    configure_stdio()
    args = sys.argv[1:] if argv is None else argv
    if "--version" in args or "-V" in args:
        print(f"mml-manager {__version__}")
        return
    settings = load_config()
    uvicorn.run(
        app if FROZEN else "app.main:app",
        host=settings["server"]["host"],
        port=settings["server"]["port"],
        reload=False if FROZEN else settings["server"]["debug"],
        access_log=False,
    )


if __name__ == "__main__":
    run()
