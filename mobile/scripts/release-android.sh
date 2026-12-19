#!/usr/bin/env bash
# Publishes a new Android version: bumps mobile/version.json, builds the signed release APK (build-android.sh release),
# then streams it into the crocoai container's APK_DIR (default /app/data/apk = Junioru /mnt/Data/crocoai/app/data/apk)
# as crocoai-<versionName>.apk and writes latest.json { version_code, version_name, notes } last, so the in-app
# update prompt never points to a missing file. The APK's signer certificate must match mobile/signing-fingerprint.txt,
# and version.json is restored unless the release was published.
#   mobile/scripts/release-android.sh [--dry-run] [patch|minor|major] [--notes "Ce e nou"]
#     --dry-run  bumps + builds, prints what it would publish, restores version.json; nothing reaches the server
# Needs CROCOAI_KEYSTORE_PASSWORD (or android/keystore.properties), see build-android.sh. Commit version.json after.
set -euo pipefail
DRY=0 BUMP=patch NOTES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    patch|minor|major) BUMP=$1 ;;
    --notes) NOTES=${2:?--notes needs a text}; shift ;;
    *) echo "usage: $0 [--dry-run] [patch|minor|major] [--notes text]" >&2; exit 1 ;;
  esac
  shift
done
HOST=${ANDROID_BUILD_HOST:-junioru}
MOBILE=$(cd "$(dirname "$0")/.." && pwd)
VERSION_FILE=$MOBILE/version.json
APK=$MOBILE/dist/app-release.apk

OLD=$(cat "$VERSION_FILE")
NEW=$(node -e '
const v = JSON.parse(process.argv[1]);
const p = v.versionName.split(".").map(Number);
if (!Number.isInteger(v.versionCode) || p.length !== 3 || p.some((n) => !Number.isInteger(n))) process.exit(1);
const i = { major: 0, minor: 1, patch: 2 }[process.argv[2]];
p[i]++; for (let j = i + 1; j < 3; j++) p[j] = 0;
console.log(`{ "versionCode": ${v.versionCode + 1}, "versionName": "${p.join(".")}" }`);
' "$OLD" "$BUMP") || { echo "invalid $VERSION_FILE" >&2; exit 1; }
CODE=$(node -p 'JSON.parse(process.argv[1]).versionCode' "$NEW")
NAME=$(node -p 'JSON.parse(process.argv[1]).versionName' "$NEW")
LATEST=$(node -e 'console.log(JSON.stringify({ version_code: +process.argv[1], version_name: process.argv[2], notes: process.argv[3] }))' \
  "$CODE" "$NAME" "$NOTES")
echo "==> $(node -p 'JSON.parse(process.argv[1]).versionName' "$OLD") -> $NAME (versionCode $CODE)"

# The container's APK_DIR (read-only query) and the target must not exist: a published version is never overwritten.
DIR=$(ssh "$HOST" "docker exec crocoai sh -c 'echo \"\${APK_DIR:-/app/data/apk}\"'")
TARGET=$DIR/crocoai-$NAME.apk
ssh "$HOST" "docker exec crocoai test ! -e '$TARGET'" || { echo "$TARGET already exists (or $HOST unreachable)" >&2; exit 1; }

PUBLISHED=0
BUILD_LOG=$(mktemp "${TMPDIR:-/tmp}/crocoai-release.XXXXXX")
cleanup() {
  rm -f "$BUILD_LOG"
  [ "$PUBLISHED" = 1 ] && return
  printf '%s\n' "$OLD" > "$VERSION_FILE"
  echo "==> not published: version.json restored"
}
trap cleanup EXIT
printf '%s\n' "$NEW" > "$VERSION_FILE"
rm -f "$APK"
"$MOBILE/scripts/build-android.sh" release | tee "$BUILD_LOG"
[ -f "$APK" ] || { echo "no $APK" >&2; exit 1; }
SHA=$(shasum -a 256 "$APK" | cut -d' ' -f1)

# Only the CrocoAI key: an APK signed with another one could never be installed over the members' version.
PINNED=$(grep -v '^#' "$MOBILE/signing-fingerprint.txt" | tr -d ' :\n' | tr 'A-F' 'a-f')
SIGNER=$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$BUILD_LOG" | tr -d ' :\r' | tr 'A-F' 'a-f')
[ -n "$PINNED" ] && [ "$SIGNER" = "$PINNED" ] || { echo "signer certificate '${SIGNER:-none}' != pinned '$PINNED' (mobile/signing-fingerprint.txt)" >&2; exit 1; }
echo "==> signer certificate matches the pinned fingerprint"

if [ "$DRY" = 1 ]; then
  echo "==> dry run, would publish on $HOST (container crocoai):"
  echo "    $APK ($SHA) -> $TARGET"
  echo "    $LATEST -> $DIR/latest.json"
  exit 0
fi

echo "==> publishing to $HOST:crocoai:$DIR"
ssh "$HOST" "docker exec -i crocoai sh -c 'mkdir -p \"$DIR\" && cat > \"$TARGET.tmp\"'" < "$APK"
# Checked before the rename: a truncated upload never becomes the published file.
REMOTE_SHA=$(ssh "$HOST" "docker exec crocoai sha256sum '$TARGET.tmp'" | cut -d' ' -f1)
if [ "$REMOTE_SHA" != "$SHA" ]; then
  ssh "$HOST" "docker exec crocoai rm -f '$TARGET.tmp'"
  echo "checksum mismatch on $TARGET.tmp (removed)" >&2
  exit 1
fi
ssh "$HOST" "docker exec crocoai mv '$TARGET.tmp' '$TARGET'" || {
  ssh "$HOST" "docker exec crocoai rm -f '$TARGET.tmp'"; echo "rename to $TARGET failed (.tmp removed)" >&2; exit 1; }
# latest.json is what makes the version public; without it the APK is removed again, so a re-run is not blocked by
# "already exists" (version.json is restored by the EXIT trap).
if ! printf '%s\n' "$LATEST" | ssh "$HOST" "docker exec -i crocoai sh -c 'cat > \"$DIR/latest.json.tmp\" && mv \"$DIR/latest.json.tmp\" \"$DIR/latest.json\"'"; then
  ssh "$HOST" "docker exec crocoai rm -f '$TARGET'"
  ssh "$HOST" "docker exec crocoai rm -f '$DIR/latest.json.tmp'" || true
  echo "latest.json not written: $TARGET removed, nothing published" >&2
  exit 1
fi
PUBLISHED=1
ssh "$HOST" "docker exec crocoai cat '$DIR/latest.json'"
echo "==> published $NAME ($CODE). Commit mobile/version.json."
