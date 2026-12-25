#!/bin/zsh
# Fabrique RTK Terrain pour le Mac App Store (Electron « mas », bac à sable).
# Usage : fabriquer.sh <electron-mas.zip> <dossier de sortie> <identifiant> <nom> <identité de signature> <équipe>
set -e
ZIP=$1; OUT=$2; ID=$3; NOM=$4; SIGNATURE=$5; EQUIPE=$6
ICI=${0:A:h}; MAC=$ICI:h; MAP=$MAC:h; REPO=$MAP:h
V=$(node -p "require('$MAC/package.json').version")
[ ! -e "$OUT" ] || { echo "$OUT existe déjà"; exit 1; }
mkdir -p "$OUT/app/node_modules/@serialport" "$OUT/www"
# Interface : dernière version commitée, sans les travaux en cours
git -C "$REPO" archive HEAD CentipedeMap/shared/www | tar -x -C "$OUT/www" --strip-components 2
mv "$OUT/www/www" "$OUT/app/www"; rmdir "$OUT/www"
cp "$MAC"/{main,preload,ntrip,rtcm,nmea-stream}.js "$OUT/app/"
printf '{"name":"rtk-terrain","productName":"%s","version":"%s","main":"main.js"}' "$NOM" "$V" > "$OUT/app/package.json"
# Mises à jour par l'App Store : même comportement que sur iPhone
sed -i '' -e "s/const isIOS = .*/const isIOS = !!(native \&\& (native.platform === 'ios' || (native.store \&\& native.store() === 'appstore')));/" \
  -e "s/Sur iPhone, les mises à jour arrivent/Les mises à jour arrivent/" "$OUT/app/www/updater.js"
grep -q "=== 'appstore'" "$OUT/app/www/updater.js"
M=$MAC/node_modules
for m in serialport debug ms node-gyp-build; do cp -R "$M/$m" "$OUT/app/node_modules/"; done
for m in stream binding-mock bindings-interface bindings-cpp $(cd $M/@serialport; ls -d parser-*); do cp -R "$M/@serialport/$m" "$OUT/app/node_modules/@serialport/"; done
B=$OUT/app/node_modules/@serialport/bindings-cpp
rm -rf "$B"/{build,bin,src,binding.gyp}; find "$B/prebuilds" -mindepth 1 -maxdepth 1 ! -name 'darwin*' -exec rm -rf {} +
ditto -x -k "$ZIP" "$OUT/e"; A="$OUT/$NOM.app"; mv "$OUT/e/Electron.app" "$A"; rm -rf "$OUT/e"
mv "$A/Contents/MacOS/Electron" "$A/Contents/MacOS/$NOM"
for h in "$A"/Contents/Frameworks/Electron\ Helper*.app; do
  n=${h:t:r}; n2=${n/Electron/$NOM}; s=${${n#Electron Helper}//[ ()]/}
  mv "$h/Contents/MacOS/$n" "$h/Contents/MacOS/$n2"
  plutil -replace CFBundleExecutable -string "$n2" "$h/Contents/Info.plist"
  plutil -replace CFBundleName -string "$n2" "$h/Contents/Info.plist"
  plutil -replace CFBundleIdentifier -string "$ID.helper${s:+.$s}" "$h/Contents/Info.plist"
  mv "$h" "${h:h}/$n2.app"
done
cp ${ICNS:-"$MAP/mac/appstore/icone.icns"} "$A/Contents/Resources/electron.icns"
rm -f "$A/Contents/Resources/default_app.asar"; mv "$OUT/app" "$A/Contents/Resources/app"
P="$A/Contents/Info.plist"
r() { plutil -replace "$1" "$2" "$3" "$P"; }
r CFBundleExecutable -string "$NOM"; r CFBundleName -string "$NOM"; r CFBundleDisplayName -string "$NOM"
r CFBundleIdentifier -string "$ID"; r CFBundleShortVersionString -string "$V"; r CFBundleVersion -string "${BUILD:-1}"
r LSApplicationCategoryType -string public.app-category.utilities
r ElectronTeamID -string "$EQUIPE"; r ITSAppUsesNonExemptEncryption -bool false
r NSLocalNetworkUsageDescription -string "RTK Terrain se connecte à ton antenne GNSS sur le réseau local."
for k in ElectronAsarIntegrity NSBluetoothAlwaysUsageDescription NSBluetoothPeripheralUsageDescription NSCameraUsageDescription NSMicrophoneUsageDescription NSAudioCaptureUsageDescription; do plutil -remove $k "$P" >/dev/null 2>&1 || true; done
cp "$MAP/ios/RTKTerrain/PrivacyInfo.xcprivacy" "$A/Contents/Resources/"
sed "s/@GROUPE@/$EQUIPE.$ID/" "$ICI/app.entitlements" > "$OUT/app.entitlements"
rm -rf "$A/Contents/Library/LoginItems"; rmdir "$A/Contents/Library" 2>/dev/null || true   # lancement à l’ouverture de session : inutilisé
xattr -cr "$A"
s() { codesign -f -s "$SIGNATURE" --timestamp=none "$@"; }
find "$A/Contents" -type f \( -name '*.node' -o -name '*.dylib' \) | while read f; do s "$f"; done
for h in "$A"/Contents/Frameworks/*.app; do s --entitlements "$ICI/enfant.entitlements" "$h"; done
for f in "$A"/Contents/Frameworks/*.framework; do s "$f"; done
[ ! -d "$A/Contents/Library/LoginItems" ] || for h in "$A"/Contents/Library/LoginItems/*.app; do s --entitlements "$ICI/enfant.entitlements" "$h"; done
s --entitlements "$OUT/app.entitlements" "$A"
codesign --verify --deep --strict "$A" && echo "signature correcte"
