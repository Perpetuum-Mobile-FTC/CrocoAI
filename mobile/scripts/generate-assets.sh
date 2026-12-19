#!/usr/bin/env bash
# Regenerates the app icons and splash screens from mobile/resources/*.svg (drawn from app/public/icons/favicon.svg).
# Needs rsvg-convert and ImageMagick (brew install librsvg imagemagick). Run from anywhere; output is committed.
set -euo pipefail
cd "$(dirname "$0")/.."
BG="#000200"
RES=android/app/src/main/res
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

# iOS: one 1024 px icon (no alpha), 2732 px splash
rsvg-convert -w 1024 -h 1024 resources/icon.svg | magick - -background "$BG" -alpha remove -alpha off \
  ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
rsvg-convert -w 820 -h 820 resources/splash.svg > "$tmp/splash.png"
for f in splash-2732x2732.png splash-2732x2732-1.png splash-2732x2732-2.png; do
  magick -size 2732x2732 "xc:$BG" "$tmp/splash.png" -gravity center -composite \
    "ios/App/App/Assets.xcassets/Splash.imageset/$f"
done

# Android: legacy + round launcher icons, adaptive foreground (108 dp), splash per density/orientation
for d in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  n=${d%%:*}; s=${d##*:}; fg=$((s * 9 / 4))
  rsvg-convert -w "$s" -h "$s" resources/icon.svg > "$RES/mipmap-$n/ic_launcher.png"
  rsvg-convert -w "$s" -h "$s" resources/icon.svg | magick - \( +clone -alpha extract -fill black -colorize 100 \
    -fill white -draw "circle $((s / 2)),$((s / 2)) $((s / 2)),0" \) -alpha off -compose copy-opacity -composite \
    "$RES/mipmap-$n/ic_launcher_round.png"
  rsvg-convert -w "$fg" -h "$fg" resources/icon-foreground.svg > "$RES/mipmap-$n/ic_launcher_foreground.png"
done
splash() { # file width height
  local m=$(( ($2 < $3 ? $2 : $3) * 3 / 10 ))
  rsvg-convert -w "$m" -h "$m" resources/splash.svg > "$tmp/s.png"
  magick -size "$2x$3" "xc:$BG" "$tmp/s.png" -gravity center -composite "$1"
}
splash "$RES/drawable/splash.png" 480 320
for d in mdpi:320:480 hdpi:480:800 xhdpi:720:1280 xxhdpi:960:1600 xxxhdpi:1280:1920; do
  IFS=: read -r n w h <<<"$d"
  splash "$RES/drawable-port-$n/splash.png" "$w" "$h"
  splash "$RES/drawable-land-$n/splash.png" "$h" "$w"
done
echo "Icons and splash screens regenerated."
