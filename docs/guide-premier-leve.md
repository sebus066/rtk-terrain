# 🚀 Premier levé en 5 minutes

Ce guide part de zéro : un téléphone Android, un récepteur UM980 et une connexion Internet mobile. Pas de récepteur sous la main ? Choisis **Démonstration** à l'étape 2 pour tout essayer avec une position simulée, ou [essaie l'application dans le navigateur](https://sebus066.github.io/rtk-terrain/).

> 📱 Sans antenne branchée, l'application Android utilise le GPS du téléphone : pratique pour repérer ou noter des objets, mais la précision n'est que de quelques mètres (environ 2 m dehors). Pour le centimètre, il faut le récepteur RTK.

<table>
  <tr>
    <td align="center"><b>1. Installer</b></td>
    <td align="center"><b>2. Régler</b></td>
    <td align="center"><b>3. Connecter</b></td>
    <td align="center"><b>4. Mesurer</b></td>
    <td align="center"><b>5. Exporter</b></td>
  </tr>
  <tr>
    <td align="center">📲</td>
    <td align="center">⚙️</td>
    <td align="center">🔌</td>
    <td align="center">📍</td>
    <td align="center">🗂️</td>
  </tr>
</table>

---

## 1. 📲 Installer l'application

1. Sur le téléphone, ouvre la [dernière version](https://github.com/sebus066/rtk-terrain/releases/latest) et télécharge `RTK-Terrain-x.y.z.apk`.
2. Ouvre le fichier et autorise l'installation quand Android le demande.
3. Si Google Play Protect propose d'analyser l'application, accepte : l'installation continue ensuite.

> 📱 **iPhone ou iPad** : installe RTK Terrain depuis l'[App Store](https://apps.apple.com/app/id6851173916). Le récepteur se connecte en Bluetooth BLE ou en Wi-Fi (TCP), pas en USB.

Sur Android, les mises à jour suivantes sont proposées par l'application elle-même (**Outils › Application**).

## 2. ⚙️ Les 4 réglages de l'assistant

Au premier lancement, l'assistant de démarrage demande :

| Réglage | Que choisir |
|---|---|
| **1. Ton récepteur** | **Unicore UM980 / UM981 / UM982** : l'application le configure toute seule. Sinon, **Autre récepteur NMEA**. |
| **2. Connexion** | **USB** (câble OTG), **Bluetooth**, **Wi-Fi (TCP)** ou **Démonstration**. |
| **3. Correction RTK** | **Réseau Centipède (gratuit, France)**. Le point de montage `NEAR` choisit tout seul la base la plus proche. |
| **4. Hauteur de canne** | Du sol au centre de l'antenne, en mètres (ex. `1.800`). |

Tout reste modifiable ensuite avec le bouton ⚙.

> 💡 Pour viser une base précise, ouvre **⚙ › Connexion › Lister les stations du caster** : les stations sont triées par distance.

## 3. 🔌 Connecter et attendre le RTK fixe

1. Branche le récepteur (ou appaire-le en Bluetooth) et touche **Connecter**.
2. Le bandeau du haut passe au vert : **Connecté**.
3. Attends que **Solution** affiche **RTK fixe** et que **Précision** descende à 1 ou 2 cm. Compte de quelques secondes à 2 minutes, ciel dégagé.

<p align="center">
  <img src="captures/03_voyants.png" width="260" alt="Voyants : RTK fixe, précision 1,4 cm">
  &nbsp;
  <img src="captures/04_position.png" width="260" alt="Position en direct">
</p>

L'onglet **Position** détaille chaque voyant : phrases NMEA reçues, satellites, âge de la correction, flux RTCM. Si un voyant reste gris ou rouge, c'est là que tu vois ce qui manque.

## 4. 📍 Mesurer un point

1. Touche le type en bas de l'écran (ex. **Tampon eaux usées**) pour le changer : la recherche trouve un type en tapant quelques lettres.
2. Pose la canne bien verticale sur le point.
3. Touche **Créer un point** : l'application moyenne plusieurs mesures et enregistre le point avec son nom automatique (EU1, EU2…).

<p align="center">
  <img src="captures/06_types.png" width="260" alt="Recherche d'un type de point">
  &nbsp;
  <img src="captures/01_carte_reseaux.png" width="260" alt="Points levés sur la carte">
</p>

> 💡 Sous un arbre ou contre un mur, le RTK peut flotter. Utilise le **point déporté** (Outils) : mesure deux points dégagés, puis la distance au ruban.

## 5. 🗂️ Exporter

Ouvre l'onglet **Points**, choisis le système de coordonnées (Lambert 93 par défaut) et le format :

| Pour… | Format |
|---|---|
| QGIS, ArcGIS | **Shapefile**, **GeoJSON** ou **GML** |
| AutoCAD, Covadis | **DXF** |
| Un tableur | **CSV** |
| Google Earth | **KML** |
| OpenStreetMap | **Fichier pour JOSM** |
| Un client ou une mairie | **Rapport de levé (PDF)** ou **Dossier complet + photos (ZIP)** |

<p align="center">
  <img src="captures/05_export.png" width="260" alt="Formats d'export">
</p>

Les altitudes sont exportées en NGF-IGN69, au sol (la hauteur de canne est déduite).

---

## ❓ Problèmes fréquents

<details>
<summary><b>« Non connecté » ou aucune phrase NMEA</b></summary>

- En USB : vérifie que le câble est bien un câble **OTG** (données), pas seulement de charge.
- Essaie un autre débit dans **⚙ › Connexion** : 115200, 38400 ou 9600 bauds.
- La ligne d'état sous **Connecter** indique si rien n'arrive ou si les données sont illisibles.

</details>

<details>
<summary><b>Erreur NTRIP 404, 401 ou 400</b></summary>

- **404** : le point de montage n'existe pas. Attention aux majuscules (`NEAR`, pas `near`).
- **401** : identifiants refusés. Pour Centipède : `centipede` / `centipede`.
- **400** : espace ou accent dans le nom du point de montage.

</details>

<details>
<summary><b>Le RTK reste « flottant »</b></summary>

- Éloigne-toi des murs, des arbres et des véhicules.
- Vérifie l'**âge de la correction** dans l'onglet Position : au-delà de 5 s, la connexion Internet est trop lente.
- Choisis une base plus proche (moins de 20 km si possible).

</details>

<details>
<summary><b>Le bandeau affiche « Téléphone » au lieu de « RTK fixe »</b></summary>

- Aucun module n'est connecté : c'est le GPS du téléphone qui fournit la position (quelques mètres de précision).
- Branche le récepteur et touche **Connecter** : il reprend la main automatiquement.
- Pour ne jamais utiliser le GPS du téléphone, décoche la case dans **⚙ › Connexion**.

</details>

Autre problème ? [Signale-le](https://github.com/sebus066/rtk-terrain/issues/new/choose) ou pose ta question dans les [Discussions](https://github.com/sebus066/rtk-terrain/discussions).
