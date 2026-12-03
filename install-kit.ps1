<#
  Copies the agent kit into a mission repo after you clone it.
    .\install-kit.ps1 .\mission3-repo
  - Never overwrites files that already exist in the repo (warns instead).
  - Hides the kit files from git via .git/info/exclude, so they are never pushed or seen by the judges' tests.
    Use -Commit to push them instead (lets teammates' laptops get them on pull).
#>
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$RepoPath,
  [switch]$Commit
)
$ErrorActionPreference = 'Stop'
$kit  = Join-Path $PSScriptRoot 'kit'
$repo = (Resolve-Path $RepoPath).Path
if (-not (Test-Path (Join-Path $repo '.git'))) { throw "$repo is not a git repo. Clone the mission repo first." }

$copied = @(); $skipped = @()
Get-ChildItem $kit -Recurse -File -Force | ForEach-Object {
  $rel  = $_.FullName.Substring($kit.Length + 1)
  $dest = Join-Path $repo $rel
  if (Test-Path $dest) { $skipped += $rel; return }
  New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
  Copy-Item $_.FullName $dest
  $copied += $rel
}

if (-not $Commit) {
  $exclude = Join-Path $repo '.git\info\exclude'
  $existing = if (Test-Path $exclude) { [IO.File]::ReadAllText($exclude) } else { '' }
  $entries = @('# hackathon agent kit', 'AGENTS.md', 'CLAUDE.md', 'SCORING.md', 'STANDOUT.md', 'MISSION.md', 'PLAN.md', 'HANDOFF.md', 'JUDGE.md', '.agent/', 'scripts/_common.ps1', 'scripts/ask-claude.ps1', 'scripts/ask-antigravity.ps1', 'scripts/judge.ps1', 'scripts/ship.ps1', 'scripts/loop.ps1', 'scripts/open-in-antigravity.ps1', '.handoff-logs/')
  $toAdd = $entries | Where-Object { $existing -notmatch ('(?m)^' + [regex]::Escape($_) + '$') }
  if ($toAdd) { [IO.File]::AppendAllText($exclude, "`n" + ($toAdd -join "`n") + "`n", (New-Object System.Text.UTF8Encoding $false)) }
} else {
  $gi = Join-Path $repo '.gitignore'
  if (-not (Test-Path $gi) -or ([IO.File]::ReadAllText($gi) -notmatch '\.handoff-logs')) {
    [IO.File]::AppendAllText($gi, "`n.handoff-logs/`n", (New-Object System.Text.UTF8Encoding $false))
  }
}

Write-Host "Installed kit into $repo" -ForegroundColor Green
Write-Host "  copied:  $($copied.Count) files"
if ($skipped) { Write-Warning "Skipped (already exist, merge by hand if needed): $($skipped -join ', ')" }
Write-Host "  git:     $(if ($Commit) { 'kit files WILL be committed' } else { 'kit files hidden via .git/info/exclude' })"
Write-Host "`nNext: paste the mission into MISSION.md, then run scripts\open-in-antigravity.ps1"
