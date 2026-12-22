"""Native onedir build, Windows PE version embedding, sensitive data scan, and black-box smoke test."""

import ctypes
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WIN = sys.platform == "win32"
SEMVER_RE = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.([1-9]\d*))?$")
FORBIDDEN_DIRS = {"node_modules", ".venv", "venv"}
FORBIDDEN_EXT_RE = re.compile(r"\.(?:db|sqlite\d*|sqlite(?:-wal|-shm|-journal)?|mmlproj|mmlpack|key|pem|log)$", re.I)


def read_expected_version() -> tuple[str, tuple[int, int, int, int], bool]:
    raw = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    match = SEMVER_RE.fullmatch(raw)
    if not match:
        raise ValueError(f"Invalid VERSION: {raw!r}")
    sys.path.insert(0, str(ROOT / "backend/src"))
    from app._version import __version__

    if __version__ != raw:
        raise ValueError(f"Version mismatch between VERSION ({raw}) and app._version ({__version__})")
    numeric = (int(match.group(1)), int(match.group(2)), int(match.group(3)), 0)
    return raw, numeric, bool(match.group(4))


def is_forbidden_relpath(rel_posix: str) -> str | None:
    parts = [p for p in rel_posix.split("/") if p and p != "."]
    if not parts:
        return None
    for part in parts[:-1]:
        if part in FORBIDDEN_DIRS:
            return f"Forbidden directory '{part}' in {rel_posix}"
    name = parts[-1]
    if name in FORBIDDEN_DIRS:
        return f"Forbidden directory '{name}' in {rel_posix}"
    if "data" in parts[:-1] and name != ".gitkeep":
        return f"Unexpected business data file {rel_posix}"
    if name == ".env" or (name.startswith(".env.") and name != ".env.example"):
        return f"Sensitive env file {rel_posix}"
    if FORBIDDEN_EXT_RE.search(name):
        return f"Sensitive or user project file {rel_posix}"
    return None


def scan_directory_clean(directory: Path, label: str) -> None:
    for item in directory.rglob("*"):
        rel = item.relative_to(directory).as_posix()
        reason = is_forbidden_relpath(rel)
        if reason:
            raise ValueError(f"[{label}] {reason}")


def scan_archive_clean(archive: Path) -> None:
    names: list[str] = []
    if archive.name.endswith(".zip"):
        with zipfile.ZipFile(archive, "r") as zf:
            names = zf.namelist()
    elif archive.name.endswith(".tar.gz"):
        with tarfile.open(archive, "r:gz") as tf:
            names = tf.getnames()
    else:
        raise ValueError(f"Unsupported archive extension: {archive}")
    for name in names:
        reason = is_forbidden_relpath(name.replace("\\", "/"))
        if reason:
            raise ValueError(f"[archive:{archive.name}] {reason}")


def write_windows_version_file(dest: Path, semver: str, numeric: tuple[int, int, int, int], prerelease: bool) -> Path:
    flags = "0x2" if prerelease else "0x0"
    escaped = semver.replace("\\", "\\\\").replace("'", "\\'")
    content = f"""VSVersionInfo(
  ffi=FixedFileInfo(
    filevers={numeric},
    prodvers={numeric},
    mask=0x3f,
    flags={flags},
    OS=0x40004,
    fileType=0x1,
    subtype=0x0,
    date=(0, 0)
  ),
  kids=[
    StringFileInfo(
      [
        StringTable(
          '040904B0',
          [
            StringStruct('CompanyName', 'MML Manager'),
            StringStruct('FileDescription', 'MML Manager Server'),
            StringStruct('FileVersion', '{escaped}'),
            StringStruct('InternalName', 'mml-manager'),
            StringStruct('OriginalFilename', 'mml-manager.exe'),
            StringStruct('ProductName', 'MML Manager'),
            StringStruct('ProductVersion', '{escaped}')
          ]
        )
      ]
    ),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])
  ]
)
"""
    dest.write_text(content, encoding="utf-8")
    return dest


def verify_windows_pe_version(exe: Path, expected_semver: str, expected_numeric: tuple[int, int, int, int]) -> None:
    ver_dll = ctypes.windll.version
    path_str = str(exe)
    dummy = ctypes.c_ulong(0)
    size = ver_dll.GetFileVersionInfoSizeW(path_str, ctypes.byref(dummy))
    if not size:
        raise RuntimeError(f"Missing PE version resource on {exe}")
    buf = ctypes.create_string_buffer(size)
    if not ver_dll.GetFileVersionInfoW(path_str, 0, size, buf):
        raise RuntimeError(f"Failed reading PE version resource on {exe}")

    class VS_FIXEDFILEINFO(ctypes.Structure):
        _fields_ = [
            ("dwSignature", ctypes.c_uint32),
            ("dwStrucVersion", ctypes.c_uint32),
            ("dwFileVersionMS", ctypes.c_uint32),
            ("dwFileVersionLS", ctypes.c_uint32),
            ("dwProductVersionMS", ctypes.c_uint32),
            ("dwProductVersionLS", ctypes.c_uint32),
            ("dwFileFlagsMask", ctypes.c_uint32),
            ("dwFileFlags", ctypes.c_uint32),
            ("dwFileOS", ctypes.c_uint32),
            ("dwFileType", ctypes.c_uint32),
            ("dwFileSubtype", ctypes.c_uint32),
            ("dwFileDateMS", ctypes.c_uint32),
            ("dwFileDateLS", ctypes.c_uint32),
        ]

    ptr = ctypes.c_void_p()
    length = ctypes.c_uint(0)
    if not ver_dll.VerQueryValueW(buf, "\\", ctypes.byref(ptr), ctypes.byref(length)):
        raise RuntimeError("Missing VS_FIXEDFILEINFO in PE resource")
    ffi = ctypes.cast(ptr, ctypes.POINTER(VS_FIXEDFILEINFO)).contents
    file_tuple = (
        ffi.dwFileVersionMS >> 16,
        ffi.dwFileVersionMS & 0xFFFF,
        ffi.dwFileVersionLS >> 16,
        ffi.dwFileVersionLS & 0xFFFF,
    )
    prod_tuple = (
        ffi.dwProductVersionMS >> 16,
        ffi.dwProductVersionMS & 0xFFFF,
        ffi.dwProductVersionLS >> 16,
        ffi.dwProductVersionLS & 0xFFFF,
    )
    if file_tuple != expected_numeric or prod_tuple != expected_numeric:
        raise AssertionError(
            f"PE numeric version mismatch: file={file_tuple}, prod={prod_tuple}, expected={expected_numeric}"
        )

    for field in ("FileVersion", "ProductVersion"):
        str_ptr = ctypes.c_wchar_p()
        str_len = ctypes.c_uint(0)
        if not ver_dll.VerQueryValueW(
            buf, f"\\StringFileInfo\\040904B0\\{field}", ctypes.byref(str_ptr), ctypes.byref(str_len)
        ):
            raise RuntimeError(f"Missing PE StringFileInfo.{field}")
        if str_ptr.value != expected_semver:
            raise AssertionError(f"PE {field} mismatch: actual={str_ptr.value!r}, expected={expected_semver!r}")


def build(target: Path, static: Path) -> None:
    if (
        sys.platform not in ("linux", "win32")
        or platform.machine().lower() not in ("amd64", "x86_64")
        or sys.maxsize <= 2**32
    ):
        raise RuntimeError("Requires native Windows/Linux x64")

    semver, numeric, prerelease = read_expected_version()
    scan_directory_clean(ROOT / "backend/src/app", "backend/src/app")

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
        ]
        if WIN:
            version_file = write_windows_version_file(stage / "version_info.txt", semver, numeric, prerelease)
            args.extend(["--version-file", str(version_file)])
        args.append(str(ROOT / "scripts/launcher.py"))

        subprocess.run(args, cwd=stage, check=True)
        bundle = stage / "dist/mml-manager"
        scan_directory_clean(bundle, "pyinstaller-bundle")
        ext = "zip" if WIN else "gztar"
        shutil.make_archive(str(stage / "server"), ext, bundle)
        produced = stage / ("server.zip" if WIN else "server.tar.gz")
        scan_archive_clean(produced)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(produced, target)


def smoke(archive: Path) -> None:
    expected_semver, expected_numeric, _ = read_expected_version()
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
                if WIN:
                    verify_windows_pe_version(exe, expected_semver, expected_numeric)
                ver_out = subprocess.run(
                    [str(exe), "--version"], cwd=root, env=env, check=True, capture_output=True, text=True, timeout=15
                )
                assert ver_out.stdout.strip() == f"mml-manager {expected_semver}", ver_out.stdout
                home.mkdir()
                (home / "config.yaml").write_text(f"server:\n  port: {port}\ndatabase:\n  path: data/app.db\n")
            proc = subprocess.Popen([str(exe)], cwd=root, env=env)
            try:
                for _ in range(240):
                    if proc.poll() is not None:
                        raise RuntimeError("Packaged process exited")
                    try:
                        health = json.loads(request("/api/health"))
                        assert health.get("version") == expected_semver, health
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
        print(
            f"PASS extracted server ({expected_semver}), PE/CLI version, empty PATH, static, health, save, restart, export"
        )


if __name__ == "__main__":
    target_path = Path(sys.argv[1]).resolve()
    build(target_path, Path(sys.argv[2]).resolve())
    smoke(target_path)
