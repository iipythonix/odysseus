@echo off
REM Odysseus desktop app — starts the backend and opens a chromeless app window.
REM Prefers the compiled exe; falls back to running the Bun launcher directly.
cd /d "%~dp0"
if exist "desktop\dist\Odysseus.exe" (
  "desktop\dist\Odysseus.exe"
) else (
  where bun >nul 2>nul && ( cd desktop && bun run start ) || (
    echo Bun not found and desktop\dist\Odysseus.exe not built.
    echo Build it with:  cd desktop ^&^& bun install ^&^& bun run build
    pause
  )
)
