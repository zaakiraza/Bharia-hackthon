<#
  Safe push: checks Node 20, runs build + tests if they exist, then commits and pushes.
  Hidden tests run on every push, so push every working step.
    scripts/ship.ps1 "Add score and restart"
    scripts/ship.ps1 "WIP" -Force      # skip checks (only if you know why)
#>
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Message,
  [switch]$Force
)
. (Join-Path $PSScriptRoot '_common.ps1')
Push-Location $script:RepoRoot
try {
  $nodeV = (& node -v)
  if ($nodeV -notlike 'v20.*') { Write-Warning "Node is $nodeV but the competition uses Node 20. Run: nodeuse 20" }

  if (-not $Force -and (Test-Path 'package.json')) {
    $pkg = Get-Content 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json
    $scripts = $pkg.scripts
    if (-not (Test-Path 'node_modules') -and ($pkg.dependencies -or $pkg.devDependencies)) {
      if (Test-Path 'package-lock.json') { npm ci } else { npm install }
      if ($LASTEXITCODE -ne 0) { throw 'npm install failed. Not pushing.' }
    }
    if ($scripts -and $scripts.build) {
      Write-Host '-> npm run build' -ForegroundColor Cyan; npm run build
      if ($LASTEXITCODE -ne 0) { throw 'Build failed. Not pushing. Fix it or run: scripts/ask-claude.ps1 "build is failing, fix it"' }
    }
    if ($scripts -and $scripts.test -and $scripts.test -notmatch 'no test specified') {
      Write-Host '-> npm test' -ForegroundColor Cyan; npm test
      if ($LASTEXITCODE -ne 0) { throw 'Tests failed. Not pushing. Fix it or run: scripts/ask-claude.ps1 "tests are failing, fix them"' }
    }
  }

  git add -A
  git diff --cached --quiet
  if ($LASTEXITCODE -eq 0) { Write-Host 'Nothing to commit.'; exit 0 }
  git commit -m $Message
  if ($LASTEXITCODE -ne 0) { throw 'Commit failed.' }
  git push
  if ($LASTEXITCODE -ne 0) { throw 'Push failed. Try: git pull --rebase, then ship again.' }
  Write-Host "OK Pushed: $Message. Check the hidden-test count on the mission page and log it in PLAN.md." -ForegroundColor Green
}
finally { Pop-Location }
