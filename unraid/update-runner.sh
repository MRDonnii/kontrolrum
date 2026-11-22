#!/bin/bash
# Install a Kontrolrum update that Indstillinger → Opdateringer asked for – host side (as Spamfilter's
# deploy/update-runner.sh in MRDonnii/imap-spamfilter-unraid).
#
#   update-runner.sh [--dry-run]
#
# Runs on the Unraid host as the User Script "Kontrolrum-update" (every minute, copied inline by
# unraid/install-update-runner.sh). The container cannot build or replace itself and never gets the Docker socket; its
# page only writes the request data/update/request.json = {v, tag, requested_by, ts, nonce, sig}: a version tag and an
# HMAC-SHA256 (key data/update/request.key) – no free text. Each run:
#   1. writes data/update/runner.json (the page shows the helper is alive)
#   2. no request, or a deploy holds the deploy lock -> done (a waiting request is picked up next minute)
#   3. moves the request into a root-only work dir and checks every field (exact keys, vX.Y.Z tag, name, age <= 1 h,
#      nonce not used before, signature); anything else is refused, never interpreted
#   4. asks GitHub for that release of KR_UPDATE_REPO (set on the HOST: env or operations/site.env, default
#      MRDonnii/kontrolrum – never taken from the container), downloads kontrolrum-X.Y.Z-source.tar.gz by asset id and
#      checks its sha256 against BOTH the release's .sha256 file and GitHub's own asset digest
#   5. refuses a package with absolute or .. paths, links, another top directory, a package.json version other than the
#      tag, or a version that is not newer than the one running (never goes back)
#   6. backs up src/ (operations/source-backups, newest 3 kept), puts the new tree in src/, builds kontrolrum:X.Y.Z and
#      kontrolrum:latest, and runs ITS unraid/swap.sh from the root-only copy (health check, automatic rollback, 3 images
#      kept). A failure puts the previous src/ and image back; the old container keeps running.
#   7. data/update/status.json {state: koerer|faerdig|fejlet, tag, message, log, started_at, finished_at} – 0644, atomic;
#      refused requests and failures also raise an Unraid notification (never a phone push).
# --dry-run: steps 1-5 without consuming the request or installing.
#
# Env: KR_APP (/mnt/user/appdata/kontrolrum), KR_UPDATE_REPO, KR_UPDATE_TOKEN_FILE (operations/github-token, root-owned:
#      the repo is private), KR_UPDATE_API (https://api.github.com), KR_UPDATE_LOCK, KR_DEPLOY_LOCK, KR_UPDATE_TIMEOUT
#      (1800 s), KR_NOTIFY_BIN, KR_HEALTH_URL (http://127.0.0.1:8470/healthz).
set -Eeuo pipefail
umask 077

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help) sed -n '2,31p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

APP="${KR_APP:-/mnt/user/appdata/kontrolrum}"
DATA="$APP/data"
UPD="$DATA/update"
OPS="$APP/operations"
API="${KR_UPDATE_API:-https://api.github.com}"
TOKEN_FILE="${KR_UPDATE_TOKEN_FILE:-$OPS/github-token}"
LOCK="${KR_UPDATE_LOCK:-/tmp/kontrolrum-update-runner.lock}"
DEPLOY_LOCK="${KR_DEPLOY_LOCK:-/tmp/kontrolrum-deploy.lock}"
TIMEOUT="${KR_UPDATE_TIMEOUT:-1800}"
NOTIFY="${KR_NOTIFY_BIN:-/usr/local/emhttp/webGui/scripts/notify}"
HEALTH="${KR_HEALTH_URL:-http://127.0.0.1:8470/healthz}"
MAX_AGE=3600
TAG_RE='^v(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$'
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK="" TAG="" ACTOR="" STARTED=0 STEP="start" INSTALLING=0 LOGF=""
# https only; plain http only to this machine (the tests' fake GitHub)
PROTO='=https'
[[ "$API" == http://127.0.0.1:* ]] && PROTO='=http'

log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }

# write_json NAME (stdin) – atomic, 0644, into data/update/. data/ is writable by the container's uid, so root never
# writes through a predictable name there: mktemp (O_EXCL) in the root-only operations/ dir, then mv -T renames it over
# the target (replaces a planted link, never follows it).
write_json() {
  local name=$1 tmp
  [[ "$DRY_RUN" == 1 ]] && { cat >/dev/null; return 0; }
  [[ -d "$UPD" && ! -L "$UPD" && -d "$OPS" && ! -L "$OPS" ]] || { cat >/dev/null; return 1; }
  tmp="$(mktemp "$OPS/.update-$name.XXXXXX")" || { cat >/dev/null; return 1; }
  if ! { cat >"$tmp" && chmod 0644 "$tmp" && mv -fT "$tmp" "$UPD/$name"; }; then
    rm -f "$tmp"
    return 1
  fi
}

# status STATE MESSAGE [LOGFILE] – the message is always our own fixed text.
status() {
  local st=$1 msg=$2 logf=${3:-} fin=0
  [[ "$st" == koerer ]] || fin="$(date +%s)"
  {
    if [[ -n "$logf" && -f "$logf" ]]; then
      tail -n 60 "$logf" | tr -d '\000-\010\013-\037\177' | cut -c1-300
    fi
  } | jq -Rn --arg s "$st" --arg t "$TAG" --arg m "$msg" --arg a "$ACTOR" \
        --argjson st0 "${STARTED:-0}" --argjson fin "$fin" \
        '{state: $s, tag: $t, message: $m, requested_by: $a, started_at: $st0, finished_at: $fin, log: [inputs]}' |
    write_json status.json || log "WARNING: status not written"
}

notify() {
  if [[ "$DRY_RUN" != 1 && -x "$NOTIFY" ]]; then
    "$NOTIFY" -e Kontrolrum -s "$1" -d "$2" -i "${3:-alert}" >/dev/null 2>&1 || true
  fi
}

# refuse MESSAGE – a request that is not installed (never echoes its content).
refuse() {
  log "refused: $1"
  status fejlet "Afvist: $1"
  notify "Kontrolrum: opdatering afvist" "$1"
  exit 1
}

restore_source() {
  if [[ -d "$APP/src.prev-$STAMP" ]]; then
    rm -rf "$APP/src"
    mv -T "$APP/src.prev-$STAMP" "$APP/src"
    log "previous src/ restored"
  fi
  if [[ -n "${OLD_LATEST:-}" ]]; then docker tag "$OLD_LATEST" kontrolrum:latest >/dev/null 2>&1 || true; fi
  INSTALLING=0
}

on_error() {
  local rc=$?
  trap - ERR
  log "FAILED during: $STEP (exit $rc)"
  if (( INSTALLING )); then
    restore_source
  fi
  status fejlet "Opdateringen fejlede under: $STEP (exit $rc). Den hidtidige version kører videre." "${LOGF:-}"
  notify "Kontrolrum: opdatering fejlede" "Fejl under: $STEP (exit $rc). Se operations/ på værten."
  exit 1
}
trap on_error ERR
trap '[[ -n "$WORK" ]] && rm -rf "$WORK"; true' EXIT

# GitHub API GET (token through a header file, never on the command line).
gh_get() { # URL OUT [ACCEPT]
  local args=(-fsS --proto "$PROTO" --proto-redir '=https' --max-time 300 --retry 2
              -H "Accept: ${3:-application/vnd.github+json}" -H "X-GitHub-Api-Version: 2022-11-28"
              -H "User-Agent: kontrolrum-update-runner" --max-filesize 67108864 -o "$2")
  [[ -s "$WORK/auth.hdr" ]] && args+=(-H "@$WORK/auth.hdr")
  [[ "${3:-}" == application/octet-stream ]] && args+=(-L)
  curl "${args[@]}" "$1"
}

newer_than() { # A B -> true when version A > B
  [[ "$1" != "$2" && "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" == "$1" ]]
}

STEP="preflight"
for c in jq curl openssl sha256sum tar flock timeout sort docker; do
  command -v "$c" >/dev/null || { log "missing command $c"; exit 1; }
done
[[ -d "$DATA" && ! -L "$DATA" ]] || exit 0
if [[ ! -d "$OPS" ]]; then
  [[ "$DRY_RUN" == 1 ]] && { log "operations/ is missing – install-update-runner.sh makes it"; exit 0; }
  mkdir -m 0700 "$OPS"
fi
[[ ! -L "$OPS" ]] || exit 1
exec 8>"$LOCK"
flock -n 8 || exit 0   # the previous run is still installing
if [[ ! -d "$UPD" ]]; then
  [[ "$DRY_RUN" == 1 ]] && exit 0
  mkdir -m 0755 "$UPD" && { chown 99:100 "$UPD" 2>/dev/null || true; }
fi
[[ ! -L "$UPD" ]] || exit 1
printf '{"seen_at": %s, "v": 1}\n' "$(date +%s)" | write_json runner.json || true
[[ -e "$UPD/request.json" || -L "$UPD/request.json" ]] || { log "no request"; exit 0; }
if ! flock -n "$DEPLOY_LOCK" true; then
  log "a deploy is running – the request waits"
  exit 0
fi

STEP="request"
WORK="$(mktemp -d "$OPS/.update-work.XXXXXX")"
if [[ "$DRY_RUN" == 1 ]]; then
  cp -P "$UPD/request.json" "$WORK/request.json"
else
  mv -fT "$UPD/request.json" "$WORK/request.json"
fi
REQ="$WORK/request.json"
[[ -f "$REQ" && ! -L "$REQ" ]] || refuse "anmodningen er ikke en almindelig fil"
(( $(stat -c %s "$REQ") <= 2048 )) || refuse "anmodningen er for stor"
jq -e 'type == "object" and (keys == ["nonce", "requested_by", "sig", "tag", "ts", "v"]) and .v == 1
       and (.tag | type) == "string" and (.requested_by | type) == "string" and (.ts | type) == "number"
       and (.nonce | type) == "string" and (.sig | type) == "string"' "$REQ" >/dev/null 2>&1 ||
  refuse "anmodningen har ikke det rigtige format"
tag="$(jq -r .tag "$REQ")" actor="$(jq -r .requested_by "$REQ")" ts="$(jq -r .ts "$REQ")"
nonce="$(jq -r .nonce "$REQ")" sig="$(jq -r .sig "$REQ")"
[[ "$tag" =~ $TAG_RE ]] || refuse "ugyldig version"
[[ "$actor" =~ ^[A-Za-z0-9._@-]{1,64}$ ]] || refuse "ugyldigt brugernavn"
[[ "$ts" =~ ^[0-9]{1,12}$ && "$nonce" =~ ^[0-9a-f]{32}$ && "$sig" =~ ^[0-9a-f]{64}$ ]] || refuse "ugyldig signatur"
TAG="$tag" ACTOR="$actor" STARTED="$(date +%s)"
now="$(date +%s)"
(( ts <= now + 300 && now - ts <= MAX_AGE )) || refuse "anmodningen er for gammel"
KEYF="$UPD/request.key"
[[ -f "$KEYF" && ! -L "$KEYF" ]] || refuse "nøglen mangler"
key="$(head -c 200 "$KEYF" | tr -d '\n')"
[[ "$key" =~ ^[0-9a-f]{64}$ ]] || refuse "nøglen er ugyldig"
want="$(printf 'v1|%s|%s|%s|%s' "$tag" "$actor" "$ts" "$nonce" |
        openssl dgst -sha256 -mac HMAC -macopt "key:$key" | awk '{print $NF}')"
[[ "$want" == "$sig" ]] || refuse "signaturen passer ikke"
NONCES="$OPS/update-nonces"
if [[ -f "$NONCES" ]] && grep -qx "$nonce" "$NONCES"; then
  refuse "anmodningen er brugt før"
fi
if [[ "$DRY_RUN" != 1 ]]; then
  { tail -n 99 "$NONCES" 2>/dev/null || true; echo "$nonce"; } >"$WORK/nonces" && mv -f "$WORK/nonces" "$NONCES"
fi
version="${tag#v}"
log "request: $tag from $actor"
status koerer "Henter $tag fra GitHub …"

STEP="configuration"
repo="${KR_UPDATE_REPO:-}"
if [[ -z "$repo" && -f "$OPS/site.env" ]]; then
  repo="$(sed -n 's/^KR_UPDATE_REPO=//p' "$OPS/site.env" | tail -n 1 | tr -d "\"' ")"
fi
repo="${repo:-MRDonnii/kontrolrum}"
[[ "$repo" =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$ && "$repo" != *..* ]] || refuse "KR_UPDATE_REPO er ugyldig"
if [[ -f "$TOKEN_FILE" && ! -L "$TOKEN_FILE" && "$(stat -c %u "$TOKEN_FILE")" == "$(id -u)" ]]; then
  tok="$(head -c 300 "$TOKEN_FILE" | tr -d '\n\r ')"
  [[ "$tok" =~ ^[A-Za-z0-9_]{20,255}$ ]] && printf 'Authorization: Bearer %s\n' "$tok" >"$WORK/auth.hdr"
  unset tok
fi
# Else the token saved under Indstillinger → Opdateringer (data/secrets.json, _github.token). The container can write
# that file, so: a plain file (no link), small, parsed as JSON by jq, and the value must look like a GitHub token. It is
# only ever sent to $API, like the token file.
SECRETS="$DATA/secrets.json"
if [[ ! -s "$WORK/auth.hdr" && -f "$SECRETS" && ! -L "$SECRETS" && ! -L "$DATA" && "$(stat -c %s "$SECRETS")" -lt 1048576 ]]; then
  tok="$(jq -r '._github.token // empty | strings' "$SECRETS" 2>/dev/null | head -n 1 | tr -d '\n\r ')"
  [[ "$tok" =~ ^[A-Za-z0-9_]{20,255}$ ]] && printf 'Authorization: Bearer %s\n' "$tok" >"$WORK/auth.hdr"
  unset tok
fi
# The version running: the container's /healthz, else src/package.json from the last deploy.
current="$(curl -fsS --max-time 10 "$HEALTH" 2>/dev/null | jq -r '.version // empty' 2>/dev/null || true)"
[[ -n "$current" ]] || current="$(jq -r '.version // empty' "$APP/src/package.json" 2>/dev/null || true)"
[[ "$current" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || refuse "den kørende version kan ikke læses"
newer_than "$version" "$current" || refuse "$tag er ikke nyere end den kørende $current"

STEP="release"
gh_get "$API/repos/$repo/releases/tags/$tag" "$WORK/release.json"
asset="kontrolrum-$version-source.tar.gz"
jq -e --arg t "$tag" '.tag_name == $t and (.draft | not)' "$WORK/release.json" >/dev/null ||
  refuse "udgivelsen $tag findes ikke"
pkg_id="$(jq -r --arg n "$asset" '[.assets[] | select(.name == $n)][0].id // ""' "$WORK/release.json")"
sum_id="$(jq -r --arg n "$asset.sha256" '[.assets[] | select(.name == $n)][0].id // ""' "$WORK/release.json")"
digest="$(jq -r --arg n "$asset" '[.assets[] | select(.name == $n)][0].digest // ""' "$WORK/release.json")"
[[ "$pkg_id" =~ ^[0-9]{1,15}$ && "$sum_id" =~ ^[0-9]{1,15}$ ]] || refuse "udgivelsen har ingen kildepakke med kontrolsum"

STEP="download"
gh_get "$API/repos/$repo/releases/assets/$pkg_id" "$WORK/src.tar.gz" application/octet-stream
gh_get "$API/repos/$repo/releases/assets/$sum_id" "$WORK/src.sha256" application/octet-stream
got="$(sha256sum "$WORK/src.tar.gz" | awk '{print $1}')"
listed="$(awk 'NR == 1 {print $1}' "$WORK/src.sha256")"
[[ "$listed" =~ ^[0-9a-f]{64}$ && "$got" == "$listed" ]] || refuse "kontrolsummen passer ikke med .sha256-filen"
if [[ -n "$digest" ]]; then
  [[ "$digest" == "sha256:$got" ]] || refuse "kontrolsummen passer ikke med GitHubs"
fi
log "sha256 ok: $got"

STEP="unpack"
top_re="^kontrolrum-${version//./\\.}(/|\$)"
tar -tzf "$WORK/src.tar.gz" >"$WORK/list"
if grep -Eq '(^/|(^|/)\.\.(/|$))' "$WORK/list" || grep -Evq "$top_re" "$WORK/list"; then
  refuse "kildepakken indeholder ugyldige stier"
fi
tar -tvzf "$WORK/src.tar.gz" | cut -c1 >"$WORK/types"   # to a file: grep -q must not cut the pipe short
if grep -vq '[-d]' "$WORK/types"; then
  refuse "kildepakken indeholder links eller specielle filer"
fi
mkdir "$WORK/src"
tar -xzf "$WORK/src.tar.gz" -C "$WORK/src" --strip-components=1 --no-same-owner
[[ "$(jq -r .version "$WORK/src/package.json" 2>/dev/null)" == "$version" ]] || refuse "kildepakken er ikke version $version"
[[ -f "$WORK/src/Dockerfile" && -f "$WORK/src/unraid/swap.sh" ]] || refuse "kildepakken mangler Dockerfile eller unraid/swap.sh"
if [[ "$DRY_RUN" == 1 ]]; then
  log "[DRY RUN] $tag verified – would back up src/, build kontrolrum:$version and run unraid/swap.sh"
  exit 0
fi

STEP="src backup"
mkdir -p "$OPS/source-backups"
if [[ -d "$APP/src" ]]; then
  tar -czf "$OPS/source-backups/src-$STAMP.tar.gz" -C "$APP" src
  find "$OPS/source-backups" -maxdepth 1 -name 'src-*.tar.gz' -printf '%T@ %p\n' | sort -rn | tail -n +4 |
    cut -d' ' -f2- | while read -r old; do rm -f -- "$old"; done
fi
OLD_LATEST="$(docker image inspect -f '{{.Id}}' kontrolrum:latest 2>/dev/null || true)"
rm -rf "$APP/src.new"
cp -a "$WORK/src" "$APP/src.new"
chmod 0755 "$APP/src.new"
chmod -R go-w "$APP/src.new"
INSTALLING=1
if [[ -d "$APP/src" ]]; then mv -T "$APP/src" "$APP/src.prev-$STAMP"; fi
mv -T "$APP/src.new" "$APP/src"

STEP="docker build"
LOGF="$WORK/update.log"
status koerer "Bygger kontrolrum:$version …"
timeout "$TIMEOUT" docker build -q -t "kontrolrum:$version" -t kontrolrum:latest "$WORK/src" >"$LOGF" 2>&1

STEP="swap"
status koerer "Skifter containeren til $tag (sundhedstjek og automatisk tilbagerulning) …" "$LOGF"
if KR_APP="$APP" KR_DEPLOY_LOCK="$DEPLOY_LOCK" timeout "$TIMEOUT" bash "$WORK/src/unraid/swap.sh" kontrolrum:latest >>"$LOGF" 2>&1; then rc=0; else rc=$?; fi
cp "$LOGF" "$OPS/update-runner-$STAMP.log" 2>/dev/null || true
if (( rc != 0 )); then
  restore_source
  status fejlet "Den nye container startede ikke (exit $rc). Den hidtidige version kører videre." "$LOGF"
  notify "Kontrolrum: opdatering til $tag fejlede" "swap.sh exit $rc – den hidtidige version kører. Log: operations/update-runner-$STAMP.log"
  exit 1
fi
INSTALLING=0
rm -rf "$APP/src.prev-$STAMP"
status faerdig "Opdateret til $tag." "$LOGF"
notify "Kontrolrum opdateret" "Version $version kører nu." normal
log "Done: $tag installed."
