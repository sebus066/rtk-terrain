# Historique des versions

Toutes les versions se téléchargent depuis la page [Releases](https://github.com/sebus066/rtk-terrain/releases), sauf la version iPhone et iPad, disponible sur l'[App Store](https://apps.apple.com/app/id6851173916). Sur Android, à partir de la 1.1.0, l'application propose elle-même les mises à jour.

## iPhone et iPad [1.5.1] · 24 décembre 2026

### Ajouté
- **RTK Terrain est sur l'[App Store](https://apps.apple.com/app/id6851173916)**, gratuit, pour iPhone et iPad (iOS 16.4 ou plus) : même interface que sur Android, récepteur en Bluetooth BLE ou en Wi-Fi (TCP), correction NTRIP, GPS du téléphone, exports par la feuille de partage et sauvegardes visibles dans Fichiers. L'USB et le Bluetooth classique ne sont pas possibles sur iPhone.

## [1.5.1] · 17 décembre 2026

### Corrigé
- **Langue sur Mac** : l'application suit de nouveau la langue du Mac. Depuis la 1.3.8, elle s'ouvrait en anglais quand la langue était réglée sur « Automatique ». Les versions Android, Windows et Linux n'étaient pas concernées.

## [1.5.0] · 17 décembre 2026

### Ajouté
- **Cartes MBTiles vectorielles** (pbf) : routes, bâtiments, eau, végétation et noms dessinés par l'application, avec un style simple. Formats reconnus : OpenMapTiles, Shortbread, Plan IGN et cadastre ; les autres fichiers s'affichent avec une couleur par couche.

## [1.4.0] · 17 décembre 2026

### Ajouté
- **Surface en marchant** : fais le tour d'une parcelle, un sommet est posé automatiquement, la surface se referme avec « Terminer ». Elle part dans les exports, ISOXML compris.
- **Écart libre entre les sommets** d'un tracé en marchant, en mètres (0,1 à 1000) ou en secondes (1 à 3600). En secondes, rien n'est posé à l'arrêt.
- **Règle** : distance, surface et périmètre entre des endroits touchés n'importe où sur la carte, sans créer de point. Les repères se déplacent au doigt. La précision dépend du fond de carte.
- **Import de cartes MBTiles** en images (PNG, JPEG, WebP), dans Outils › Cartes et couches. La carte est copiée dans l'application et s'affiche sans réseau. Les cartes vectorielles (pbf) ne sont pas prises en charge.

### Corrigé
- **Couches de la carte** : la photo aérienne et le cadastre IGN restent affichés, avec leur transparence, à la réouverture de l'application.

## [1.3.11] · 16 décembre 2026

### Ajouté
- **Profil GeoMax Zenith60** : à choisir dans Configuration › Récepteur ou dans l'assistant de démarrage. Sur Android, il se choisit seul si le nom Bluetooth de l'antenne commence par « Z60 » ou contient « Zenith60 ». Aucune commande n'est envoyée à l'antenne.
- **Réglage guidé de la Zenith60** : les étapes pour que l'antenne utilise la correction reçue en Bluetooth, avec accès aux réglages Wi-Fi et à la page de l'antenne. Ce profil suit le guide GeoMax ; il n'a pas encore été confirmé sur une antenne réelle.
- **Alerte « correction reçue, mais non utilisée »** dans Position › Voyants, pour tous les récepteurs : elle apparaît quand la solution reste en GPS simple pendant une minute alors que la correction arrive, et dit quoi vérifier.

## [1.3.10] · 14 décembre 2026

### Corrigé
- **Rapport de levé** : le tableau des points commence toujours en haut d'une nouvelle page. Avant, il démarrait en bas de la première page, sous le plan, et se coupait, même avec quelques points. Le titre « Points » reste avec le tableau, et l'en-tête des colonnes se répète en haut de chaque page.

## [1.3.9] · 12 décembre 2026

### Corrigé
- **Rapport de levé** : le tableau des points suit maintenant le format choisi dans Mesurer › Format des coordonnées (degrés décimaux, degrés minutes secondes, degrés minutes décimales, Lambert 93 ou CC). Avant, il était toujours en Lambert 93. La ligne « Système de coordonnées » de la synthèse indique le système utilisé. Le plan reste dessiné en mètres.

## [1.3.8] · 12 décembre 2026

### Nouveau : export ISOXML pour terminal agricole
- **Export ISOXML** (ISO 11783-10) : bouton « ISOXML (terminal agricole, ISO 11783) » dans Points › Exporter le projet. Un ZIP avec `TASKDATA/TASKDATA.XML`, à décompresser à la racine de la clé USB du terminal.
- Le projet devient une parcelle. Les surfaces deviennent des polygones (limite de parcelle, haie en brise-vent, bois, zone humide…), les lignes des tracés avec leur largeur et leur longueur (clôture, fossé en drainage…).
- Les points deviennent des obstacles (poteaux, regards, arbres…), des accès (portails, barrières) ou des points « autre » (points topo, bornes, points saisis, points de chemin).
- Coordonnées WGS 84, altitude au sol en millimètres, précisions horizontale et verticale.

## [1.3.7] · 11 décembre 2026

### Nouveau : chemins pour OpenStreetMap
- **Catégorie « OpenStreetMap · chemins et voies »** : sentier, chemin agricole ou forestier, chemin piéton, trottoir, escalier, piste cyclable, voie verte, rue piétonne, desserte, allée de parking, rue résidentielle, route non classée, fossé, ruisseau.
- **Relier les points en chemin** : bouton dans la barre du bas quand un de ces types est choisi ; mesure les points un par un ou touche des points déjà mesurés, puis « Terminer ».
- **Tracé en marchant** (Outils › Lignes et surfaces) : un sommet posé automatiquement tous les 1, 2, 5 ou 10 m ; « Sommet ici » ou une mesure ajoutent un sommet précis.
- **Attributs du chemin** : nom, revêtement, largeur, qualité, accès, éclairage, difficulté de randonnée. Bouton « Attributs » sur chaque ligne et surface pour les modifier après coup.
- **Export JOSM** : chaque chemin devient une ligne OSM avec ses étiquettes (`highway`, `name`, `surface`, `width`, `tracktype`, `access`, `lit`, `sac_scale`). Les points qui servent de sommets ne sont plus comptés comme « laissés de côté ».

## [1.3.6] · 11 décembre 2026

### Nouveau : coordonnées WGS 84 et points par coordonnées
- **Affichage des coordonnées** au choix : degrés décimaux, degrés minutes secondes, degrés minutes, Lambert 93 ou coniques conformes CC (onglet Position › Position en direct). Dans la liste des points, sur la barre de coordonnées et dans la position en direct.
- **Créer un point par ses coordonnées, sans mesurer** : bouton « Sans mesure / Coord. » dans la barre du bas (ou Mesurer › Enregistrer un point). Colle les coordonnées telles quelles (« 42.4321, 2.0712 », degrés minutes secondes, X Y Lambert 93 ou CC) : le format et le système sont reconnus, une latitude et une longitude inversées sont corrigées. Altitude facultative. « Créer et implanter » lance l’implantation sur le point. Le point est marqué « saisi », jamais comme un point RTK.
- **Copier** et **Itinéraire** sur chaque point : copie des coordonnées, ou ouverture de l’application de carte (Google Maps, Waze…) pour s’y rendre.

### Nouveau : couches WMS, WMTS et XYZ
- **Ajouter ses propres couches** (Outils › Cartes › Couches WMS, WMTS, XYZ) : cadastre, PLU, réseaux, orthophotos d’un autre fournisseur… Lecture des couches disponibles sur le serveur (GetCapabilities), transparence réglable, et téléchargement pour la carte hors connexion.

### Plus clair
- **Outils regroupés en 5 menus dépliants** : terrain, cimetière, cartes, données, réglages.
- **Configuration en menus dépliants** : chaque partie de chaque onglet (Module GNSS, Correction RTK, Stations…) se replie ; l’application retient la dernière ouverte.
- **Hauteur de canne** : se règle dans Configuration › Récepteur (plus dans la barre du bas).
- **Mise à jour** : onglet à part dans Configuration.

### Corrigé
- Débordement horizontal du panneau Outils avec un nom de couche très long.
- Reconnaissance des fichiers .prj en coniques conformes CC.

## [1.3.5] · 7 décembre 2026

### Nouveau : beaucoup plus de types de points
- **OpenStreetMap** passe de 21 à 83 types, rangés en 4 catégories : voirie et déplacements (stop, cédez-le-passage, coussin berlinois, plateau, arrêt de tram, parking moto, vélos en libre-service…), services et équipements (robinet, colonne à verre, distributeur de billets, horodateur, sirène, point de rassemblement…), loisirs et nature (source d’eau, source captée, entrée de grotte, pétanque, city-stade, agrès, barbecue, nichoir, ruche…) et patrimoine (lavoir, puits, oratoire, monument aux morts, statue, cadran solaire, entrée de mine, puits de mine, chevalement, terril, carrière…). Chacun part avec ses étiquettes OSM.
- **Végétation** : 21 types au lieu de 3 (arbre remarquable, jeune arbre, arbre mort, arbuste, alignement, pied d’arbre, jardinière, massif, pelouse, prairie, bois, verger, vigne, potager, zone humide…). Les surfaces (pelouse, bois, verger…) partent dans OpenStreetMap avec leur nature.
- **Fiche d’arbre** comme sur les logiciels de géomètre : essence, hauteur, circonférence à 1,30 m, diamètre du houppier, état sanitaire. Le houppier se dessine à sa taille réelle sur la carte. Ces champs partent dans les exports (CSV, GeoJSON, Shapefile) et dans OpenStreetMap.

### Modifié
- **Choix du type** : les catégories se replient et se déplient d’un appui ; l’application retient celles qui sont ouvertes. Bouton « Tout replier ».
- **Pictogrammes** : chaque type a son dessin (arbre, regard, vanne, candélabre, banc, arrêt de bus…) à la place des lettres, et les points sont plus petits sur la carte.

## [1.3.4] · 7 décembre 2026

### Modifié : un seul onglet « Connexion »
- Les onglets **« Connexion »** et **« Correction NTRIP »** n'en font plus qu'un. En haut, le gros bouton **Connecter / Déconnecter** (rouge quand on est connecté) ; en dessous, le module GNSS, puis la correction NTRIP et les stations du réseau.
- Toucher « Correction » en haut de la carte ouvre directement la partie NTRIP.
- **Casters favoris en liste** : chaque favori montre son nom, son point de montage et son serveur, avec **« Utiliser »** ou **« ✓ En cours »**, et un bouton **« Supprimer »**.

### Nouveau
- **Réponses du module** : après une commande envoyée au module (Récepteur › commande), ses réponses s'affichent même quand elles ne sont pas des phrases NMEA standard (modules Unicore, etc.).

### Corrigé
- Boutons de suppression : « Confirmer ? » reste actif 8 secondes au lieu de 4 et passe en rouge, pour que le second appui ne tombe plus à côté.

## [1.3.3] · 7 décembre 2026

### Nouveau : casters favoris
- **⚙ › Correction NTRIP › « Casters favoris »** : un caster saisi une fois (serveur, port, point de montage, identifiant, mot de passe) s'enregistre sous un nom avec **« Enregistrer en favori »**. Ensuite, il suffit de le choisir dans la liste pour remplir tous les champs, puis de se reconnecter.
- Un favori enregistré à nouveau sous le même nom est mis à jour ; **« Retirer ce favori »** l'enlève de la liste.
- Les favoris restent sur l'appareil, avec les autres réglages.

## [1.3.2] · 6 décembre 2026

### Corrigé
- **Android : l'application se fermait vers 90 points** quand le relevé contenait beaucoup de photos. La sauvegarde automatique mettait tout le relevé et toutes les photos en mémoire d'un coup ; elle s'écrit maintenant morceau par morceau, comme « Envoyer le projet à l'ordinateur » et le bouton « Sauvegarde ». Si une sauvegarde échoue quand même, un message s'affiche et l'application reste ouverte.

### Relevé de cimetière
- **Tombes en 3 angles** (pleine terre, caveau, emplacement libre, cavurne) : avant gauche, avant droit, arrière droit. La tombe s'enregistre seule au 3e angle et le 4e est calculé. Après les 2 angles avant, « Terminer » reste possible avec la profondeur au ruban.
- Tombe à croix seule : contour aligné sur les tombes voisines déjà levées.
- Photo de chaque tombe : toucher une tombe sur la carte ouvre sa fiche, « Prendre une photo ». Les photos partent avec le projet vers Gestion Cimetière.

## [1.3.1] · 5 décembre 2026

### Nouveau : tracer un carré du cimetière
- **Menu › Cimetière › « Tracer un carré »**, ou directement en mesurant un point « Limite de carré » : chaque angle mesuré s'ajoute au carré, **sans limite de nombre** (carrés en L, à 6 ou 8 angles…).
- Le carré se **dessine en direct** sur la carte, rempli en violet dès le 3e angle, avec le nombre d'angles et la surface dans le bandeau.
- Toucher un point déjà mesuré l'ajoute aussi (angle commun à deux carrés). « Retirer le dernier » enlève le dernier angle du tracé.
- **« Valider le carré »** quand le tour est fini : la lettre suivante est proposée (A, B, C…) et modifiable. Le carré reste affiché avec son nom au milieu et part avec le projet vers Gestion Cimetière.

### Relevé de cimetière
- Tombe à croix seule : orientation réglable à la main.
- **« Envoyer le projet à l'ordinateur »** (Drive, courriel, Quick Share ou câble USB) pour l'ouvrir dans le logiciel Gestion Cimetière (Mac, Windows, Linux).
- Sur le téléphone, la gestion du cimetière (places disponibles, numérotation, rapport) passe dans ce logiciel à part ; la version ordinateur de RTK Terrain les garde.
- Toucher le symbole d'un point sur la carte le choisit bien pour une ligne, une surface ou une implantation.

### Modifié
- Textes : l'ancien nom de projet et les mentions d'un gestionnaire de réseau précis sont retirés (interface, traductions, guide de terrain).
- Mac : fenêtre et sauvegarde automatique au nom de « RTK Terrain » (`Documents/RTK Terrain`). Les projets existants sont conservés.

### Nouveau : GPS du téléphone en relais (Android)
- **Sans antenne branchée**, l'application utilise le GPS du téléphone : précision de quelques mètres (environ 2 m dehors, ciel dégagé), sans correction RTK.
- Dès qu'un module se connecte (USB, Bluetooth ou Wi-Fi), il reprend la main ; s'il se déconnecte, le GPS du téléphone repart tout seul.
- Le bandeau affiche « Téléphone » et les points mesurés ainsi portent la solution « GPS du téléphone » dans les exports et le rapport.
- Les points s'enregistrent même sans RTK fixe (la case « RTK fixe seulement » est ignorée dans ce cas). La hauteur de canne n'est pas déduite : l'altitude est celle du téléphone.
- Réglage dans **⚙ › Connexion** : « Sans module connecté, utiliser le GPS du téléphone ». Android demande l'autorisation de localisation la première fois.

## [1.3.0] · 3 décembre 2026

### Nouveau : versions Windows, Linux, Raspberry Pi et Mac Intel
- **Windows** 10 et 11 (64 bits) : archive `.zip`, à décompresser.
- **Linux** : paquets `.deb` pour PC (`amd64`) et **Raspberry Pi** (`arm64` pour Raspberry Pi OS 64 bits, `armhf` pour 32 bits), et archives `.tar.gz`.
- **Mac Intel** : `.dmg` et `.zip`, en plus de la version Apple Silicon.

### Nouveau : l'application parle 5 langues
- **Français, anglais, espagnol, catalan et allemand.** L'application suit la langue du téléphone ou du Mac (anglais pour les autres langues).
- Choix manuel dans **Outils › Application › Langue**.
- **Exports traduits** : types, catégories et attributs dans les exports CSV, GeoJSON, KML, Shapefile, DXF et GML, ainsi que le rapport PDF et le tableau des concessions. Les noms de colonnes ne changent pas : les projets QGIS existants restent compatibles.
- Dates au format de la langue choisie.
- Android : notification et fenêtres de choix (photo, fichier, export) dans la langue du téléphone.

## [1.2.2] · 3 décembre 2026

### Corrigé
- **NTRIP** : « Lister les stations du caster » renvoyait 0 source. La table des stations Centipède (réponse NTRIP v2) est maintenant bien lue : plus de 1 300 stations s'affichent.
- **Messages d'erreur NTRIP plus clairs** : 404 (point de montage inexistant, attention aux majuscules), 401 (identifiants refusés), 400 (espace ou accent dans le nom).
- **Fausse alerte « BeiDou manquant, RTK fixe impossible » supprimée** : elle n'apparaît plus que s'il manque la position de la station ou toutes les observations.
- **Mac** : l'application n'est plus refusée comme « endommagée » (signature corrigée). Nouveau format d'installation **DMG**.

## [1.2.1] · 2 décembre 2026

### Nouveau
- **Tombe à croix seule** : une seule mesure au pied de la croix. L'application dessine une tombe de taille standard, alignée sur la tombe voisine.
- Boutons « Retourner » et « Pivoter ¼ de tour » pour corriger le sens de la dernière croix.
- Ces tombes comptent comme occupées et sont marquées « contour estimé » dans les exports.

## [1.2.0] · 2 décembre 2026

### Nouveau : outils cimetière
- Catégorie Cimetière : tombe, caveau, cavurne, columbarium, ossuaire, jardin du souvenir, emplacement libre, limite de carré, allée, mur, portail, point d'eau, monument.
- Numérotation automatique carré / rang / numéro (ex. B-2-7) et bouton « Rang +1 ».
- Attributs : occupation, type de sépulture, durée et échéance de concession, places, état, n° de concession.
- Tombe mesurée par ses angles (2 angles et la profondeur au ruban, ou 3 à 4 angles).
- Point déporté depuis deux points connus.
- Taille standard d'une tombe calculée depuis les relevés et recherche des emplacements disponibles.
- Tableau des concessions (CSV) et contours des tombes dans les exports Shapefile, DXF, GeoJSON et KML.

### Corrigé
- Fenêtre de mise à jour lisible avec le téléphone en paysage.

## [1.1.3] · 2 décembre 2026

### Corrigé
- Fenêtre de mise à jour adaptée à la largeur des téléphones.

## [1.1.2] · 2 décembre 2026

### Retiré
- Suivi en temps réel (enregistrement continu de la position). Les traces déjà enregistrées restent affichées et exportées.

## [1.1.1] · 2 décembre 2026

### Corrigé
- **Réception USB fiabilisée sur Android** : signal DTR/RTS activé à l'ouverture du port.

### Nouveau
- **Diagnostic de connexion** : la ligne d'état indique si rien n'arrive du récepteur ou si le débit est mauvais.

## [1.1.0] · 2 décembre 2026

### Nouveau
- **Mises à jour automatiques** depuis GitHub.
- **Bluetooth** classique et BLE sur Android.
- **Mesure guidée** : centre d'un poteau ou d'un arbre, chambres et coffrets par leurs angles, axe des seuils, cote du fil d'eau.
- Catégorie **OpenStreetMap** et export pour JOSM.
- Première version **Mac** (Apple Silicon).

## [1.0.0] · 1er décembre 2026

Première version publique pour Android (8.0 et plus) : récepteurs UM980 et NMEA en USB-C, Bluetooth ou TCP, correction NTRIP Centipède, mesure moyennée, altitude IGN69, Lambert 93 et CC42 à CC50, plus de 70 types de points, implantation, imports et exports (Shapefile, DXF, GeoJSON, KML, GPX, CSV, GML, PDF), cartes IGN hors connexion.

[1.3.0]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.3.0
[1.2.2]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.2.2
[1.2.1]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.2.1
[1.2.0]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.2.0
[1.1.3]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.1.3
[1.1.2]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.1.2
[1.1.1]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.1.1
[1.1.0]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.1.0
[1.0.0]: https://github.com/sebus066/rtk-terrain/releases/tag/v1.0.0
