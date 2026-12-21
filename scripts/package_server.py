"""Native onedir build and black-box smoke test. No project data in the staging area."""

import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WIN = sys.platform == "win32"


def build(target, static):
    if (
        sys.platform not in ("linux", "win32")
        or platform.machine().lower() not in ("amd64", "x86_64")
        or sys.maxsize <= 2**32
    ):
        raise RuntimeError("Requires native Windows/Linux x64")
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        for file in static.rglob("*"):
            rel = file.relative_to(static).as_posix()
            if file.is_symlink() or not (
                rel in ("index.html", "favicon.svg", "icons.svg", "assets")
                or re.fullmatch(r"assets/[\w.-]+\.(js|css|svg|woff2?)", rel)
            ):
                raise ValueError(f"Unexpected static resource {rel}")
        args = [
            sys.executable,
            "-m",
            "PyInstaller",
            "--onedir",
            "--noupx",
            "--log-level=WARN",
            "--paths",
            str(ROOT / "backend/src"),
            "--name",
            "mml-manager",
            "--add-data",
            f"{static}{os.pathsep}app/static",
            "--add-data",
            f"{ROOT / 'backend/src/app/resources/config.yaml'}{os.pathsep}app/resources",
            "--hidden-import",
            "multipart",
            "--collect-submodules",
            "uvicorn",
            "--exclude-module",
            "pytest",
            "--exclude-module",
            "black",
            str(ROOT / "scripts/launcher.py"),
        ]
        subprocess.run(args, cwd=stage, check=True)
        bundle = stage / "dist/mml-manager"
        for file in bundle.rglob("*"):
            if file.name.startswith(".env") or file.suffix in (
                ".db",
                ".sqlite",
                ".key",
                ".mmlproj",
                ".mmlpack",
                ".log",
            ):
                raise ValueError("Unexpected packaged data")
        ext = "zip" if WIN else "gztar"
        shutil.make_archive(str(stage / "server"), ext, bundle)
        shutil.copyfile(stage / ("server.zip" if WIN else "server.tar.gz"), target)


def smoke(archive):
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        home = root / "用户 数据"
        # Keep OS essentials, remove development runtimes and source paths.
        env = {
            k: v
            for k, v in os.environ.items()
            if k.upper() in ("SYSTEMROOT", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE", "LANG", "LC_ALL")
        }
        env.update(PATH="", MML_DATA_DIR=str(home))
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]

        def request(path, data=None):
            body = None if data is None else json.dumps(data).encode()
            req = urllib.request.Request(f"http://127.0.0.1:{port}" + path, body, {"Content-Type": "application/json"})
            with client.open(req, timeout=8) as res:
                return res.read()

        for attempt in range(2):
            app = root / f"程序 文件 {attempt}"
            shutil.unpack_archive(archive, app)
            exe = app / ("mml-manager.exe" if WIN else "mml-manager")
            if attempt == 0:
                home.mkdir()
                (home / "config.yaml").write_text(f"server:\n  port: {port}\ndatabase:\n  path: data/app.db\n")
            proc = subprocess.Popen([str(exe)], cwd=root, env=env)
            try:
                for _ in range(240):
                    if proc.poll() is not None:
                        raise RuntimeError("Packaged process exited")
                    try:
                        request("/api/health")
                        break
                    except OSError:
                        time.sleep(0.25)
                else:
                    raise TimeoutError("Server startup")
                src = re.search(rb'src="(/static/[^"]+\.js)"', request("/"))[1].decode()
                assert request(src)
                if attempt == 0:
                    request("/api/projects/new", {"name": "smoke"})
                    request("/api/snapshots", {"name": "persist"})
                    request("/api/projects/save", {})
                else:
                    assert json.loads(request("/api/snapshots"))["snapshots"][0]["name"] == "persist"
                    assert request("/api/projects/export", {}).startswith(b"PK")
                    if html := os.getenv("MML_TEST_HTML"):
                        bridge = ["node", str(ROOT / "frontend/tests/portable.mjs"), html]
                        pack = root / "offline.mmlpack"
                        subprocess.run([*bridge, str(ROOT / "shared/projects/v1.mmlproj"), str(pack)], check=True)
                        upload = urllib.request.Request(
                            f"http://127.0.0.1:{port}/api/projects/import",
                            b'--mml-boundary\r\nContent-Disposition: form-data; name="file"; filename="offline.mmlpack"\r\n\r\n'
                            + pack.read_bytes()
                            + b"\r\n--mml-boundary--\r\n",
                            {"Content-Type": "multipart/form-data; boundary=mml-boundary"},
                        )
                        with client.open(upload, timeout=10) as response:
                            assert response.status == 200 and response.read()
                        edit = urllib.request.Request(
                            f"http://127.0.0.1:{port}/api/snapshots/a",
                            b'{"name":"Server"}',
                            {"Content-Type": "application/json"},
                            method="PUT",
                        )
                        with client.open(edit, timeout=10) as response:
                            assert response.status == 200 and response.read()
                        pack.write_bytes(request("/api/projects/export", {}))
                        subprocess.run([*bridge, str(pack)], check=True)
                        print("PASS release HTML -> extracted server -> release HTML")
            finally:
                proc.terminate()
                proc.wait(timeout=10)
        print("PASS extracted server, empty PATH, static, health, save, replace, restart, export")


if __name__ == "__main__":
    target = Path(sys.argv[1]).resolve()
    build(target, Path(sys.argv[2]).resolve())
    smoke(target)
