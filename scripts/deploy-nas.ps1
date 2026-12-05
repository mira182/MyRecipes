# Copies the committed app to a Synology NAS over SSH and (re)starts it there.
# Usage: .\scripts\deploy-nas.ps1 -Target admin@192.168.1.10 [-Port 22] [-Dir /volume1/docker/myrecipes]
# The NAS keeps its own .env (made from .env.example on the first run) and its database.
param(
  [Parameter(Mandatory)] [string] $Target,
  [int] $Port = 22,
  [string] $Dir = '/volume1/docker/myrecipes'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)

if (git status --porcelain) { Write-Warning 'Uncommitted changes are not deployed: only the last commit is.' }

$archive = Join-Path $env:TEMP 'myrecipes-deploy.tar'
git archive --format=tar -o $archive HEAD
try {
  Write-Host "Copying to ${Target}:$Dir ..."
  # Windows PowerShell can't redirect a file into a command, so cmd does it.
  cmd /c "ssh -p $Port $Target `"mkdir -p '$Dir' && tar -xf - -C '$Dir'`" < `"$archive`""
  if ($LASTEXITCODE) { throw 'Copying to the NAS failed.' }
} finally { Remove-Item $archive }

# sudo asks for your DSM password; Synology's docker needs root.
$remote = @"
set -e
cd '$Dir'
if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=`$(tr -dc A-Za-z0-9 </dev/urandom | head -c 32)/" .env
  echo 'Created .env with a random database password. Edit it on the NAS to add USDA_API_KEY or APP_ORIGIN.'
fi
if sudo docker compose version >/dev/null 2>&1; then DC='sudo docker compose'; else DC='sudo docker-compose'; fi
`$DC up -d --build --remove-orphans
`$DC ps
"@
ssh -t -p $Port $Target ($remote -replace "`r", '')
if ($LASTEXITCODE) { throw 'Starting the app on the NAS failed.' }
Write-Host 'Done. The app listens on port 8080 of the NAS (localhost only); point the DSM reverse proxy at it.'
