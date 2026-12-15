# Copies the committed app to a Synology NAS over SSH and (re)starts it there.
# Usage: .\scripts\deploy-nas.ps1 -Target admin@192.168.1.10 [-Port 22] [-Dir /volume2/Apps/MyRecipes] [-Tag test] [-Scan]
# -Tag test runs the image of a branch published by hand (see publish.yml); run again without it to go back.
# -Scan turns on the camera scan's model (see Camera scan in the README).
# The NAS keeps its own .env (made from .env.example on the first run) and its database.
#
# The app itself comes from the image GitHub publishes on every push to main, and the NAS installs
# new images by itself. So this script is only needed once, and again after compose.yml changes.
# Push first: the NAS runs the newest published image, not the code on this computer.
param(
  [Parameter(Mandatory)] [string] $Target,
  [int] $Port = 22,
  [string] $Dir = '/volume2/Apps/MyRecipes',
  [string] $Tag = 'latest',
  [switch] $Scan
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

# ghcr.io/<owner>/<repo>, from the GitHub address this repository pushes to.
$origin = git remote get-url origin
if ($origin -notmatch 'github\.com[:/]([^/]+/[^/]+?)(\.git)?$') { throw "origin isn't a GitHub repository: $origin" }
$image = "ghcr.io/$($Matches[1].ToLower()):$Tag"

Write-Host "Installing in $Dir, running $image (sudo asks for your DSM password) ..."
ssh -t -p $Port $Target "sudo sh $staging/scripts/nas-install.sh '$Dir' '$image' '$(if ($Scan) { 'scan' })'"
if ($LASTEXITCODE) { throw 'Starting the app on the NAS failed.' }
Write-Host 'Done. The app listens on port 8080 of the NAS (localhost only); point the DSM reverse proxy at it.'
