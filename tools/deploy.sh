#!/usr/bin/env bash
# Deploy Kontrolrum to the Unraid host. Data in /mnt/user/appdata/kontrolrum/data is kept (and copied first, unraid/swap.sh).
#   tools/deploy.sh --ghcr    push to GitHub, wait for the (manual) image build, pull ghcr.io image on Unraid, recreate
#   tools/deploy.sh [--local] build the image on Unraid from this working copy (no wait for the GitHub image build)
# Both modes first push main and tag v<version> on GitHub, so every deployed version is in the repo.
# On Unraid only the 3 newest version tags of the image are kept (older ones can be rebuilt from their tag).
# Without SSH: tools/release.sh makes a GitHub release with a source package, and "Opdatér" under Indstillinger → Om
# installs it through the host helper (unraid/update-runner.sh).
# The host, the SSH key and the addresses put into the Unraid template come from a local file that is never committed:
#   ${KR_DEPLOY_ENV:-~/.config/kontrolrum/deploy.env}   (see tools/deploy.env.example)
# SSH key: $KEY, else a temp copy of KR_SSH_KEY from deploy.env.
set -euo pipefail
MODE=local; [ "${1:-}" = "--ghcr" ] && MODE=ghcr
DEPLOY_ENV=${KR_DEPLOY_ENV:-$HOME/.config/kontrolrum/deploy.env}
[ -r "$DEPLOY_ENV" ] || { echo "$DEPLOY_ENV mangler – kopiér tools/deploy.env.example dertil og udfyld den."; exit 1; }
KR_HOST='' KR_SSH_KEY='' KR_LAN_IP='' KR_LAN_MAC='' KR_HOST_IP='' KR_WEBUI_HOST='' KR_URL=''
# shellcheck source=/dev/null
. "$DEPLOY_ENV"
[ -n "$KR_HOST" ] || { echo "KR_HOST mangler i $DEPLOY_ENV"; exit 1; }
HOST=$KR_HOST
APP=/mnt/user/appdata/kontrolrum
IMAGE=ghcr.io/mrdonnii/kontrolrum
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
if [ -z "${KEY:-}" ]; then
  KEY=$(mktemp); KEY_TMP=$KEY
  [ -n "$KR_SSH_KEY" ] || { echo "KR_SSH_KEY mangler i $DEPLOY_ENV (eller sæt KEY)"; exit 1; }
  install -m600 "$KR_SSH_KEY" "$KEY"
fi
# The Unraid template with this host's addresses in place of the example ones (unraid/my-Kontrolrum.xml).
TEMPLATE=$(mktemp); trap 'rm -f "$TEMPLATE" "${KEY_TMP:-}"' EXIT
sed -e "s|192\.168\.1\.20|${KR_LAN_IP:-192.168.1.20}|g" -e "s|192\.168\.1\.10|${KR_HOST_IP:-192.168.1.10}|g" \
    -e "s|kontrolrum\.local|${KR_WEBUI_HOST:-kontrolrum.local}|g" \
    ${KR_LAN_MAC:+-e "s|gw-priority=-1|gw-priority=-1,mac-address=$KR_LAN_MAC|"} unraid/my-Kontrolrum.xml > "$TEMPLATE"

# The container swap itself (networks, ports, health check, rollback, 3 images kept) is unraid/swap.sh – the same script the
# host helper unraid/update-runner.sh uses for "Opdatér" under Indstillinger → Om.
swap() { # $1 = image
  ssh -i "$KEY" "$HOST" bash -s -- "$1" < unraid/swap.sh
}

# Everything deployed must be on GitHub: clean tree, main pushed, tag v<version> on this commit.
git diff --quiet && git diff --cached --quiet || { echo "Commit dine ændringer først."; exit 1; }
[ "$(git rev-parse --abbrev-ref HEAD)" = main ] || { echo "Deploy kun fra main."; exit 1; }
git push -q origin main || { echo "Kunne ikke skubbe main til GitHub – deployer ikke."; exit 1; }
TAG="v$VERSION"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || git ls-remote --exit-code --tags origin "$TAG" >/dev/null 2>&1; then
  git fetch -q origin "refs/tags/$TAG:refs/tags/$TAG" 2>/dev/null || true
  [ "$(git rev-list -n1 "$TAG")" = "$(git rev-parse HEAD)" ] || echo "Bemærk: $TAG findes allerede på en anden commit – hæv versionen i package.json."
else
  git tag -a "$TAG" -m "Kontrolrum $VERSION" && git push -q origin "$TAG"
fi

if [ "$MODE" = ghcr ]; then
  SHA=$(git rev-parse HEAD)
  echo "Venter på image-build for ${SHA:0:7}…"
  for _ in $(seq 1 30); do
    RUN=$(gh run list -R MRDonnii/kontrolrum --commit "$SHA" --limit 1 --json databaseId -q '.[0].databaseId' 2>/dev/null || true)
    [ -n "$RUN" ] && break; sleep 5
  done
  [ -n "${RUN:-}" ] || { echo "Fandt ingen GitHub-build for $SHA"; exit 1; }
  gh run watch "$RUN" -R MRDonnii/kontrolrum --exit-status --interval 10 >/dev/null
  scp -q -i "$KEY" "$TEMPLATE" "$HOST:/boot/config/plugins/dockerMan/templates-user/my-Kontrolrum.xml"
  ssh -i "$KEY" "$HOST" "set -e; mkdir -p $APP/data && chown -R 99:100 $APP/data; docker pull -q $IMAGE:$VERSION >/dev/null && docker tag $IMAGE:$VERSION $IMAGE:latest"
  swap "$IMAGE:latest"
else
  tar czf - --exclude=data --exclude=.git --exclude=node_modules . | ssh -i "$KEY" "$HOST" "
    set -e
    mkdir -p $APP/src $APP/data && rm -rf $APP/src.new && mkdir $APP/src.new && tar xzf - -C $APP/src.new
    rm -rf $APP/src && mv $APP/src.new $APP/src
    chown -R 99:100 $APP/data
    docker build -q -t kontrolrum:latest -t kontrolrum:$VERSION $APP/src >/dev/null
    # The Unraid template names the LOCAL image kontrolrum:latest (since 1.56.3): GHCR's :latest is no longer built
    # (Actions in private repos are off), and an Unraid "update" from there put a five-day-old 1.45.0 back (2026-11-16).
    # A local name has no registry to check, so Unraid never offers an update; "Apply"/edit recreates it from this build.
    docker rmi $IMAGE:latest >/dev/null 2>&1 || true"
  scp -q -i "$KEY" "$TEMPLATE" "$HOST:/boot/config/plugins/dockerMan/templates-user/my-Kontrolrum.xml"
  swap kontrolrum:latest
fi
echo "Kontrolrum $VERSION deployet ($MODE)${KR_URL:+ → $KR_URL}"
