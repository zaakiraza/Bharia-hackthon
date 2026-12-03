<#
  Send a task to Claude Code (headless) from Antigravity, a teammate, or the loop.
    scripts/ask-claude.ps1 "fix the collision bug in game.js"
    scripts/ask-claude.ps1 -FromHandoff          # works the "Queue for Claude" section
    scripts/ask-claude.ps1 -FromHandoff -Yolo    # no permission limits (throwaway repos only)
#>
param(
  [Parameter(Position = 0)][string]$Task,
  [switch]$FromHandoff,
  [switch]$Yolo,
  [string]$Model = 'claude-opus-5-5'
)
. (Join-Path $PSScriptRoot '_common.ps1')

if (-not $Task -and -not $FromHandoff) { throw 'Give a task string or -FromHandoff.' }

if ($Task) {
  Add-QueueItem 'Queue for Claude' $Task
}
if ((Get-QueueItems 'Queue for Claude').Count -eq 0) { Write-Host 'Claude queue is empty. Nothing to do.'; exit 0 }

$prompt = @"
You are Claude Code on a hackathon team. Read AGENTS.md, SCORING.md, STANDOUT.md, MISSION.md, PLAN.md and HANDOFF.md first.

Work through EVERY item under "## Queue for Claude" in HANDOFF.md, top to bottom:
1. Move the item to "## In progress" with the files you claim.
2. Implement it with the smallest change that works. Do not touch files another agent has claimed.
3. Verify: build/run it and run the tests if the project has them (npm test / npm run build). Fix what you break.
4. Move the item to "## Done" as "- [claude] what changed - how verified".
If an item is purely visual polish, move it to "## Queue for Antigravity" instead.
When the queue is empty, set the Status line in HANDOFF.md to CLAUDE_IDLE.
Do NOT git commit or push. End with a 3-line summary.
"@

Set-HandoffStatus 'CLAUDE_WORKING'
$code = Invoke-Claude -Prompt $prompt -Model $Model -Yolo:$Yolo -LogPrefix 'claude'
if ((Get-HandoffStatus) -eq 'CLAUDE_WORKING') { Set-HandoffStatus 'CLAUDE_IDLE' }
exit $code
