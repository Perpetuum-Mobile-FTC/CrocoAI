#!/usr/bin/env bash
# Builds the App Store / TestFlight .ipa locally (Xcode): archive + export (ios/exportOptions.plist, app-store-connect).
#   ASC_ISSUER_ID=... mobile/scripts/build-ios.sh        -> mobile/dist/crocoai-<versionName>-<build>.ipa (gitignored)
# Version = versionName from mobile/version.json; build number = UTC yyyymmddHHMM (always increasing for TestFlight).
# Signing is automatic (team RK92XXY52G) with the App Store Connect API key (ASC_KEY_ID, default 77L7Q6F29Z, file
# ~/.appstoreconnect/private_keys/AuthKey_<id>.p8; issuer id in the vault "App Store Connect API"), so Xcode can create
# the distribution certificate / profiles itself. The archive and DerivedData live in a temp dir deleted at exit.
set -euo pipefail
MOBILE=$(cd "$(dirname "$0")/.." && pwd)
KEY_ID=${ASC_KEY_ID:-77L7Q6F29Z}
ISSUER=${ASC_ISSUER_ID:?set ASC_ISSUER_ID (vault: App Store Connect API)}
KEY=$HOME/.appstoreconnect/private_keys/AuthKey_$KEY_ID.p8
[ -f "$KEY" ] || { echo "missing $KEY" >&2; exit 1; }
NAME=$(node -p 'require(process.argv[1]).versionName' "$MOBILE/version.json")
BUILD=$(date -u +%Y%m%d%H%M)
AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$KEY" -authenticationKeyID "$KEY_ID" -authenticationKeyIssuerID "$ISSUER")
WORK=$(mktemp -d "${TMPDIR:-/tmp}/crocoai-ios.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

cd "$MOBILE"
[ -d node_modules ] || npm ci --no-audit --no-fund
npx cap sync ios
echo "==> archive $NAME ($BUILD)"
xcodebuild -quiet -workspace ios/App/App.xcworkspace -scheme App -configuration Release -destination generic/platform=iOS \
  -derivedDataPath "$WORK/DerivedData" -archivePath "$WORK/App.xcarchive" "${AUTH[@]}" \
  MARKETING_VERSION="$NAME" CURRENT_PROJECT_VERSION="$BUILD" archive
echo "==> export"
xcodebuild -quiet -exportArchive -archivePath "$WORK/App.xcarchive" -exportOptionsPlist ios/exportOptions.plist \
  -exportPath "$WORK/export" "${AUTH[@]}"
mkdir -p dist
IPA=dist/crocoai-$NAME-$BUILD.ipa
mv "$WORK/export/App.ipa" "$IPA"
ls -l "$IPA"
