# RTK Terrain

Levé GNSS RTK au centimètre avec un récepteur USB-C (Unicore UM980 ou autre récepteur NMEA) et une correction NTRIP (réseau Centipède ou autre caster) : projets, points typés, lignes et surfaces, implantation, contrôles, photos, exports pour QGIS et la CAO.

## Fichiers prêts à l'emploi

- `../Play_Store/RTK-Terrain-1.0.0.aab` et `.apk` : version publiée sur Google Play (identifiant `fr.rtkterrain.app`, signée). Fiche, captures et formulaires dans `../Play_Store/`.
- `android/app/build/outputs/apk/debug/app-debug.apk` : copie de test (`fr.rtkterrain.app.debug`), installable à côté de la version publiée.
- `dist/RTK-Terrain-<version>-mac-arm64.dmg` / `-mac-x64.dmg` (ou `.zip`) : application Mac (Apple Silicon / Intel).
- `dist/RTK-Terrain-<version>-windows-x64.zip`, `dist/RTK-Terrain-<version>-linux-<arch>.tar.gz` et `dist/rtk-terrain_<version>_<arch>.deb` (`amd64`, `arm64`, `armhf` pour Raspberry Pi) : Windows et Linux, même code que la version Mac (`mac/`).
- `shared/www/index.html` : interface seule dans un navigateur (mode démonstration, sans module).

## Structure

- `shared/www/` : interface commune.
  - `app.js` : carte, connexion, voyants, mesure, projets et points.
  - `tools.js` : outils de terrain (sauvegarde, hors connexion, alertes, import, implantation, photos, lignes et surfaces, attributs, contrôle sur repère, rapport).
  - `cemetery.js` : cimetière (numérotation carré / rang / numéro, gabarit de tombe, emplacements disponibles, tableau des concessions, point déporté).
  - `exporters.js` (Shapefile, GML + XSD, DXF, CSV, GeoJSON, KML, GPX, dossier complet), `importers.js`, `projection.js` (Lambert 93, CC42 à CC50, sens direct et inverse), `geoid.js` + `raf20.js` (IGN69), `types.js` (types et attributs), `storage.js` (IndexedDB).
  - `i18n.js` + `locales/` (en, es, ca, de) : traduction de l'interface et des exports. Le texte français sert de clé ; `{0}`, `{1}`… marquent les parties variables. La langue suit celle du système (`navigator.languages`), ou le choix fait dans Outils › Application.
  - `vendor/leaflet/` : moteur de carte intégré (démarrage sans réseau).
- `mac/` : application Electron (port série, NTRIP, sauvegarde automatique, rapport PDF).
- `android/` : application Kotlin (USB, Bluetooth classique SPP et BLE (`Bluetooth.kt`), GPS du téléphone en relais (`PhoneGps.kt`), NTRIP, service de premier plan, vibrations, appareil photo, sauvegarde automatique, impression PDF). Textes système (notification, fenêtres de choix) dans `res/values*/strings.xml`.

## Fonctions de terrain

- **Sauvegarde** : « Sauvegarder tout » (fichier JSON avec photos et fichiers importés) et « Restaurer » (fusion, rien n'est effacé). Sauvegarde automatique : Android dans `Téléchargements/RTK Terrain/`, Mac dans `Documents/RTK Terrain/`.
- **Hors connexion** : moteur de carte intégré ; tuiles consultées gardées ; « Enregistrer la zone affichée » pour Plan IGN, photo aérienne et cadastre (8 000 tuiles au plus par zone).
- **Alertes** : sons et vibrations à la perte et au retour du RTK fixe, des corrections, des positions ; bip à chaque point enregistré.
- **GPS du téléphone (Android)** : sans module connecté, les positions du GPS du téléphone sont converties en phrases NMEA (GGA, GST, RMC) et traitées comme celles d'un module, avec la solution « GPS du téléphone » (quelques mètres, jamais RTK). Le module reprend la main dès qu'il se connecte.
- **Langues** : français, anglais, espagnol, catalan, allemand (interface, rapport PDF, valeurs des exports ; les noms de colonnes restent fixes).
- **Arrière-plan (Android)** : un service de premier plan avec notification garde la lecture du module et la correction actives écran éteint.
- **Import** : Shapefile (.zip ou .shp + .dbf + .prj), DXF, GeoJSON, KML, GPX, CSV ; système détecté (Lambert 93, CC, WGS 84) ou choisi.
- **Implantation** : point du projet, d'un fichier importé, saisi ou touché sur la carte ; distance, direction (boussole du téléphone si disponible), écart de hauteur, bips ; mesure du point implanté avec son écart.
- **Photos** : appareil photo du téléphone, redimensionnées (1600 px), exportées dans `photos/` avec la colonne `photos`.
- **Lignes et surfaces** : relient des points mesurés ; longueur, surface et périmètre sur l'ellipsoïde (vraie grandeur au sol).
- **Attributs** : état, matériau, diamètre, dimension, profondeur, gestionnaire selon la catégorie du type.
- **Contrôle sur repère** : écart plan et Z entre mesure et coordonnées connues (conforme : 3 cm en plan, 5 cm en Z).
- **Cimetière** : catégorie dédiée ; tombe mesurée par 2 à 4 angles (méthode « tombe ») avec numérotation automatique ; tombe à croix seule en un point, contour estimé au gabarit et aligné sur les tombes voisines ; gabarit (largeur, longueur, écart, passage) calculé en médiane sur les tombes relevées ; emplacements disponibles calculés par rang dans chaque limite de carré, en évitant allées et obstacles ; tableau des concessions en CSV ; contours des tombes en couche `_tombes` (Shapefile), polygones (GeoJSON, KML) et calques `TOMBE_<STATUT>` (DXF).
- **Rapport de levé** : synthèse, plan, contrôles, points, lignes, implantations et photos ; PDF sur Mac, « Enregistrer au format PDF » sur Android.

## Contrat entre l'interface et le natif

- JS vers natif : `connect(json)` (source `usb`, `bt` ou `tcp`), `disconnect()`, `listPorts()`, `listBluetooth(recherche)` et `openBluetoothSettings()` (Android), `saveFile(json)`, `sendRaw(texte)`, `sourceTable(json)`, `autoBackup(json)`, `printPdf(json)`, `vibrate(json)`, `phoneGps(actif)` (Android).
- Natif vers JS : `window.postMessage({__native: true, type, payload}, '*')` avec les types `nmea`, `phonenmea` et `phonegps` (GPS du téléphone, Android), `status`, `ports`, `btdevices`, `ntrip`, `sourcetable`, `toast`, `backup`.

## Construire

- Android : `cd android && ./gradlew assembleDebug` (JDK 17, SDK Android).
- Mac : `cd mac && npm install`, puis empaqueter avec `@electron/packager` (Electron 33) après avoir copié `shared/www` dans `www/`.

## Correction Centipède

Serveur `crtk.net`, port `2101`, point de montage `NEAR`, identifiants `centipede` / `centipede`. Le récepteur envoie sa position GGA toutes les 10 s.

## Limites connues

- Les précisions affichées sont celles annoncées par le récepteur : un contrôle sur repère les confirme.
