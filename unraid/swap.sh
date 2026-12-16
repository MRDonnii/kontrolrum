#!/bin/bash
# Swap the Kontrolrum container on the Unraid host to IMAGE (run as root ON the host).
#
#   swap.sh IMAGE          e.g. kontrolrum:latest
#
# Used by tools/deploy.sh (piped over ssh: bash -s -- IMAGE < unraid/swap.sh) and by the host helper unraid/update-runner.sh
# (from the verified source package of the version it installs). The new container is created next to the old one; the
# old one is only removed once the new one runs and answers /healthz. Otherwise the old one is started again, and IMAGE is
# pointed back at the image the old container ran (so Unraid's "Apply"/edit never recreates the broken one).
# Only the 3 newest version tags of the image are kept (rollback); older ones can be rebuilt from their tag.
# Data in /mnt/user/appdata/kontrolrum/data is kept – and copied first to operations/data-backups/ (newest 5 kept).
# Env: KR_APP (/mnt/user/appdata/kontrolrum), KR_DEPLOY_LOCK (/tmp/kontrolrum-deploy.lock), KR_HEALTH_WAIT (5 s),
#      KR_SWAP_ENV (the host's own addresses, default $KR_APP/operations/swap.env – see unraid/swap.env.example).
# No address of a particular network is in this script: the container's LAN IP, the route to the host and the WebUI/icon
# links come from swap.env on the host (written once at install). Without it nothing is changed.
set -euo pipefail
IMAGE=${1:?usage: swap.sh IMAGE}
[[ "$IMAGE" =~ ^[a-z0-9./:_-]{1,200}$ ]] || { echo "ugyldigt image: $IMAGE" >&2; exit 2; }
APP=${KR_APP:-/mnt/user/appdata/kontrolrum}
SWAP_ENV=${KR_SWAP_ENV:-$APP/operations/swap.env}
[ -r "$SWAP_ENV" ] || { echo "$SWAP_ENV mangler – kopiér unraid/swap.env.example dertil og udfyld den. Intet er ændret." >&2; exit 2; }
KR_LAN_IP='' KR_LAN_MAC='' KR_HOST_ROUTE='' KR_WEBUI='' KR_ICON_URL=''
# shellcheck source=/dev/null
. "$SWAP_ENV"
[[ -z "$KR_LAN_IP" || "$KR_LAN_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || { echo "ugyldig KR_LAN_IP i $SWAP_ENV" >&2; exit 2; }
[[ -z "$KR_LAN_MAC" || "$KR_LAN_MAC" =~ ^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$ ]] || { echo "ugyldig KR_LAN_MAC i $SWAP_ENV" >&2; exit 2; }
GHCR=ghcr.io/mrdonnii/kontrolrum
exec 7>"${KR_DEPLOY_LOCK:-/tmp/kontrolrum-deploy.lock}"
flock -w 900 7 || { echo "en anden udrulning af Kontrolrum kører" >&2; exit 1; }

# Two networks: the user-defined bridge "a-kontrolrum" (published ports, default gateway, route to the Unraid host)
# and br0 with its own LAN IP (KR_LAN_IP; port 80 → the WebUI name). Docker only publishes ports on the network that
# holds the default gateway. gw-priority=-1 keeps br0 from taking it, but Unraid's rc.docker recreates br0 on every
# Docker start and reconnects the container without gw-priority. Then the tie goes to the network name that sorts
# first, hence "a-kontrolrum" (before "br0"); with the old name "kontrolrum" port 8470 died after every reboot.
NET=a-kontrolrum
RUN_ARGS=(--restart unless-stopped --network "$NET")
# KR_LAN_MAC keeps the same MAC on br0 across updates; without it Docker picks a new random one each time, and the
# router sees a new client and an IP conflict on KR_LAN_IP.
[ -n "$KR_LAN_IP" ] && RUN_ARGS+=(--network "name=br0,ip=$KR_LAN_IP,gw-priority=-1${KR_LAN_MAC:+,mac-address=$KR_LAN_MAC}")
RUN_ARGS+=(--cap-add NET_ADMIN --sysctl net.ipv4.ip_unprivileged_port_start=0)
[ -n "$KR_HOST_ROUTE" ] && RUN_ARGS+=(-e "HOST_ROUTE=$KR_HOST_ROUTE")
RUN_ARGS+=(-e EXTRA_PORTS=80 -e HTTPS_PORT=443
  -p 8470:8470 -p 8480-8519:8480-8519 -e TZ=Europe/Copenhagen -e PROXY_PORTS=8480-8519
  -v "$APP/data:/data" -v /mnt/user/backup:/backup:ro
  --label net.unraid.docker.managed=dockerman)
[ -n "$KR_WEBUI" ] && RUN_ARGS+=(--label "net.unraid.docker.webui=$KR_WEBUI")
[ -n "$KR_ICON_URL" ] && RUN_ARGS+=(--label "net.unraid.docker.icon=$KR_ICON_URL")

mkdir -p "$APP/data" && { chown -R 99:100 "$APP/data" 2>/dev/null || true; }
# A copy of the data folder before anything changes (settings.json, site.json, services.json, …; the desktop builds are
# left out – they are fetched again). Only root can read the copies. Nothing in data/ itself is touched.
BK="$APP/operations/data-backups"
( umask 077; mkdir -p "$BK" && tar -czf "$BK/data-$(date -u +%Y%m%dT%H%M%SZ).tar.gz" -C "$APP" --exclude=data/desktop data ) ||
  { echo "kunne ikke tage en kopi af data/ – intet er ændret" >&2; exit 1; }
find "$BK" -maxdepth 1 -name 'data-*.tar.gz' -printf '%T@ %p\n' | sort -rn | tail -n +6 | cut -d' ' -f2- | while read -r old; do rm -f -- "$old"; done
docker network inspect "$NET" >/dev/null 2>&1 || {
  # the old bridge name "kontrolrum" holds the same subnet: move the running container off it first
  if docker network inspect kontrolrum >/dev/null 2>&1; then
    docker network disconnect -f kontrolrum Kontrolrum >/dev/null 2>&1 || true
    docker network rm kontrolrum >/dev/null
  fi
  docker network create --driver bridge --subnet 172.31.250.0/24 --gateway 172.31.250.1 "$NET" >/dev/null
}
OLD_IMAGE=$(docker inspect -f '{{.Image}}' Kontrolrum 2>/dev/null || true)
docker rm -f Kontrolrum-new >/dev/null 2>&1 || true
docker create --name Kontrolrum-new "${RUN_ARGS[@]}" "$IMAGE" >/dev/null
docker stop -t 10 Kontrolrum >/dev/null 2>&1 || true
docker rm -f Kontrolrum-old >/dev/null 2>&1 || true
docker rename Kontrolrum Kontrolrum-old 2>/dev/null || true
docker rename Kontrolrum-new Kontrolrum
if docker start Kontrolrum >/dev/null && sleep "${KR_HEALTH_WAIT:-5}" &&
   [ "$(docker inspect -f '{{.State.Running}}' Kontrolrum)" = true ] &&
   docker exec Kontrolrum wget -qO- http://127.0.0.1:8470/healthz >/dev/null; then
  docker rm -f Kontrolrum-old >/dev/null 2>&1 || true
  docker image prune -f >/dev/null
  # keep the 3 newest version tags (rollback); the rest are on GitHub as tags v<version>
  for repo in kontrolrum "$GHCR"; do
    docker images --format '{{.Tag}}' "$repo" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V -r | tail -n +4 |
      sed "s|^|$repo:|" | xargs -r docker rmi >/dev/null 2>&1 || true
  done
  echo "Kontrolrum kører nu $IMAGE"
else
  echo "Ny container startede ikke – ruller tilbage:"; docker logs Kontrolrum 2>&1 | tail -5
  docker rm -f Kontrolrum >/dev/null 2>&1 || true
  docker rename Kontrolrum-old Kontrolrum && docker start Kontrolrum >/dev/null
  if [ -n "$OLD_IMAGE" ]; then docker tag "$OLD_IMAGE" "$IMAGE" >/dev/null 2>&1 || true; fi
  exit 1
fi
