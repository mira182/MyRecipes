# Copies the committed app to a Synology NAS over SSH and (re)starts it there.
# Usage: .\scripts\deploy-nas.ps1 -Target admin@192.168.1.10 [-Port 22] [-Dir /volume2/Apps/MyRecipes]
# The NAS keeps its own .env (made from .env.example on the first run) and its database.
param(
  [Parameter(Mandatory)] [string] $Target,
  [int] $Port = 22,
  [string] $Dir = '/volume2/Apps/MyRecipes'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)

if (git status --porcelain) { Write-Warning 'Uncommitted changes are not deployed: only the last commit is.' }

# Unpacked first in /tmp as you, because only root may write at the top of a volume.
$staging = '/tmp/myrecipes-deploy'
$archive = Join-Path $env:TEMP 'myrecipes-deploy.tar'
git archive --format=tar -o $archive HEAD
try {
  Write-Host "Copying to $Target ..."
  # Windows PowerShell can't redirect a file into a command, so cmd does it.
  cmd /c "ssh -p $Port $Target `"rm -rf $staging && mkdir -p $staging && tar -xf - -C $staging`" < `"$archive`""
  if ($LASTEXITCODE) { throw 'Copying to the NAS failed.' }
} finally { Remove-Item $archive }

Write-Host "Installing in $Dir (sudo asks for your DSM password) ..."
ssh -t -p $Port $Target "sudo sh $staging/scripts/nas-install.sh '$Dir'"
if ($LASTEXITCODE) { throw 'Starting the app on the NAS failed.' }
Write-Host 'Done. The app listens on port 8080 of the NAS (localhost only); point the DSM reverse proxy at it.'
