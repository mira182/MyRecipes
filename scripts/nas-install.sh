#!/bin/sh
# Run on the NAS as root by deploy-nas.ps1: installs the unpacked app into $1 and (re)starts it.
set -e
# sudo's PATH on DSM can leave out where Container Manager puts docker.
export PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
src=$(cd "$(dirname "$0")/.." && pwd)
dir=$1

mkdir -p "$dir"
cp -R "$src/." "$dir/"
cd "$dir"

if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(tr -dc A-Za-z0-9 </dev/urandom | head -c 32)/" .env
  chmod 600 .env
  echo 'Created .env with a random database password. Edit it on the NAS to add USDA_API_KEY or APP_ORIGIN.'
fi

if docker compose version >/dev/null 2>&1; then dc='docker compose'; else dc='docker-compose'; fi
$dc up -d --build --remove-orphans
$dc ps
rm -rf "$src"
