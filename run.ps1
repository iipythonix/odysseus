<#
  Odysseus - Windows launcher (PowerShell)

  The app was written for a Linux/macOS default where the filesystem and
  console encoding is UTF-8. On Windows the default is the legacy ANSI code
  page (cp1252), which can't decode the emoji / box-drawing bytes in the
  bundled HTML, JSON state, and prompts -> UnicodeDecodeError 500s.

  This launcher enables Python UTF-8 Mode (PYTHONUTF8=1 / -X utf8) so that
  open(), stdout, and locale.getpreferredencoding() all use UTF-8, matching
  the Linux behaviour the code assumes. Use this to run Odysseus on Windows.

  Usage:
    .\run.ps1                       # bind 127.0.0.1:7000 (localhost only)
    .\run.ps1 -BindHost 0.0.0.0     # expose on the LAN (see Security Notes)
    .\run.ps1 -Port 8080
#>
param(
    [string]$BindHost = "127.0.0.1",
    [int]$Port = 7000
)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here

# Force Python UTF-8 mode for every child of this process.
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"

$py = Join-Path $here "venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    Write-Host "Python venv not found at venv\Scripts\python.exe" -ForegroundColor Yellow
    Write-Host "First-time setup:" -ForegroundColor Yellow
    Write-Host "  python -m venv venv"
    Write-Host "  venv\Scripts\Activate.ps1"
    Write-Host "  pip install -r requirements.txt"
    Write-Host "  python setup.py"
    exit 1
}

Write-Host "Starting Odysseus on http://$BindHost`:$Port (UTF-8 mode)" -ForegroundColor Green
& $py -X utf8 -m uvicorn app:app --host $BindHost --port $Port
