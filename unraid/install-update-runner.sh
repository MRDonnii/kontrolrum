#!/bin/bash
# (Re)install the Unraid User Script that installs Kontrolrum updates asked for under Indstillinger → Opdateringer:
#   Kontrolrum-update   * * * * *   body of unraid/update-runner.sh (idle when there is no request)
#
#   install-update-runner.sh [--dry-run]
#
# Run as root on the Unraid host from a checkout or an unpacked release of Kontrolrum (e.g. /mnt/user/appdata/kontrolrum/src).
# The script body is copied INLINE into /boot/config/plugins/user.scripts (never run from appdata), so files on the appdata
# share cannot change what root runs from cron. customSchedule.cron and schedule.json are backed up to operations/ before
# they change; entries use the plugin's own format. Also makes operations/ (root only, 0700). Re-run after changing
# update-runner.sh. --dry-run shows what would change and writes nothing.
# Optional, only for a private repo: a GitHub token that can read it (fine-grained, Contents: Read) in
# operations/github-token (root:root, 0600), else the token saved under Indstillinger → Opdateringer. A public repo needs none.
# Env: KR_APP (/mnt/user/appdata/kontrolrum), USER_SCRIPTS_DIR (/boot/config/plugins/user.scripts),
#      UPDATE_CRON_BIN (/usr/local/sbin/update_cron).
set -euo pipefail
DRY_RUN=0
while (($#)); do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/update-runner.sh"
APP="${KR_APP:-/mnt/user/appdata/kontrolrum}"
OPS="$APP/operations"
US="${USER_SCRIPTS_DIR:-/boot/config/plugins/user.scripts}"
UPDATE_CRON_BIN="${UPDATE_CRON_BIN:-/usr/local/sbin/update_cron}"
NAME=Kontrolrum-update
CRON='* * * * *'
DIR="$US/scripts/$NAME"
SCRIPT="$DIR/script"
CRONF="$US/customSchedule.cron"
JSONF="$US/schedule.json"
LINE="$CRON /usr/local/emhttp/plugins/user.scripts/startCustom.php $SCRIPT > /dev/null 2>&1"
VERSION="$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' "$HERE/../package.json" 2>/dev/null | head -n 1)"
CHANGED=0

log() { printf '%s\n' "$*"; }
die() { printf 'FEJL: %s\n' "$*" >&2; exit 1; }
run() { if ((DRY_RUN)); then log "[dry-run] $*"; else "$@"; fi; }
# write_if_changed FILE (stdin): 0 when FILE was (or would be) changed
write_if_changed() {
  local f=$1 tmp
  tmp="$(mktemp)"; cat >"$tmp"
  if [[ -f "$f" ]] && cmp -s "$tmp" "$f"; then rm -f "$tmp"; return 1; fi
  if ((DRY_RUN)); then log "[dry-run] ville skrive $f"; if [[ -f "$f" ]]; then diff -u "$f" "$tmp" | sed -n '1,40p' || true; fi; rm -f "$tmp"; return 0; fi
  cat "$tmp" >"$f"; rm -f "$tmp"; return 0
}

((DRY_RUN)) || [[ "$(id -u)" == 0 ]] || die "kør som root på Unraid-værten (eller med --dry-run)"
for c in jq awk cmp curl openssl flock sha256sum tar docker; do command -v "$c" >/dev/null || die "mangler $c"; done
[[ -f "$SRC" ]] || die "mangler $SRC"
[[ "$(head -n 1 "$SRC")" == '#!/bin/bash' ]] || die "$SRC skal starte med #!/bin/bash"
bash -n "$SRC" || die "$SRC har syntaksfejl"
[[ -d "$US" ]] || die "User Scripts-pluginnets mappe $US findes ikke (installér User Scripts fra Community Apps)"
[[ -d "$APP/data" ]] || die "$APP/data findes ikke – kører Kontrolrum på denne vært?"

log "operations/ ($OPS, kun root)"
if [[ ! -d "$OPS" ]]; then run mkdir -m 0700 "$OPS"; fi
run chmod 0700 "$OPS" 2>/dev/null || true
if [[ ! -f "$OPS/github-token" ]]; then
  log "BEMÆRK: $OPS/github-token findes ikke – så bruges tokenen fra Indstillinger → Opdateringer, eller ingen (offentligt repo)."
fi

log "User Script $NAME ($CRON)"
run mkdir -p "$DIR"
if printf '%s\n' 'Kontrolrum update runner' | write_if_changed "$DIR/name"; then CHANGED=1; fi
if printf '%s\n' "Installerer en ny version af Kontrolrum, når en administrator har trykket Opdatér under Indstillinger → Opdateringer: tjekker den signerede anmodning, henter kildepakken for netop den version fra GitHub, tjekker kontrolsummen, bygger imaget og skifter containeren (sundhedstjek og automatisk tilbagerulning, de 3 nyeste images gemmes). Gør intet, når der ikke er en anmodning." | write_if_changed "$DIR/description"; then CHANGED=1; fi
if {
  printf '#!/bin/bash\n'
  printf '# Installed by Kontrolrum %s from unraid/update-runner.sh.\n' "${VERSION:-?}"
  printf '# Do not edit here: change the source and run unraid/install-update-runner.sh.\n'
  # shellcheck disable=SC2016 # literal ${...} belongs in the generated script
  printf 'export KR_APP="${KR_APP:-%s}"\n' "$APP"
  tail -n +2 "$SRC"
} | write_if_changed "$SCRIPT"; then CHANGED=1; fi
run chmod 0700 "$SCRIPT" 2>/dev/null || true   # /boot is FAT: modes may not stick, which is fine

backup_schedules() {
  local f
  for f in "$CRONF" "$JSONF"; do
    [[ -f "$f" ]] && run cp -p "$f" "$OPS/$(basename "$f").bak-$(date +%Y%m%d%H%M%S)"
  done
  return 0
}
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
if [[ -f "$CRONF" ]]; then
  awk -v p="startCustom.php $SCRIPT " -v l="$LINE" '
    index($0, p) { if (!done) print l; done = 1; next }
    { print }
    END { if (!done) print l }' "$CRONF" >"$TMP"
else
  printf '# Generated cron schedule for user.scripts\n%s\n' "$LINE" >"$TMP"
fi
if ! cmp -s "$TMP" "$CRONF" 2>/dev/null; then
  backup_schedules
  write_if_changed "$CRONF" <"$TMP" || true
  CHANGED=1
fi
if [[ -f "$JSONF" ]]; then
  jq --indent 2 --arg k "$SCRIPT" --arg c "$CRON" \
    '.[$k] = {script: $k, frequency: "custom", id: (.[$k].id // "schedule\(now | floor)"), custom: $c}' "$JSONF" >"$TMP"
else
  jq -n --indent 2 --arg k "$SCRIPT" --arg c "$CRON" '{($k): {script: $k, frequency: "custom", id: "schedule\(now | floor)", custom: $c}}' >"$TMP"
fi
if ! jq -e --arg k "$SCRIPT" --arg c "$CRON" '.[$k].custom == $c and .[$k].frequency == "custom"' "$JSONF" >/dev/null 2>&1; then
  write_if_changed "$JSONF" <"$TMP" || true
  CHANGED=1
fi

if ((CHANGED)); then
  if [[ -x "$UPDATE_CRON_BIN" ]]; then log "Aktiverer tidsplanen ($UPDATE_CRON_BIN)"; run "$UPDATE_CRON_BIN"
  else log "ADVARSEL: $UPDATE_CRON_BIN findes ikke – tidsplanen virker efter næste gem i User Scripts eller genstart"; fi
else
  log "Intet ændret."
fi
log "Færdig.$( ((DRY_RUN)) && echo ' (dry-run: intet er skrevet)')"
