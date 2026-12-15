#!/bin/sh
# Run on the NAS as root by deploy-nas.ps1: installs the unpacked app into $1 and (re)starts it.
# With an image name as $2, the NAS runs that image from GitHub and installs new ones by itself.
set -e
# sudo's PATH on DSM can leave out where Container Manager puts docker.
export PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
src=$(cd "$(dirname "$0")/.." && pwd)
dir=$1
image=$2
scan=$3

mkdir -p "$dir"
cp -R "$src/." "$dir/"
cd "$dir"

if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(tr -dc A-Za-z0-9 </dev/urandom | head -c 32)/" .env
  chmod 600 .env
  echo 'Created .env with a random database password. Edit it on the NAS to add USDA_API_KEY or APP_ORIGIN.'
fi
# Sets a line in .env, adding it if it's missing.
setting() {
  if grep -q "^$1=" .env; then sed -i "s#^$1=.*#$1=$2#" .env; else echo "$1=$2" >> .env; fi
}
if [ -n "$image" ]; then
  setting APP_IMAGE "$image"
  if [ "$scan" = scan ]; then setting OLLAMA_URL http://ollama:11434; fi
  # Keeps the camera scan's model running once it was turned on.
  if [ "$scan" = scan ] || grep -q '^COMPOSE_PROFILES=.*scan' .env; then setting COMPOSE_PROFILES autodeploy,scan; else setting COMPOSE_PROFILES autodeploy; fi
fi

if docker compose version >/dev/null 2>&1; then dc='docker compose'; else dc='docker-compose'; fi
if grep -q '^APP_IMAGE=.' .env; then
  $dc pull app
  $dc up -d --remove-orphans
else
  $dc up -d --build --remove-orphans
fi
$dc ps
rm -rf "$src"
