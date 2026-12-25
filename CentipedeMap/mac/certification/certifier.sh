#!/bin/zsh
# Signe un paquet Mac de GitHub (« Developer ID »), le fait vérifier par Apple et refait le zip et le dmg.
# Usage : certifier.sh <paquet.zip> <dossier de sortie> <identité de signature> [profil notarytool]
# Sans profil : signature seule, pour un essai local.
set -e
ZIP=${1:A}; OUT=$2; ID=$3; PROFIL=$4; ICI=${0:A:h}; N=${ZIP:t:r}
[ ! -e "$OUT" ] || { echo "$OUT existe déjà"; exit 1; }
mkdir -p "$OUT/app"; ditto -x -k "$ZIP" "$OUT/app"; A="$OUT/app/RTK Terrain.app"
[ $(ls -d "$A"/Contents/Resources/*.lproj | wc -l) -ge 50 ] || { echo "langues absentes"; exit 1; }
xattr -cr "$A"
T=--timestamp; [[ "$ID" == *"Developer ID"* ]] || T=--timestamp=none
s() { codesign -f -s "$ID" -o runtime $T "$@"; }
find "$A/Contents" -type f \( -path '*darwin*.node' -o -name '*.dylib' -o -name chrome_crashpad_handler -o -name ShipIt \) | while read f; do s "$f"; done
for f in "$A"/Contents/Frameworks/*.framework; do s "$f"; done
for h in "$A"/Contents/Frameworks/*.app; do s --entitlements "$ICI/app.entitlements" "$h"; done
s --entitlements "$ICI/app.entitlements" "$A"
codesign --verify --deep --strict "$A"; echo "signature correcte"
[ -n "$PROFIL" ] || exit 0
ditto -c -k --keepParent "$A" "$OUT/envoi.zip"
xcrun notarytool submit "$OUT/envoi.zip" --keychain-profile "$PROFIL" --wait
xcrun stapler staple "$A"; spctl -a -vv "$A"; rm "$OUT/envoi.zip"
ditto -c -k --keepParent "$A" "$OUT/$N.zip"
ln -s /Applications "$OUT/app/Applications"
hdiutil create -quiet -volname "RTK Terrain" -srcfolder "$OUT/app" -format UDZO "$OUT/$N.dmg"
codesign -s "$ID" $T "$OUT/$N.dmg"
xcrun notarytool submit "$OUT/$N.dmg" --keychain-profile "$PROFIL" --wait
xcrun stapler staple "$OUT/$N.dmg"
