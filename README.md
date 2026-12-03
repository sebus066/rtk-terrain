# RTK Terrain

Application gratuite de levé GNSS RTK au centimètre pour **Android** et **Mac**, pensée pour le réseau de correction libre [Centipède](https://www.centipede-rtk.org/) et les récepteurs Unicore UM980 (ou tout récepteur NMEA : u-blox ZED-F9P, Septentrio, Emlid…).

Branche le récepteur en **USB-C** ou en **Bluetooth**, active la correction NTRIP et mesure tes points sur la carte IGN.

## Télécharger

**Android** : [dernière version (APK)](https://github.com/sebus066/rtk-terrain/releases/latest). Ouvre le fichier sur le téléphone et autorise l'installation quand Android le demande. À partir de la version 1.1.0, l'application cherche elle-même les nouvelles versions sur GitHub et propose de les installer (Outils › Application).

## Captures

Prises sur Android en mode démonstration, avec des données fictives.

| Carte et réseaux | Voyants RTK | Position en direct |
|---|---|---|
| <img src="docs/captures/01_carte_reseaux.png" width="220" alt="Carte avec les points levés le long d'une rue"> | <img src="docs/captures/03_voyants.png" width="220" alt="Voyants : RTK fixe, précision 1,4 cm"> | <img src="docs/captures/04_position.png" width="220" alt="Position en direct : altitudes, DOP, précisions"> |
| **Mesurer un point** | **Types de points** | **Exports** |
| <img src="docs/captures/02_mesurer.png" width="220" alt="Formulaire d'enregistrement d'un point"> | <img src="docs/captures/06_types.png" width="220" alt="Recherche d'un type de point"> | <img src="docs/captures/05_export.png" width="220" alt="Formats d'export"> |
| **Cimetière** | **Places disponibles** | **Outils cimetière** |
| <img src="docs/captures/07_cimetiere.png" width="220" alt="Tombes colorées selon l'occupation"> | <img src="docs/captures/08_places_libres.png" width="220" alt="Emplacements libres calculés entre les carrés"> | <img src="docs/captures/09_outils_cimetiere.png" width="220" alt="Gabarit de tombe et tableau des concessions"> |

## Fonctions

- **Connexion** : USB (UM980 configuré automatiquement), Bluetooth classique et BLE (Android), TCP. Correction NTRIP v1/v2 depuis Centipède ou n'importe quel caster, avec la liste des stations triées par distance.
- **Mesure** :
  - mesure moyennée, RTK fixe obligatoire au choix, hauteur de canne ;
  - altitude NGF-IGN69 (grille RAF20) ;
  - coordonnées Lambert 93 et CC42 à CC50.
- **Types de points** : plus de 70 types inspirés du PCRS (réseaux, voirie, mobilier, végétation), plus une catégorie OpenStreetMap.
- **Mesure guidée** :
  - centre d'un poteau ou d'un arbre par 2 points opposés ;
  - chambres et coffrets par leurs angles (centre, longueur, largeur, orientation) ;
  - axe d'un seuil ;
  - cote du fil d'eau calculée à partir de la profondeur.
- **Cimetière** :
  - sépultures (tombe, caveau, cavurne, columbarium…) numérotées automatiquement carré / rang / numéro ;
  - tombe mesurée par ses angles (2 angles et la profondeur au ruban suffisent), tombe à croix seule en un point (contour estimé), point déporté ;
  - taille standard d'une tombe calculée depuis les relevés et recherche des emplacements encore disponibles ;
  - tableau des concessions (CSV) et contours des tombes dans les exports.
- **Lignes, surfaces, photos et attributs** : état, matériau, diamètre, profondeur, gestionnaire.
- **Implantation et contrôle** : guidage vers un point, contrôle sur repère connu.
- **Import** : Shapefile, DXF, GeoJSON, KML, GPX, CSV.
- **Export** : Shapefile, GML, DXF, CSV, GeoJSON, KML, GPX, fichier OpenStreetMap pour JOSM, dossier complet avec photos, rapport de levé PDF.
- **Terrain** :
  - cartes IGN enregistrables hors connexion ;
  - alertes sonores et vibrations ;
  - fonctionnement écran éteint ;
  - sauvegarde automatique.

Pas de compte, pas de publicité, pas de suivi : les données restent sur l'appareil.

## Contenu du dépôt

| Dossier | Contenu |
|---|---|
| [`CentipedeMap/`](CentipedeMap/) | Code de l'application : interface commune (`shared/www`), Android (`android/`, Kotlin), Mac (`mac/`, Electron). Voir son [README](CentipedeMap/README.md) pour la construction. |
| [`Boitier_UM980/`](Boitier_UM980/) | Boîtier imprimable en 3D (STEP) pour une carte UM980 de 48 × 42 mm, avec passage de sangle et berceau pour canne de 32 mm (`final_48x42_canne32/`). |
| [`docs/captures/`](docs/captures/) | Captures d'écran de l'application (mode démonstration, données fictives). |
| [`Guide_terrain/`](Guide_terrain/) | Guide PDF « Où poser la canne ? » : tampons, bordures, bâtiments, poteaux, arbres, d'après le PCRS et les cahiers des charges des collectivités. |

## Construire

- **Android** : `cd CentipedeMap/android && ./gradlew assembleDebug` (JDK 17 et SDK Android). Une version signée nécessite ta propre clé dans `android/signature/keystore.properties` (non fournie).
- **Mac** : `cd CentipedeMap/mac && npm install`, copie `shared/www` dans `mac/www`, puis empaquette avec `@electron/packager` (Electron 33).
- **Navigateur** : ouvre `CentipedeMap/shared/www/index.html` pour essayer l'interface en mode démonstration.

## Avertissement

RTK Terrain est une application indépendante, non éditée par le réseau Centipède, l'IGN ou Enedis. Les précisions affichées sont celles annoncées par le récepteur : vérifie-les par un contrôle sur repère. Les exports ne remplacent pas les livrables officiels (par exemple le GML RecoStaR d'Enedis).

## Licences

| Partie | Licence |
|---|---|
| Code de l'application (`CentipedeMap/`) | [GNU GPL v3.0](LICENSE) : libre d'utiliser, modifier et redistribuer ; toute version modifiée diffusée doit rester sous GPL v3, avec son code source. |
| Boîtier UM980 (`Boitier_UM980/`) | [CC BY 4.0](Boitier_UM980/LICENSE.md) : réutilisation libre en citant l'auteur. |
| Guide de terrain (`Guide_terrain/`) | [CC BY 4.0](Guide_terrain/LICENSE.md) : réutilisation libre en citant l'auteur. |

Composants tiers : [Leaflet](https://leafletjs.com/) (BSD-2-Clause, `CentipedeMap/shared/www/vendor/leaflet/LICENSE`), [usb-serial-for-android](https://github.com/mik3y/usb-serial-for-android) (MIT), [Electron](https://www.electronjs.org/) (MIT). Grille de conversion altimétrique RAF20 et fonds de carte : © IGN, [Licence Ouverte Etalab 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/). Fonds OpenStreetMap : © contributeurs OpenStreetMap (ODbL).

