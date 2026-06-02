@echo off
REM Odysseus - Windows launcher (double-click friendly)
REM Enables Python UTF-8 mode so the app behaves like it does on Linux/macOS.
REM See run.ps1 for the rationale and options.
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8

if not exist "venv\Scripts\python.exe" (
  echo Python venv not found at venv\Scripts\python.exe
  echo First-time setup:
  echo   python -m venv venv
  echo   venv\Scripts\activate
  echo   pip install -r requirements.txt
  echo   python setup.py
  pause
  exit /b 1
)

"venv\Scripts\python.exe" -X utf8 -m uvicorn app:app --host 127.0.0.1 --port 7000
pause
