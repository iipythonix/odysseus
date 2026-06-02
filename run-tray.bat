@echo off
REM Odysseus - launch the system-tray app (starts the server + tray icon).
cd /d "%~dp0"
set PYTHONUTF8=1
if exist "venv\Scripts\python.exe" (
  "venv\Scripts\python.exe" tray.py
) else (
  python tray.py
)
