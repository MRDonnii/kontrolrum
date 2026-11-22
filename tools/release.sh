#!/usr/bin/env bash
# Make a GitHub release of Kontrolrum that "Opdatér" under Indstillinger → Om can install (through the host helper
# unraid/update-runner.sh): tag v<version> from package.json, and the release's assets
#   kontrolrum-<version>-source.tar.gz          git archive of the tag (top directory kontrolrum-<version>/)
#   kontrolrum-<version>-source.tar.gz.sha256   its sha256 ("<hash>  <name>")
#
#   tools/release.sh [--stable] [--notes "text"] [--dry-run]
#
# Beta (a GitHub prerelease) unless --stable: only cut a stable release when the owner says the version is finished.
# --dry-run: builds and checks the package in a temp dir, pushes and publishes nothing.
# Needs a clean main with the version bumped in package.json, and gh logged in. Does not deploy anything.
set -euo pipefail
cd "$(dirname "$0")/.."
STABLE=0 DRY=0 NOTES=""
while (($#)); do
  case "$1" in
    --stable) STABLE=1 ;;
    --dry-run) DRY=1 ;;
    --notes) NOTES=${2:?--notes needs a text}; shift ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "ukendt argument: $1" >&2; exit 2 ;;
  esac
  shift
done
REPO=MRDonnii/kontrolrum
VERSION=$(node -p "require('./package.json').version")
[[ "$VERSION" =~ ^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$ ]] || { echo "Ugyldig version i package.json: $VERSION" >&2; exit 1; }
TAG="v$VERSION"
NAME="kontrolrum-$VERSION-source.tar.gz"

if ((!DRY)); then
  git diff --quiet && git diff --cached --quiet || { echo "Commit dine ændringer først." >&2; exit 1; }
  [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || { echo "Udgiv kun fra main." >&2; exit 1; }
fi
REF=HEAD
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  [ "$(git rev-list -n1 "$TAG")" = "$(git rev-parse HEAD)" ] || { echo "$TAG findes allerede på en anden commit – hæv versionen i package.json." >&2; exit 1; }
  REF=$TAG
fi

OUT=$(mktemp -d)
trap 'rm -rf -- "$OUT"' EXIT
git archive --format=tar --prefix="kontrolrum-$VERSION/" "$REF" | gzip -n -9 > "$OUT/$NAME"
# The host helper refuses links, other top directories and a package.json with another version: check the same here.
if tar -tvzf "$OUT/$NAME" | cut -c1 | grep -vq '[-d]'; then echo "Kildepakken indeholder links eller specielle filer." >&2; exit 1; fi
if tar -tzf "$OUT/$NAME" | grep -Evq "^kontrolrum-${VERSION//./\\.}(/|\$)"; then echo "Kildepakken har ugyldige stier." >&2; exit 1; fi
[ "$(tar -xzOf "$OUT/$NAME" "kontrolrum-$VERSION/package.json" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).version')" = "$VERSION" ] ||
  { echo "package.json i pakken er ikke $VERSION." >&2; exit 1; }
for f in Dockerfile unraid/swap.sh server/index.js; do
  tar -tzf "$OUT/$NAME" "kontrolrum-$VERSION/$f" >/dev/null 2>&1 || { echo "Kildepakken mangler $f." >&2; exit 1; }
done
(cd "$OUT" && sha256sum "$NAME" > "$NAME.sha256")
echo "Kildepakke: $NAME ($(stat -c %s "$OUT/$NAME") byte) sha256 $(cut -d' ' -f1 "$OUT/$NAME.sha256")"
if ((DRY)); then
  echo "[DRY RUN] ville skubbe main og $TAG og udgive $TAG som $([ $STABLE = 1 ] && echo stabil || echo beta) på $REPO"
  exit 0
fi

git push -q origin main
if ! git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then git tag -a "$TAG" -m "Kontrolrum $VERSION"; fi
git push -q origin "$TAG"
args=(release create "$TAG" "$OUT/$NAME" "$OUT/$NAME.sha256" -R "$REPO" --verify-tag --title "Kontrolrum $VERSION" --notes "${NOTES:-Kontrolrum $VERSION}")
((STABLE)) || args+=(--prerelease)
gh "${args[@]}"
echo "Udgivet: $TAG ($([ $STABLE = 1 ] && echo stabil || echo beta)). Installér den under Indstillinger → Om → Opdateringer."
