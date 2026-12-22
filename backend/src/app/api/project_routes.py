import sqlite3
import zipfile
import zlib
from contextlib import closing
from fastapi import APIRouter, Request, UploadFile
from fastapi.responses import JSONResponse, FileResponse
from starlette.background import BackgroundTask
from ..repositories.archive import Reader, TOTAL, require

projects = APIRouter(prefix="/api/projects")


def handle(operation):
    try:
        return operation()
    except (sqlite3.IntegrityError, zipfile.BadZipFile, zlib.error, EOFError):
        message = "Duplicate ID or damaged ZIP"
    except (KeyError, TypeError, AttributeError, IndexError, OverflowError, RecursionError):
        message = "Invalid project structure or missing field"
    except (OSError, sqlite3.DatabaseError):
        message = "Project read/write failed; check permissions, disk space and directory"
    except ValueError as exc:
        message = str(exc)
    return JSONResponse({"error": message}, status_code=409 if message.startswith("Conflict") else 400)


@projects.get("")
def status(request: Request):
    return request.app.state.projects.status()


@projects.post("/import")
def upload(request: Request, file: UploadFile, reload: bool = False):
    def operation():
        require(file.size is not None and file.size <= TOTAL, "Upload exceeds project budget")
        with closing(Reader(file.file)) as reader:
            return request.app.state.projects.create("Imported", reader, reload=reload)

    return handle(operation)


@projects.post("/export")
def export(request: Request):
    def operation():
        context = request.app.state.projects.export()
        path = context.__enter__()
        return FileResponse(
            path, filename="project.mmlpack", background=BackgroundTask(context.__exit__, None, None, None)
        )

    return handle(operation)


@projects.post("/{action}")
def change(request: Request, action: str, data: dict):
    manager = request.app.state.projects

    def operation():
        if action == "new":
            return manager.create(data["name"])
        if action == "save-as":
            return manager.create(data["name"], copy=True)
        if action == "save":
            return manager.save()
        if action == "close":
            return manager.create("Untitled")
        if action == "activate":
            return manager.activate(data["projectId"])
        if action == "open":
            return manager.open(data["projectId"], data.get("reload") is True)
        raise ValueError("Invalid project operation")

    return handle(operation)
