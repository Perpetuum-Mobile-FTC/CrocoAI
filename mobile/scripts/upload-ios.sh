#!/usr/bin/env bash
# Uploads an .ipa to App Store Connect / TestFlight with the API key (altool finds AuthKey_<id>.p8 in
# ~/.appstoreconnect/private_keys). Default: the newest mobile/dist/crocoai-*.ipa (from build-ios.sh).
#   ASC_ISSUER_ID=... mobile/scripts/upload-ios.sh [file.ipa]
set -euo pipefail
MOBILE=$(cd "$(dirname "$0")/.." && pwd)
KEY_ID=${ASC_KEY_ID:-77L7Q6F29Z}
ISSUER=${ASC_ISSUER_ID:?set ASC_ISSUER_ID (vault: App Store Connect API)}
IPA=${1:-$(ls -t "$MOBILE"/dist/crocoai-*.ipa 2>/dev/null | head -1)}
[ -f "$IPA" ] || { echo "no .ipa (run scripts/build-ios.sh)" >&2; exit 1; }
echo "==> uploading $IPA"
xcrun altool --upload-app -f "$IPA" -t ios --apiKey "$KEY_ID" --apiIssuer "$ISSUER"
