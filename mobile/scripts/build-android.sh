#!/usr/bin/env bash
# Builds the Android APK on Junioru (Docker, no Android SDK on the Mac) and copies it back to mobile/dist/.
#   mobile/scripts/build-android.sh [debug|release]
#     release: signed with the CrocoAI keystore (vault: "CrocoAI — Android release keystore"):
#       CROCOAI_KEYSTORE_FILE      default ~/.android-keys/crocoai-release.jks
#       CROCOAI_KEYSTORE_PASSWORD  else storePassword from mobile/android/keystore.properties (gitignored, never rsync'd)
#     The keystore + password reach Junioru only for the build: a mode-700 temp dir outside the rsync'd tree, mounted
#     read-only in the container, deleted on exit. The APK is checked with apksigner verify --print-certs.
#   mobile/scripts/build-android.sh test                 JVM unit tests only (testDebugUnitTest), no APK
#     NTFY_LIVE_TOPIC=cro_... also runs the live ntfy smoke test against crocoai-push (cached messages, read-only)
set -euo pipefail
VARIANT=${1:-debug}
case "$VARIANT" in debug|release|test) ;; *) echo "usage: $0 [debug|release|test]" >&2; exit 1 ;; esac
HOST=${ANDROID_BUILD_HOST:-junioru}
REMOTE=/mnt/Data/crocoai-mobile-build
IMAGE=crocoai-android-builder:1
MOBILE=$(cd "$(dirname "$0")/.." && pwd)
TASK=assemble$(tr '[:lower:]' '[:upper:]' <<<"${VARIANT:0:1}")${VARIANT:1}
[ "$VARIANT" = test ] && TASK=testDebugUnitTest
LIVE_TOPIC=${NTFY_LIVE_TOPIC:-}
case "$LIVE_TOPIC" in ''|cro_*) ;; *) echo "NTFY_LIVE_TOPIC must be a cro_* topic" >&2; exit 1 ;; esac

KEYS=""  # remote temp dir with the keystore (release only)
if [ "$VARIANT" = release ]; then
  KEYSTORE=${CROCOAI_KEYSTORE_FILE:-$HOME/.android-keys/crocoai-release.jks}
  PASS=${CROCOAI_KEYSTORE_PASSWORD:-}
  PROPS=$MOBILE/android/keystore.properties
  [ -n "$PASS" ] || [ ! -f "$PROPS" ] || PASS=$(sed -n 's/^storePassword=//p' "$PROPS")
  [ -f "$KEYSTORE" ] || { echo "keystore not found: $KEYSTORE" >&2; exit 1; }
  [ -n "$PASS" ] || { echo "set CROCOAI_KEYSTORE_PASSWORD (vault: CrocoAI — Android release keystore)" >&2; exit 1; }
  KEYS=$(ssh "$HOST" 'umask 077; mktemp -d /tmp/crocoai-sign.XXXXXX')
  trap 'ssh "$HOST" "rm -rf $KEYS"' EXIT
  ssh "$HOST" "cat > $KEYS/release.jks" < "$KEYSTORE"
  # Password over stdin (never on a command line); paths are the container's.
  printf 'storeFile=/keys/release.jks\nstorePassword=%s\nkeyAlias=crocoai\n' "$PASS" | ssh "$HOST" "cat > $KEYS/keystore.properties"
  unset PASS
fi

echo "==> rsync $MOBILE -> $HOST:$REMOTE"
ssh "$HOST" "mkdir -p $REMOTE/.gradle-cache"
rsync -az --delete \
  --exclude /node_modules --exclude /ios --exclude /dist --exclude /build --exclude /.gradle-cache \
  --exclude /android/.gradle --exclude /android/app/build --exclude /android/build --exclude /android/keystore.properties \
  "$MOBILE/" "$HOST:$REMOTE/"

ssh "$HOST" bash -s -- "$REMOTE" "$IMAGE" "$TASK" "$VARIANT" "${KEYS:-none}" "$LIVE_TOPIC" <<'REMOTE_SCRIPT'
set -euo pipefail
REMOTE=$1 IMAGE=$2 TASK=$3 VARIANT=$4 KEYS=$5 LIVE_TOPIC=${6:-}  # ssh drops an empty argument
SIGN=()
[ "$KEYS" = none ] || SIGN=(-v "$KEYS:/keys:ro" -e CROCOAI_KEYSTORE_PROPERTIES=/keys/keystore.properties)
docker image inspect "$IMAGE" >/dev/null 2>&1 || { echo "==> building $IMAGE"; docker build -t "$IMAGE" "$REMOTE/android-builder"; }
echo "==> npm ci + cap sync android + gradlew $TASK"
docker run --rm --user "$(id -u):$(id -g)" -v /etc/passwd:/etc/passwd:ro -v /etc/group:/etc/group:ro \
  -e HOME=/tmp -e GRADLE_USER_HOME=/gradle-cache -e npm_config_update_notifier=false -e NTFY_LIVE_TOPIC="$LIVE_TOPIC" \
  -v "$REMOTE:/build" -v "$REMOTE/.gradle-cache:/gradle-cache" "${SIGN[@]}" "$IMAGE" bash -c "
    set -e
    npm ci --no-audit --no-fund
    npx cap sync android
    cd android && ./gradlew --no-daemon -q $TASK
    if [ $VARIANT = test ]; then
      for f in app/build/test-results/$TASK/*.xml; do
        grep -o '<testsuite name=\"[^\"]*\" tests=\"[0-9]*\" skipped=\"[0-9]*\" failures=\"[0-9]*\" errors=\"[0-9]*\"' \"\$f\"
      done
      exit 0
    fi
    apk=\$(ls app/build/outputs/apk/$VARIANT/*.apk | head -1)
    echo \"==> \$apk (\$(du -h \"\$apk\" | cut -f1))\"
    aapt dump badging \"\$apk\" | grep -E '^(package|sdkVersion|targetSdkVersion|application-label):'
    if [ $VARIANT = release ]; then
      apksigner verify --print-certs \"\$apk\" | grep -E '^Signer #1 certificate (DN|SHA-256 digest):'
    fi"
REMOTE_SCRIPT

[ "$VARIANT" = test ] && exit 0
mkdir -p "$MOBILE/dist"
rsync -a "$HOST:$REMOTE/android/app/build/outputs/apk/$VARIANT/" "$MOBILE/dist/" --include '*.apk' --exclude '*'
ls -l "$MOBILE/dist"/*.apk
