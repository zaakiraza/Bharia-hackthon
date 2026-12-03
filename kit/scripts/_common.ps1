# Shared helpers for the hackathon kit scripts (Windows PowerShell 5.1 compatible).
$ErrorActionPreference = 'Stop'

# UTF-8 everywhere (PS 5.1 defaults to ASCII/UTF-16, which mangles prompts and files).
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $OutputEncoding

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$script:Handoff  = Join-Path $script:RepoRoot 'HANDOFF.md'
$script:LogDir   = Join-Path $script:RepoRoot '.handoff-logs'
$script:DefaultModel = 'claude-opus-5-5'

function Write-Utf8([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding $false))
}

function Read-Utf8([string]$Path) {
  if (Test-Path $Path) { return [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8) }
  return ''
}

function Get-HandoffStatus {
  $m = [regex]::Match((Read-Utf8 $script:Handoff), '(?m)^Status:\s*(\S+)')
  if ($m.Success) { return $m.Groups[1].Value }
  return ''
}

function Set-HandoffStatus([string]$Status) {
  $text = Read-Utf8 $script:Handoff
  $text = [regex]::Replace($text, '(?m)^Status:.*$', "Status: $Status")
  Write-Utf8 $script:Handoff $text
}

# Returns the non-comment, non-empty lines under a "## <Heading>" section.
function Get-QueueItems([string]$HeadingStartsWith) {
  $items = @(); $inSection = $false
  foreach ($line in ((Read-Utf8 $script:Handoff) -split "`r?`n")) {
    if ($line -match '^## ') { $inSection = $line.StartsWith("## $HeadingStartsWith") ; continue }
    if ($inSection -and $line.Trim() -and $line.Trim() -notmatch '^<!--') { $items += $line }
  }
  return ,$items
}

function Add-QueueItem([string]$HeadingStartsWith, [string]$Item) {
  $lines = [System.Collections.Generic.List[string]]((Read-Utf8 $script:Handoff) -split "`r?`n")
  $idx = -1
  for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i].StartsWith("## $HeadingStartsWith")) { $idx = $i; break } }
  if ($idx -lt 0) { throw "Section '## $HeadingStartsWith' not found in HANDOFF.md" }
  $insert = $idx + 1
  while ($insert -lt $lines.Count -and $lines[$insert] -notmatch '^## ' -and ($lines[$insert].Trim() -match '^<!--|^- ' )) { $insert++ }
  $lines.Insert($insert, "- $Item")
  Write-Utf8 $script:Handoff ($lines -join "`n")
}

function New-LogPath([string]$Prefix) {
  if (-not (Test-Path $script:LogDir)) { New-Item -ItemType Directory -Force $script:LogDir | Out-Null }
  return Join-Path $script:LogDir ("{0}-{1}.log" -f $Prefix, (Get-Date -Format 'yyyyMMdd-HHmmss'))
}

function Invoke-Claude([string]$Prompt, [string]$Model = $script:DefaultModel, [switch]$Yolo, [string]$LogPrefix = 'claude') {
  $log = New-LogPath $LogPrefix
  $cliArgs = @('-p', '--model', $Model)
  if ($Yolo) { $cliArgs += '--dangerously-skip-permissions' }
  else {
    $cliArgs += @('--permission-mode', 'acceptEdits', '--allowedTools',
      'Read', 'Edit', 'Write', 'Glob', 'Grep',
      'Bash(npm *)', 'Bash(npx *)', 'Bash(node *)', 'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)',
      'PowerShell(npm *)', 'PowerShell(npx *)', 'PowerShell(node *)', 'PowerShell(git status*)', 'PowerShell(git diff*)', 'PowerShell(git log*)')
  }
  Write-Host "-> Claude ($Model) working... log: $log" -ForegroundColor Cyan
  Push-Location $script:RepoRoot
  try { $Prompt | & claude @cliArgs 2>&1 | Tee-Object -FilePath $log | Out-Host }
  finally { Pop-Location }
  return $LASTEXITCODE
}

function Get-AntigravityCli {
  $c = Get-Command antigravity-ide -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $p = Join-Path $env:LOCALAPPDATA 'Programs\Antigravity IDE\bin\antigravity-ide.cmd'
  if (Test-Path $p) { return $p }
  throw 'Antigravity CLI (antigravity-ide) not found.'
}
