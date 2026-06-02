"""Windows system-tray launcher for Odysseus.

Runs the uvicorn server as a child process and puts an icon in the tray with
Open / Restart / Quit. Makes the local app feel like a desktop app.

    python tray.py            (or double-click run-tray.bat)

Needs `pystray` (Pillow ships with the app already):
    pip install pystray
"""

import os
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

HOST = os.environ.get("ODYSSEUS_HOST", "127.0.0.1")
PORT = os.environ.get("ODYSSEUS_PORT", "7000")
URL = f"http://{HOST}:{PORT}"
BASE = Path(__file__).resolve().parent

_proc_lock = threading.Lock()
_proc = {"p": None}


def _python() -> str:
    venv = BASE / "venv" / ("Scripts" if os.name == "nt" else "bin") / ("python.exe" if os.name == "nt" else "python")
    return str(venv) if venv.exists() else sys.executable


def start_server():
    with _proc_lock:
        if _proc["p"] and _proc["p"].poll() is None:
            return
        env = dict(os.environ)
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        argv = [_python(), "-X", "utf8", "-m", "uvicorn", "app:app", "--host", HOST, "--port", PORT]
        flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
        _proc["p"] = subprocess.Popen(argv, cwd=str(BASE), env=env, creationflags=flags)


def wait_ready(timeout: float = 60.0) -> bool:
    """Poll the server until it answers (or timeout elapses). Opening the
    browser only after the app responds avoids the connection-refused flash
    while uvicorn is still importing. /api/version is auth-exempt and trivial."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{URL}/api/version", timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            pass  # not up yet
        time.sleep(0.4)
    return False


def open_when_ready():
    """Wait for the server, then open the browser (runs off the main thread so
    the tray icon stays responsive while the server boots)."""
    wait_ready()
    webbrowser.open(URL)


def stop_server():
    with _proc_lock:
        p = _proc["p"]
        if p and p.poll() is None:
            try:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                else:
                    p.terminate()
            except Exception:
                pass
        _proc["p"] = None


def _icon_image():
    from PIL import Image, ImageDraw
    img = Image.new("RGB", (64, 64), (40, 44, 52))
    d = ImageDraw.Draw(img)
    d.ellipse((12, 12, 52, 52), outline=(224, 108, 117), width=5)
    d.line((20, 44, 32, 20, 44, 44), fill=(156, 222, 242), width=4)
    return img


def main():
    try:
        import pystray
    except ImportError:
        print("pystray is not installed. Run:  pip install pystray")
        print("Starting the server without a tray icon instead…")
        start_server()
        open_when_ready()
        try:
            _proc["p"].wait()
        except KeyboardInterrupt:
            stop_server()
        return

    start_server()
    # Open the window once the server answers, on a background thread so the
    # tray icon appears immediately instead of after the boot wait.
    threading.Thread(target=open_when_ready, name="open-when-ready", daemon=True).start()

    def _open(icon, item):
        webbrowser.open(URL)

    def _restart(icon, item):
        stop_server()
        start_server()

    def _quit(icon, item):
        stop_server()
        icon.stop()

    menu = pystray.Menu(
        pystray.MenuItem("Open Odysseus", _open, default=True),
        pystray.MenuItem("Restart server", _restart),
        pystray.MenuItem("Quit", _quit),
    )
    icon = pystray.Icon("odysseus", _icon_image(), "Odysseus", menu)
    icon.run()
    stop_server()


if __name__ == "__main__":
    main()
