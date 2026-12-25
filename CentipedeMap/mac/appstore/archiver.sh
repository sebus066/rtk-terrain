#!/bin/zsh
# Signe l'application Mac pour l'App Store et prépare une archive Xcode.
# Usage : archiver.sh <RTK Terrain.app universelle> <profil.provisionprofile> <dossier de sortie> <équipe>
set -e
SRC=$1; PROFIL=$2; OUT=$3; EQUIPE=$4; ICI=${0:A:h}
[ ! -e "$OUT" ] || { echo "$OUT existe déjà"; exit 1; }
X="$OUT/RTKTerrain.xcarchive"; A="$X/Products/Applications/${SRC:t}"; mkdir -p "${A:h}"; ditto "$SRC" "$A"
ID=$(plutil -extract CFBundleIdentifier raw "$A/Contents/Info.plist")
V=$(plutil -extract CFBundleShortVersionString raw "$A/Contents/Info.plist"); B=$(plutil -extract CFBundleVersion raw "$A/Contents/Info.plist")
cp "$PROFIL" "$A/Contents/embedded.provisionprofile"; xattr -cr "$A"; chmod -R u+rw,go+rX "$A"
sed "s/@GROUPE@/$EQUIPE.$ID/" "$ICI/app.entitlements" > "$OUT/app.entitlements"
P=/usr/libexec/PlistBuddy
$P -c "Add :com.apple.application-identifier string $EQUIPE.$ID" -c "Add :com.apple.developer.team-identifier string $EQUIPE" "$OUT/app.entitlements"
s() { codesign -f -s "Apple Distribution" --timestamp=none "$@"; }
find "$A/Contents" -type f \( -name '*.node' -o -name '*.dylib' \) | while read f; do s "$f"; done
for h in "$A"/Contents/Frameworks/*.app; do s --entitlements "$ICI/enfant.entitlements" "$h"; done
for f in "$A"/Contents/Frameworks/*.framework; do s "$f"; done
s --entitlements "$OUT/app.entitlements" "$A"
codesign --verify --deep --strict "$A"
plutil -create xml1 "$X/Info.plist"
$P -c "Add :ArchiveVersion integer 2" -c "Add :CreationDate date $(LC_ALL=C date)" -c "Add :Name string RTK Terrain" -c "Add :SchemeName string RTK Terrain" \
  -c "Add :ApplicationProperties dict" -c "Add :ApplicationProperties:ApplicationPath string Applications/${SRC:t}" -c "Add :ApplicationProperties:CFBundleIdentifier string $ID" \
  -c "Add :ApplicationProperties:CFBundleShortVersionString string $V" -c "Add :ApplicationProperties:CFBundleVersion string $B" -c "Add :ApplicationProperties:SigningIdentity string Apple Distribution" \
  -c "Add :ApplicationProperties:Team string $EQUIPE" -c "Add :ApplicationProperties:Architectures array" -c "Add :ApplicationProperties:Architectures:0 string x86_64" -c "Add :ApplicationProperties:Architectures:1 string arm64" "$X/Info.plist"
echo "archive prête : $X"
