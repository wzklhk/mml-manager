"""Black-box check for first-run defaults and an occupied loopback port."""

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def check(archive):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        app = root / "程序 目录"
        home = root / "用户 数据"
        shutil.unpack_archive(archive, app)
        command = [str(app / ("mml-manager.exe" if os.name == "nt" else "mml-manager"))]
        env = {
            key: value
            for key, value in os.environ.items()
            if key.upper() in ("SYSTEMROOT", "WINDIR", "USERPROFILE", "HOME", "TMP", "TEMP", "LC_ALL", "LANG")
        }
        env.update(PATH="", MML_DATA_DIR=str(home))
        with socket.socket() as port:
            port.bind(("127.0.0.1", 5000))
            port.listen()
            result = subprocess.run(command, cwd=root, env=env, capture_output=True, timeout=60)
            log = result.stdout + result.stderr
            assert result.returncode and b"5000" in log and b"127.0.0.1" in log, log[-500:]
        assert (home / "config.yaml").is_file()
        assert (home / "data/mml_config.db").is_file()
        proc = subprocess.Popen(command, cwd=root, env=env)
        try:
            for _ in range(240):
                if proc.poll() is not None:
                    raise RuntimeError("Startup failed")
                try:
                    with socket.create_connection(("127.0.0.1", 5000), timeout=2) as connection:
                        connection.sendall(b"GET /api/health HTTP/1.0\r\nHost: localhost\r\n\r\n")
                        with connection.makefile("rb") as response:
                            assert b'"status":"ok"' in response.read()
                    break
                except OSError:
                    time.sleep(0.25)
            else:
                raise TimeoutError("No health response")
        finally:
            proc.terminate()
            proc.wait(timeout=10)
        print("PASS default bind, occupied port, initial configuration and database, restart")


if __name__ == "__main__":
    check(Path(sys.argv[1]).resolve())
