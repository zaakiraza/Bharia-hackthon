# Opens this repo in Antigravity (needed before ask-antigravity.ps1 can target it).
. (Join-Path $PSScriptRoot '_common.ps1')
& (Get-AntigravityCli) --reuse-window $script:RepoRoot
