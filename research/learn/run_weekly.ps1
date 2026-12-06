# The weekly learning run (Windows Task Scheduler, "Household Economics Weekly Learning", Saturday 10:00): fresh prices
# of the whole market, the study again, and a dated copy of the report next to the data. Indicator changes from it go
# through review in Claude Code and the user's approval, never automatically.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$data = Join-Path $env:LOCALAPPDATA "Household Economics\learn"
$env:PYTHONIOENCODING = "utf-8"
New-Item -ItemType Directory -Force $data | Out-Null
$log = Join-Path $data "weekly.log"
"=== $(Get-Date -Format s)" | Add-Content $log
python (Join-Path $PSScriptRoot "fetch_universe.py") $data 2>&1 | Add-Content $log
python (Join-Path $PSScriptRoot "learn.py") $data (Join-Path $root "docs\learn-report.md") 2>&1 | Select-Object -Last 5 | Add-Content $log
Copy-Item (Join-Path $root "docs\learn-report.md") (Join-Path $data ("learn-report-" + (Get-Date -Format yyyy-MM-dd) + ".md"))
