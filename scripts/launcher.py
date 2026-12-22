from multiprocessing import freeze_support
import sys

if __name__ == "__main__":
    freeze_support()
    if "--version" in sys.argv[1:] or "-V" in sys.argv[1:]:
        from app._version import __version__

        print(f"mml-manager {__version__}")
        raise SystemExit(0)
    from app.main import run

    run()
