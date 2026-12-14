"""Serve the real server build on a private, ephemeral loopback port and an isolated database."""

import socket
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import uvicorn
from app.repositories import sqlite


def smoke():
    from app.main import app

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(0.05)
            assert server.started
            subprocess.run(
                ["node", "tests/browser.mjs", str(port)],
                cwd=Path(__file__).resolve().parents[2] / "frontend",
                check=True,
            )
        finally:
            server.should_exit = True
            thread.join(5)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        sqlite._DB_PATH = str(Path(directory) / "smoke.db")
        smoke()
