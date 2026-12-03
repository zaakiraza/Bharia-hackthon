<#
  Send a task to the Antigravity agent (opens it in the Antigravity window that has this repo open).
    scripts/ask-antigravity.ps1 "make the game-over screen shake and fade in"
    scripts/ask-antigravity.ps1 -FromHandoff                 # works the "Queue for Antigravity" section
    scripts/ask-antigravity.ps1 -FromHandoff -Wait -TimeoutMin 20   # blocks until Antigravity sets ANTIGRAVITY_IDLE
  Requirement: this repo is open in Antigravity (scripts/open-in-antigravity.ps1).
#>
param(
  [Parameter(Position = 0)][string]$Task,
  [switch]$FromHandoff,
  [switch]$Wait,
  [int]$TimeoutMin = 20
)
. (Join-Path $PSScriptRoot '_common.ps1')

if (-not $Task -and -not $FromHandoff) { throw 'Give a task string or -FromHandoff.' }
if ($Task) { Add-QueueItem 'Queue for Antigravity' $Task }
if ((Get-QueueItems 'Queue for Antigravity').Count -eq 0) { Write-Host 'Antigravity queue is empty. Nothing to do.'; exit 0 }

$prompt = 'Run the handoff workflow: read AGENTS.md and HANDOFF.md in the repo root, then complete every item under "Queue for Antigravity" exactly as .agent/workflows/handoff.md describes. Verify each change in the browser. When the queue is empty, set the Status line in HANDOFF.md to ANTIGRAVITY_IDLE.'

Set-HandoffStatus 'ANTIGRAVITY_PENDING'
$cli = Get-AntigravityCli
Push-Location $script:RepoRoot
try { & $cli chat --mode agent --reuse-window $prompt } finally { Pop-Location }
Write-Host '-> Sent to Antigravity agent.' -ForegroundColor Magenta

if (-not $Wait) { exit 0 }

$deadline = (Get-Date).AddMinutes($TimeoutMin)
Write-Host "Waiting up to $TimeoutMin min for ANTIGRAVITY_IDLE in HANDOFF.md..."
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 15
  $s = Get-HandoffStatus
  if ($s -eq 'ANTIGRAVITY_IDLE') { Write-Host 'OK Antigravity finished.' -ForegroundColor Green; exit 0 }
}
Write-Warning "Antigravity did not finish within $TimeoutMin min (Status: $(Get-HandoffStatus)). Check its window. It may be waiting for you to accept a step."
exit 2
