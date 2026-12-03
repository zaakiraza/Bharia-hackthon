<#
  The vibe-coding loop:  judge -> Claude fixes -> Antigravity polishes -> checks -> push -> repeat.
    scripts/loop.ps1                    # 3 rounds
    scripts/loop.ps1 -Rounds 5 -Yolo    # more rounds, Claude without permission limits
    scripts/loop.ps1 -NoAntigravity     # Claude only (fully unattended)
    scripts/loop.ps1 -NoPush            # don't push, just improve locally
  Stop any time with Ctrl+C. Everything is committed per round, so it's easy to roll back.
#>
param(
  [int]$Rounds = 3,
  [ValidateSet('3', '5', 'auto')][string]$Mission = 'auto',
  [switch]$Yolo,
  [switch]$NoAntigravity,
  [switch]$NoPush,
  [int]$AntigravityTimeoutMin = 20,
  [string]$Model = 'claude-opus-5-5'
)
. (Join-Path $PSScriptRoot '_common.ps1')
$S = $PSScriptRoot

if ((Read-Utf8 (Join-Path $script:RepoRoot 'MISSION.md')) -match 'Paste the mission page here') {
  throw 'MISSION.md is still the template. Paste the mission text into it first.'
}

for ($r = 1; $r -le $Rounds; $r++) {
  Write-Host "`n===== ROUND $r / $Rounds =====" -ForegroundColor White

  & "$S\judge.ps1" -Mission $Mission -Yolo:$Yolo -Model $Model

  & "$S\ask-claude.ps1" -FromHandoff -Yolo:$Yolo -Model $Model

  if (-not $NoAntigravity) {
    & "$S\ask-antigravity.ps1" -FromHandoff -Wait -TimeoutMin $AntigravityTimeoutMin
    # Antigravity may hand logic bugs back to Claude.
    if ((Get-QueueItems 'Queue for Claude').Count -gt 0) { & "$S\ask-claude.ps1" -FromHandoff -Yolo:$Yolo -Model $Model }
  }

  if (-not $NoPush) {
    try { & "$S\ship.ps1" "Improve build (round $r)" }
    catch {
      Write-Warning "Ship failed: $($_.Exception.Message). Asking Claude to fix, then retrying once."
      & "$S\ask-claude.ps1" "The build or tests fail before push: $($_.Exception.Message). Run the build and tests, fix the cause with the smallest change." -Yolo:$Yolo -Model $Model
      try { & "$S\ship.ps1" "Fix build (round $r)" } catch { Write-Warning "Still failing; skipping push this round. $($_.Exception.Message)" }
    }
  }
}
Write-Host "`nLoop done. Read JUDGE.md for the latest score." -ForegroundColor Green
