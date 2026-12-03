<#
  Claude plays the harshest judge: scores the build against SCORING.md, writes JUDGE.md,
  and queues the highest-value fixes into HANDOFF.md for both agents.
    scripts/judge.ps1
    scripts/judge.ps1 -Mission 5
#>
param(
  [ValidateSet('3', '5', 'auto')][string]$Mission = 'auto',
  [int]$MaxTasks = 6,
  [switch]$Yolo,
  [string]$Model = 'claude-opus-5-5'
)
. (Join-Path $PSScriptRoot '_common.ps1')

$prompt = @"
You are the harshest judge at a hackathon where every team builds with Claude. Read MISSION.md, SCORING.md, STANDOUT.md, PLAN.md, HANDOFF.md and the whole codebase. Mission: $Mission (auto = infer from MISSION.md).

1. Run the project the way a judge would (install, build, start, tests if present). Note every error.
2. Score each criterion of the relevant mission in SCORING.md with points and a one-line reason. Be strict: generic Claude-looking output scores low.
3. Check every requirement in MISSION.md: PASS / PARTIAL / FAIL with evidence.
4. Write all of this to JUDGE.md (overwrite), ending with "Top fixes", ranked by points gained per minute of work.
5. Add the top $MaxTasks fixes to HANDOFF.md: logic/tests/bugs/data under "## Queue for Claude", visuals/animation/sound/layout/copy under "## Queue for Antigravity". One line each, specific and actionable (file names, what done looks like). Do not duplicate items already queued.
6. If the remaining time in PLAN.md says we're past 75%, queue only fixes and polish, no new features.
Do not change any source code in this step. Do not commit.
"@

Invoke-Claude -Prompt $prompt -Model $Model -Yolo:$Yolo -LogPrefix 'judge' | Out-Null
Write-Host "-> JUDGE.md updated. Claude queue: $((Get-QueueItems 'Queue for Claude').Count) | Antigravity queue: $((Get-QueueItems 'Queue for Antigravity').Count)" -ForegroundColor Yellow
