/* Catalogue des types de points.
 * « nature » : codes des natures d'affleurants du standard PCRS (CNIG) :
 *   01 avaloir · 02 boîte, coffret, armoire · 03 tampon, plaque, chambre · 04 branchement, vanne, bouche à clé
 *   05 bouche ou poteau incendie · 06 poteau · 07 poteau ou borne d'éclairage
 * « reseau » : codes réseau du PCRS. Couleurs : usage de la norme NF P 98-332 pour les réseaux.
 */
(function (global) {
  'use strict';

  const GROUPS = [
    { id: 'ASSA', label: 'Assainissement', color: '#8b5a2b' },
    { id: 'AEP', label: 'Eau potable', color: '#1d4ed8' },
    { id: 'TEL', label: 'Télécom / fibre', color: '#15803d' },
    { id: 'ELEC', label: 'Électricité', color: '#dc2626' },
    { id: 'ECL', label: 'Éclairage et signalisation lumineuse', color: '#b91c1c' },
    { id: 'GAZ', label: 'Gaz', color: '#eab308' },
    { id: 'INCE', label: 'Incendie', color: '#e11d48' },
    { id: 'CHAU', label: 'Chauffage urbain', color: '#7c3aed' },
    { id: 'TOPO', label: 'Topographie, voirie et bâti', color: '#334155' },
    { id: 'MOB', label: 'Mobilier et signalisation', color: '#0e7490' },
    { id: 'VEG', label: 'Végétation', color: '#4d7c0f' },
    { id: 'CIM', label: 'Cimetière', color: '#6d28d9' },
    { id: 'OSM', label: 'OpenStreetMap · voirie et déplacements', color: '#2f855a' },
    { id: 'OSM_VOIE', label: 'OpenStreetMap · chemins et voies (lignes)', color: '#a16207' },
    { id: 'OSM_SERV', label: 'OpenStreetMap · services et équipements', color: '#0f766e' },
    { id: 'OSM_LOIS', label: 'OpenStreetMap · loisirs et nature', color: '#c2410c' },
    { id: 'OSM_PAT', label: 'OpenStreetMap · patrimoine', color: '#9f1239' },
    { id: 'DIV', label: 'Divers', color: '#64748b' }
  ];

  // [code, libellé, groupe, abréviation (préfixe du nom), réseau PCRS, nature PCRS, forme]
  const ROWS = [
    ['TOPO_POINT', 'Point topographique', 'TOPO', 'P', '', '', 'round'],

    ['ASSA_TAMPON_EU', 'Tampon eaux usées', 'ASSA', 'EU', 'ASSAEU', '03', 'round'],
    ['ASSA_TAMPON_EP', 'Tampon eaux pluviales', 'ASSA', 'EP', 'ASSAEP', '03', 'round'],
    ['ASSA_REGARD_UN', 'Bouche d’égout / regard unitaire', 'ASSA', 'BE', 'ASSARU', '03', 'round'],
    ['ASSA_AVALOIR', 'Avaloir', 'ASSA', 'AV', 'ASSAEP', '01', 'square'],
    ['ASSA_GRILLE', 'Grille pluviale', 'ASSA', 'GR', 'ASSAEP', '01', 'square'],
    ['ASSA_BRANCHEMENT', 'Boîte de branchement', 'ASSA', 'BB', 'ASSA', '04', 'diamond'],

    ['AEP_BOUCHE_CLE', 'Bouche à clé eau', 'AEP', 'BCE', 'AEP', '04', 'diamond'],
    ['AEP_VANNE', 'Vanne eau', 'AEP', 'VE', 'AEP', '04', 'diamond'],
    ['AEP_REGARD', 'Regard / chambre eau', 'AEP', 'RE', 'AEP', '03', 'round'],
    ['AEP_COMPTEUR', 'Compteur d’eau', 'AEP', 'CE', 'AEP', '02', 'square'],

    ['TEL_CHAMBRE', 'Chambre télécom', 'TEL', 'CT', 'COM', '03', 'square'],
    ['TEL_ARMOIRE', 'Armoire télécom / fibre', 'TEL', 'AT', 'COM', '02', 'square'],
    ['TEL_COFFRET', 'Coffret télécom', 'TEL', 'KT', 'COM', '02', 'square'],
    ['TEL_POTEAU', 'Poteau télécom', 'TEL', 'PT', 'COM', '06', 'ring'],

    ['ELEC_COFFRET', 'Coffret électrique', 'ELEC', 'CEL', 'ELECBT', '02', 'square'],
    ['ELEC_ARMOIRE', 'Armoire électrique', 'ELEC', 'AEL', 'ELEC', '02', 'square'],
    ['ELEC_CHAMBRE', 'Chambre électrique', 'ELEC', 'CHE', 'ELEC', '03', 'round'],
    ['ELEC_POTEAU', 'Poteau électrique', 'ELEC', 'PE', 'ELEC', '06', 'ring'],
    ['ELEC_TRANSFO', 'Poste de transformation', 'ELEC', 'TR', 'ELECHT', '02', 'square'],

    ['ECL_CANDELABRE', 'Candélabre / lampadaire', 'ECL', 'LP', 'ELECECL', '07', 'ring'],
    ['ECL_BORNE', 'Borne d’éclairage', 'ECL', 'BEC', 'ELECECL', '07', 'ring'],
    ['ECL_ARMOIRE', 'Armoire d’éclairage', 'ECL', 'AEC', 'ELECECL', '02', 'square'],
    ['ECL_FEU', 'Feu tricolore', 'ECL', 'FT', 'ELECSLT', '06', 'ring'],

    ['GAZ_BOUCHE_CLE', 'Bouche à clé gaz', 'GAZ', 'BCG', 'GAZ', '04', 'diamond'],
    ['GAZ_COFFRET', 'Coffret gaz', 'GAZ', 'CG', 'GAZ', '02', 'square'],
    ['GAZ_REGARD', 'Regard gaz', 'GAZ', 'RG', 'GAZ', '03', 'round'],

    ['INCE_POTEAU', 'Poteau incendie', 'INCE', 'PI', 'INCE', '05', 'ring'],
    ['INCE_BOUCHE', 'Bouche incendie', 'INCE', 'BI', 'INCE', '05', 'diamond'],

    ['CHAU_REGARD', 'Regard chauffage urbain', 'CHAU', 'CU', 'CHAU', '03', 'round'],

    ['TOPO_BORD_CHAUSSEE', 'Bord de chaussée', 'TOPO', 'BC', '', '', 'round'],
    ['TOPO_BORDURE', 'Bordure – fil d’eau (pied côté chaussée)', 'TOPO', 'BT', '', '', 'round'],
    ['TOPO_BORDURE_TETE', 'Bordure – tête (haut côté trottoir)', 'TOPO', 'BTT', '', '', 'round'],
    ['TOPO_AXE', 'Axe de voie', 'TOPO', 'AX', '', '', 'round'],
    ['TOPO_CANIVEAU', 'Caniveau', 'TOPO', 'CN', '', '', 'round'],
    ['TOPO_ANGLE_BATI', 'Angle de bâtiment', 'TOPO', 'AB', '', '', 'square'],
    ['TOPO_ANGLE_MUR', 'Angle de mur', 'TOPO', 'AM', '', '', 'square'],
    ['TOPO_SEUIL', 'Seuil', 'TOPO', 'SE', '', '', 'round'],
    ['TOPO_CLOTURE', 'Clôture / piquet', 'TOPO', 'CL', '', '', 'round'],
    ['TOPO_BORNE', 'Borne de propriété', 'TOPO', 'BP', '', '', 'diamond'],
    ['TOPO_REPERE', 'Repère / borne géodésique', 'TOPO', 'RN', '', '', 'diamond'],

    ['MOB_PANNEAU', 'Panneau de signalisation', 'MOB', 'PS', '', '', 'diamond'],
    ['MOB_POTEAU', 'Poteau / mât', 'MOB', 'PM', '', '06', 'ring'],
    ['MOB_POTELET', 'Potelet / borne', 'MOB', 'PO', '', '', 'ring'],
    ['MOB_BANC', 'Banc', 'MOB', 'BA', '', '', 'square'],
    ['MOB_CORBEILLE', 'Corbeille', 'MOB', 'CO', '', '', 'round'],
    ['MOB_CONTENEUR', 'Conteneur de tri', 'MOB', 'CTR', 'DECH', '', 'square'],
    ['MOB_ABRIBUS', 'Abribus', 'MOB', 'AR', '', '', 'square'],
    ['MOB_BOITE_LETTRES', 'Boîte aux lettres', 'MOB', 'BL', '', '', 'square'],

    ['VEG_ARBRE', 'Arbre', 'VEG', 'A', '', '', 'round'],
    ['VEG_ARBRE_REMARQUABLE', 'Arbre remarquable', 'VEG', 'AR', '', '', 'round'],
    ['VEG_JEUNE_ARBRE', 'Jeune arbre / plantation', 'VEG', 'JA', '', '', 'round'],
    ['VEG_ARBRE_MORT', 'Arbre mort ou dépérissant', 'VEG', 'AM', '', '', 'round'],
    ['VEG_ARBUSTE', 'Arbuste / buisson', 'VEG', 'ARB', '', '', 'round'],
    ['VEG_SOUCHE', 'Souche', 'VEG', 'SO', '', '', 'round'],
    ['VEG_HAIE', 'Haie', 'VEG', 'HA', '', '', 'round'],
    ['VEG_ALIGNEMENT', 'Alignement d’arbres', 'VEG', 'AL', '', '', 'round'],
    ['VEG_PIED_ARBRE', 'Fosse / grille de pied d’arbre', 'VEG', 'PA', '', '', 'square'],
    ['VEG_JARDINIERE', 'Jardinière / bac à fleurs', 'VEG', 'JAR', '', '', 'square'],
    ['VEG_MASSIF', 'Massif / parterre de fleurs', 'VEG', 'MF', '', '', 'round'],
    ['VEG_PELOUSE', 'Pelouse / gazon', 'VEG', 'PEL', '', '', 'round'],
    ['VEG_PRAIRIE', 'Prairie', 'VEG', 'PR', '', '', 'round'],
    ['VEG_BOIS', 'Bois / bosquet', 'VEG', 'BO', '', '', 'round'],
    ['VEG_BROUSSAILLES', 'Broussailles / friche', 'VEG', 'BR', '', '', 'round'],
    ['VEG_VERGER', 'Verger', 'VEG', 'VER', '', '', 'round'],
    ['VEG_VIGNE', 'Vigne', 'VEG', 'VI', '', '', 'round'],
    ['VEG_POTAGER', 'Jardin potager / partagé', 'VEG', 'POT', '', '', 'round'],
    ['VEG_ZONE_HUMIDE', 'Zone humide / roselière', 'VEG', 'ZH', '', '', 'round'],
    ['VEG_ARROSAGE', 'Regard / vanne d’arrosage', 'VEG', 'ARR', '', '04', 'diamond'],
    ['VEG_COMPOST', 'Composteur', 'VEG', 'CMP', '', '', 'square'],

    // Cimetière : tombes et emplacements levés par leurs angles (polygone), le reste en un point
    ['CIM_TOMBE', 'Tombe (pleine terre)', 'CIM', 'T', '', '', 'square'],
    ['CIM_CROIX', 'Tombe à croix seule (1 point)', 'CIM', 'TC', '', '', 'diamond'],
    ['CIM_CAVEAU', 'Caveau', 'CIM', 'CV', '', '', 'square'],
    ['CIM_LIBRE', 'Emplacement libre', 'CIM', 'EL', '', '', 'square'],
    ['CIM_COLUMBARIUM', 'Columbarium', 'CIM', 'COL', '', '', 'square'],
    ['CIM_CAVURNE', 'Cavurne', 'CIM', 'CU', '', '', 'square'],
    ['CIM_OSSUAIRE', 'Ossuaire', 'CIM', 'OSS', '', '', 'square'],
    ['CIM_JARDIN', 'Jardin du souvenir', 'CIM', 'JS', '', '', 'round'],
    ['CIM_CARRE', 'Limite de carré (sommet)', 'CIM', 'LC', '', '', 'diamond'],
    ['CIM_ALLEE', 'Allée (point de bord ou d’axe)', 'CIM', 'AL', '', '', 'round'],
    ['CIM_MUR', 'Mur d’enceinte', 'CIM', 'ME', '', '', 'square'],
    ['CIM_PORTAIL', 'Portail du cimetière', 'CIM', 'PO', '', '', 'diamond'],
    ['CIM_POINT_EAU', 'Point d’eau', 'CIM', 'PE', '', '', 'round'],
    ['CIM_MONUMENT', 'Croix / monument aux morts', 'CIM', 'MO', '', '', 'diamond'],

    // Objets OpenStreetMap (étiquettes dans exporters.js, OSM_TAGS)
    ['OSM_PASSAGE_PIETON', 'Passage piéton', 'OSM', 'PPI', '', '', 'square'],
    ['OSM_ABAISSE', 'Bateau / bordure abaissée', 'OSM', 'BAB', '', '', 'square'],
    ['OSM_RALENTISSEUR', 'Ralentisseur (dos-d’âne)', 'OSM', 'RAL', '', '', 'square'],
    ['OSM_COUSSIN', 'Coussin berlinois', 'OSM', 'CB', '', '', 'square'],
    ['OSM_PLATEAU', 'Plateau surélevé', 'OSM', 'PLT', '', '', 'square'],
    ['OSM_CHICANE', 'Chicane', 'OSM', 'CHI', '', '', 'square'],
    ['OSM_STOP', 'Stop', 'OSM', 'STP', '', '', 'diamond'],
    ['OSM_CEDEZ', 'Cédez-le-passage', 'OSM', 'CLP', '', '', 'diamond'],
    ['OSM_GIRATOIRE', 'Mini-giratoire', 'OSM', 'GIR', '', '', 'round'],
    ['OSM_RADAR', 'Radar', 'OSM', 'RAD', '', '', 'ring'],
    ['OSM_PASSAGE_NIVEAU', 'Passage à niveau', 'OSM', 'PN', '', '', 'diamond'],
    ['OSM_ARRET_BUS', 'Arrêt de bus', 'OSM', 'BUS', '', '', 'square'],
    ['OSM_ARRET_TRAM', 'Arrêt de tram', 'OSM', 'TRM', '', '', 'square'],
    ['OSM_TAXI', 'Station de taxis', 'OSM', 'TAX', '', '', 'square'],
    ['OSM_COVOITURAGE', 'Aire de covoiturage', 'OSM', 'COV', '', '', 'square'],
    ['OSM_PARKING_ENTREE', 'Entrée de parking', 'OSM', 'EPK', '', '', 'square'],
    ['OSM_PLACE_PMR', 'Place handicapé', 'OSM', 'PMR', '', '', 'square'],
    ['OSM_RECHARGE', 'Borne de recharge', 'OSM', 'IRVE', '', '', 'square'],
    ['OSM_PARKING_VELO', 'Parking vélo', 'OSM', 'PV', '', '', 'square'],
    ['OSM_PARKING_MOTO', 'Parking moto', 'OSM', 'PMO', '', '', 'square'],
    ['OSM_VELO_LOCATION', 'Vélos en libre-service', 'OSM', 'VLS', '', '', 'square'],
    ['OSM_VELO_REPARATION', 'Station de réparation vélo', 'OSM', 'REP', '', '', 'square'],
    ['OSM_BARRIERE', 'Barrière levante', 'OSM', 'BAR', '', '', 'diamond'],
    ['OSM_PORTAIL', 'Portail', 'OSM', 'POR', '', '', 'diamond'],
    ['OSM_PLOT', 'Plot / bloc béton', 'OSM', 'PLO', '', '', 'square'],
    ['OSM_BORNE_KM', 'Borne kilométrique', 'OSM', 'PK', '', '', 'ring'],

    // Chemins et voies : se tracent en ligne (« Tracer un chemin en marchant » ou points reliés)
    ['OSM_SENTIER', 'Sentier', 'OSM_VOIE', 'SEN', '', '', 'round'],
    ['OSM_CHEMIN_AGRI', 'Chemin agricole ou forestier', 'OSM_VOIE', 'CHA', '', '', 'round'],
    ['OSM_CHEMIN_PIETON', 'Chemin piéton / allée', 'OSM_VOIE', 'CHP', '', '', 'round'],
    ['OSM_TROTTOIR', 'Trottoir', 'OSM_VOIE', 'TRO', '', '', 'round'],
    ['OSM_ESCALIER', 'Escalier', 'OSM_VOIE', 'ESC', '', '', 'round'],
    ['OSM_PISTE_CYCLABLE', 'Piste cyclable', 'OSM_VOIE', 'PCY', '', '', 'round'],
    ['OSM_VOIE_VERTE', 'Voie verte (piétons et vélos)', 'OSM_VOIE', 'VV', '', '', 'round'],
    ['OSM_RUE_PIETONNE', 'Rue piétonne', 'OSM_VOIE', 'RPI', '', '', 'round'],
    ['OSM_SERVICE', 'Voie de desserte / service', 'OSM_VOIE', 'SRV', '', '', 'round'],
    ['OSM_ALLEE_PARKING', 'Allée de parking', 'OSM_VOIE', 'APK', '', '', 'round'],
    ['OSM_RUE', 'Rue résidentielle', 'OSM_VOIE', 'RUE', '', '', 'round'],
    ['OSM_ROUTE', 'Route non classée', 'OSM_VOIE', 'RTE', '', '', 'round'],
    ['OSM_FOSSE', 'Fossé', 'OSM_VOIE', 'FOS', '', '', 'round'],
    ['OSM_RUISSEAU', 'Ruisseau', 'OSM_VOIE', 'RUI', '', '', 'round'],

    ['OSM_DAE', 'Défibrillateur', 'OSM_SERV', 'DAE', '', '', 'diamond'],
    ['OSM_TOILETTES', 'Toilettes publiques', 'OSM_SERV', 'WC', '', '', 'square'],
    ['OSM_FONTAINE', 'Fontaine d’eau potable', 'OSM_SERV', 'FON', '', '', 'round'],
    ['OSM_ROBINET', 'Robinet / point d’eau', 'OSM_SERV', 'ROB', '', '', 'round'],
    ['OSM_DOUCHE', 'Douche publique', 'OSM_SERV', 'DOU', '', '', 'square'],
    ['OSM_VERRE', 'Colonne à verre', 'OSM_SERV', 'VRR', '', '', 'square'],
    ['OSM_VETEMENTS', 'Conteneur à vêtements', 'OSM_SERV', 'VET', '', '', 'square'],
    ['OSM_CANISAC', 'Distributeur canisac', 'OSM_SERV', 'CAN', '', '', 'round'],
    ['OSM_BOITE_LIVRES', 'Boîte à livres', 'OSM_SERV', 'BAL', '', '', 'square'],
    ['OSM_CONSIGNE', 'Consigne à colis', 'OSM_SERV', 'COL', '', '', 'square'],
    ['OSM_DAB', 'Distributeur de billets', 'OSM_SERV', 'DAB', '', '', 'square'],
    ['OSM_HORODATEUR', 'Horodateur', 'OSM_SERV', 'HOR', '', '', 'square'],
    ['OSM_TELEPHONE', 'Cabine téléphonique', 'OSM_SERV', 'CAB', '', '', 'square'],
    ['OSM_PANNEAU_INFO', 'Panneau d’information', 'OSM_SERV', 'INF', '', '', 'square'],
    ['OSM_PLAN', 'Plan du quartier', 'OSM_SERV', 'PLN', '', '', 'square'],
    ['OSM_HORLOGE', 'Horloge publique', 'OSM_SERV', 'HRL', '', '', 'round'],
    ['OSM_SIRENE', 'Sirène d’alerte', 'OSM_SERV', 'SIR', '', '', 'ring'],
    ['OSM_RASSEMBLEMENT', 'Point de rassemblement', 'OSM_SERV', 'PRA', '', '', 'square'],
    ['OSM_CAMERA', 'Caméra de surveillance', 'OSM_SERV', 'CAM', '', '', 'ring'],
    ['OSM_AUTRE', 'Autre objet OSM (saisir l’étiquette)', 'OSM_SERV', 'OSM', '', '', 'round'],

    ['OSM_PIQUE_NIQUE', 'Table de pique-nique', 'OSM_LOIS', 'TPN', '', '', 'square'],
    ['OSM_BARBECUE', 'Barbecue', 'OSM_LOIS', 'BBQ', '', '', 'square'],
    ['OSM_ABRI', 'Abri', 'OSM_LOIS', 'ABR', '', '', 'square'],
    ['OSM_AIRE_JEUX', 'Aire de jeux', 'OSM_LOIS', 'JEU', '', '', 'round'],
    ['OSM_FITNESS', 'Agrès de sport', 'OSM_LOIS', 'FIT', '', '', 'square'],
    ['OSM_PETANQUE', 'Terrain de pétanque', 'OSM_LOIS', 'PET', '', '', 'square'],
    ['OSM_MULTISPORT', 'City-stade / multisport', 'OSM_LOIS', 'MUL', '', '', 'square'],
    ['OSM_BASKET', 'Panier de basket', 'OSM_LOIS', 'BSK', '', '', 'square'],
    ['OSM_PING_PONG', 'Table de ping-pong', 'OSM_LOIS', 'PNG', '', '', 'square'],
    ['OSM_SKATE', 'Skatepark', 'OSM_LOIS', 'SKT', '', '', 'square'],
    ['OSM_POINT_VUE', 'Point de vue', 'OSM_LOIS', 'VUE', '', '', 'diamond'],
    ['OSM_SOURCE', 'Source d’eau', 'OSM_LOIS', 'SRC', '', '', 'round'],
    ['OSM_SOURCE_CAPTEE', 'Source captée / captage', 'OSM_LOIS', 'CAP', '', '', 'square'],
    ['OSM_GROTTE', 'Entrée de grotte / gouffre', 'OSM_LOIS', 'GRO', '', '', 'diamond'],
    ['OSM_RANDO', 'Poteau de randonnée', 'OSM_LOIS', 'RAN', '', '', 'ring'],
    ['OSM_CAMPING_CAR', 'Vidange camping-car', 'OSM_LOIS', 'VCC', '', '', 'square'],
    ['OSM_HOTEL_INSECTES', 'Hôtel à insectes', 'OSM_LOIS', 'INS', '', '', 'square'],
    ['OSM_NICHOIR', 'Nichoir', 'OSM_LOIS', 'NID', '', '', 'square'],
    ['OSM_RUCHE', 'Ruche', 'OSM_LOIS', 'RUC', '', '', 'square'],

    ['OSM_CALVAIRE', 'Croix / calvaire', 'OSM_PAT', 'CRX', '', '', 'diamond'],
    ['OSM_ORATOIRE', 'Oratoire', 'OSM_PAT', 'ORA', '', '', 'diamond'],
    ['OSM_LIEU_CULTE', 'Lieu de culte', 'OSM_PAT', 'CUL', '', '', 'diamond'],
    ['OSM_MONUMENT', 'Monument / stèle', 'OSM_PAT', 'MON', '', '', 'diamond'],
    ['OSM_MONUMENT_MORTS', 'Monument aux morts', 'OSM_PAT', 'MAM', '', '', 'diamond'],
    ['OSM_PLAQUE', 'Plaque commémorative', 'OSM_PAT', 'PLQ', '', '', 'square'],
    ['OSM_STATUE', 'Statue', 'OSM_PAT', 'STA', '', '', 'diamond'],
    ['OSM_OEUVRE', 'Œuvre d’art', 'OSM_PAT', 'ART', '', '', 'diamond'],
    ['OSM_FONTAINE_DECO', 'Fontaine décorative', 'OSM_PAT', 'FDE', '', '', 'round'],
    ['OSM_LAVOIR', 'Lavoir', 'OSM_PAT', 'LAV', '', '', 'square'],
    ['OSM_PUITS', 'Puits', 'OSM_PAT', 'PUI', '', '', 'round'],
    ['OSM_ABREUVOIR', 'Abreuvoir', 'OSM_PAT', 'ABV', '', '', 'square'],
    ['OSM_CADRAN', 'Cadran solaire', 'OSM_PAT', 'CAD', '', '', 'round'],
    ['OSM_BORNE_ANCIENNE', 'Borne ancienne', 'OSM_PAT', 'BAN', '', '', 'ring'],
    ['OSM_MINE_GALERIE', 'Entrée de mine / galerie', 'OSM_PAT', 'MIN', '', '', 'diamond'],
    ['OSM_MINE_PUITS', 'Puits de mine', 'OSM_PAT', 'PMI', '', '', 'diamond'],
    ['OSM_MINE_CHEVALEMENT', 'Chevalement de mine', 'OSM_PAT', 'CHV', '', '', 'diamond'],
    ['OSM_MINE_TERRIL', 'Terril / halde', 'OSM_PAT', 'TER', '', '', 'round'],
    ['OSM_CARRIERE', 'Carrière', 'OSM_PAT', 'CAR', '', '', 'round'],

    ['DIV_AUTRE','Autre (préciser en remarque)', 'DIV', 'X', '', '', 'round']
  ];

  // Mesure en plusieurs points (guide de terrain, règles du PCRS). Les types de la catégorie OpenStreetMap
  // se mesurent toujours en un seul point.
  const METHODS = {
    center2: { label: 'Centre par 2 points opposés au pied (diamètre calculé)', min: 2, max: 2 },
    corners: { label: 'Par les angles (2 à 4) : centre, longueur, largeur', min: 2, max: 4 },
    axis2: { label: 'Axe par 2 points, de part et d’autre de l’ouverture', min: 2, max: 2 },
    tomb: { label: 'Par les angles, face à la tombe : avant gauche, avant droit, puis arrière droit ; le 4e angle est calculé (ou 2 angles + ruban)', min: 2, max: 3 }
  };
  const METHOD_OF = {
    center2: ['ELEC_POTEAU', 'TEL_POTEAU', 'ECL_CANDELABRE', 'ECL_FEU', 'INCE_POTEAU', 'MOB_POTEAU', 'VEG_ARBRE', 'VEG_ARBRE_REMARQUABLE', 'VEG_ARBRE_MORT', 'VEG_SOUCHE'],
    corners: ['TEL_CHAMBRE', 'TEL_ARMOIRE', 'TEL_COFFRET', 'ELEC_CHAMBRE', 'ELEC_COFFRET', 'ELEC_ARMOIRE', 'ELEC_TRANSFO',
      'ECL_ARMOIRE', 'GAZ_COFFRET'],
    axis2: ['TOPO_SEUIL'],
    tomb: ['CIM_TOMBE', 'CIM_CAVEAU', 'CIM_LIBRE', 'CIM_CAVURNE']
  };
  // Époques minimales par type : mesure plus longue là où la précision compte ou le ciel est masqué
  const MIN_EPOCHS = { TOPO_REPERE: 30, TOPO_BORNE: 20, TOPO_ANGLE_BATI: 10, TOPO_ANGLE_MUR: 10, TOPO_SEUIL: 10 };
  const methodFor = code => Object.keys(METHOD_OF).find(m => METHOD_OF[m].includes(code)) || null;

  const GROUP = Object.fromEntries(GROUPS.map(g => [g.id, g]));
  const BUILTIN = ROWS.map(([code, label, group, prefix, reseau, nature, shape]) => ({
    code, label, group, prefix, reseau, nature, shape, color: GROUP[group].color,
    method: methodFor(code), epochs: MIN_EPOCHS[code] || null
  }));

  /** Classe de précision au sens du PCRS, d'après la précision estimée par le récepteur (en mètres). */
  function precisionClass(h) {
    if (h === null || h === undefined || Number.isNaN(h)) return null;
    return h < 0.02 ? '002' : h < 0.05 ? '005' : h < 0.10 ? '010' : h < 0.40 ? '040' : h < 1.50 ? '150' : '999';
  }

  // Attributs descriptifs, proposés selon la catégorie du type (colonnes des exports)
  const ATTRS = {
    etat: { label: 'État', kind: 'select', options: ['Bon', 'Moyen', 'Mauvais', 'Inconnu'] },
    materiau: { label: 'Matériau', kind: 'select', options: ['Fonte', 'Béton', 'PVC', 'PEHD', 'Acier', 'Grès', 'Composite', 'Bois', 'Autre'] },
    diametre: { label: 'Diamètre (mm)', kind: 'number' },
    dimension: { label: 'Dimension / modèle', kind: 'text', placeholder: 'ex. L2T, 60 × 60' },
    profondeur: { label: 'Profondeur (m)', kind: 'number' },
    proprietaire: { label: 'Gestionnaire', kind: 'text', placeholder: 'ex. distributeur d’énergie, commune, opérateur télécom' },
    essence: { label: 'Essence', kind: 'text', placeholder: 'ex. Platane, Tilleul, Chêne' },
    hauteur: { label: 'Hauteur (m)', kind: 'number' },
    circonference: { label: 'Circonférence du tronc à 1,30 m (cm)', kind: 'number' },
    houppier: { label: 'Diamètre du houppier (m)', kind: 'number' },
    etat_sanitaire: { label: 'État sanitaire', kind: 'select', options: ['Bon', 'Moyen', 'Dépérissant', 'Mort', 'Dangereux', 'À surveiller'] },
    osm_tag: { label: 'Étiquettes OSM en plus', kind: 'text', placeholder: 'ex. amenity=bicycle_repair_station ; name=…' },
    // Chemins et voies (étiquettes OSM : name, surface, width, tracktype, access, lit, sac_scale)
    voie_nom: { label: 'Nom', kind: 'text', placeholder: 'ex. Chemin des Vignes, GR 10' },
    voie_surface: { label: 'Revêtement', kind: 'select', options: ['Enrobé', 'Béton', 'Pavés', 'Dalles', 'Gravier', 'Gravillons compactés', 'Terre', 'Herbe', 'Sable', 'Rocher', 'Bois', 'Non revêtu'] },
    voie_largeur: { label: 'Largeur (m)', kind: 'number' },
    voie_tracktype: { label: 'Qualité du chemin', kind: 'select', options: ['1 · revêtu, en dur', '2 · empierré, solide', '3 · mélange terre et pierres', '4 · terre ou herbe, assez ferme', '5 · terre ou herbe, meuble'] },
    voie_acces: { label: 'Accès', kind: 'select', options: ['Public', 'Riverains', 'Agricole ou forestier', 'Privé', 'Interdit'] },
    voie_eclairage: { label: 'Éclairé', kind: 'select', options: ['Oui', 'Non'] },
    voie_difficulte: { label: 'Difficulté (randonnée)', kind: 'select', options: ['Randonnée facile', 'Montagne', 'Montagne exigeante', 'Alpine', 'Alpine difficile', 'Alpine très difficile'] },
    // Cimetière (numéro carré / rang / numéro : relie le levé au registre des concessions de la mairie)
    cim_carre: { label: 'Carré', kind: 'text', placeholder: 'ex. A' },
    cim_rang: { label: 'Rang', kind: 'text', placeholder: 'ex. 3' },
    cim_num: { label: 'Numéro', kind: 'text', placeholder: 'ex. 12' },
    cim_statut: { label: 'Occupation', kind: 'select', options: ['Occupée', 'Libre', 'Réservée', 'À reprendre'] },
    cim_type: { label: 'Type de sépulture', kind: 'select', options: ['Pleine terre', 'Caveau', 'Case de columbarium', 'Cavurne', 'Terrain commun', 'Ossuaire'] },
    cim_duree: { label: 'Durée de concession', kind: 'select', options: ['Temporaire', '15 ans', '30 ans', '50 ans', 'Perpétuelle', 'Inconnue'] },
    cim_echeance: { label: 'Échéance (année)', kind: 'text', placeholder: 'ex. 2041' },
    cim_places: { label: 'Nombre de places', kind: 'number' },
    cim_etat: { label: 'État de la sépulture', kind: 'select', options: ['Bon', 'Dégradé', 'État d’abandon', 'À vérifier'] },
    cim_concession: { label: 'N° de concession (registre)', kind: 'text', placeholder: 'ex. 1987-045' }
  };
  const GROUP_ATTRS = {
    ASSA: ['etat', 'materiau', 'diametre', 'profondeur', 'proprietaire'],
    AEP: ['etat', 'materiau', 'diametre', 'profondeur', 'proprietaire'],
    GAZ: ['etat', 'materiau', 'diametre', 'profondeur', 'proprietaire'],
    CHAU: ['etat', 'materiau', 'diametre', 'profondeur', 'proprietaire'],
    TEL: ['etat', 'materiau', 'dimension', 'profondeur', 'proprietaire'],
    ELEC: ['etat', 'materiau', 'dimension', 'profondeur', 'proprietaire'],
    ECL: ['etat', 'materiau', 'dimension', 'proprietaire'],
    INCE: ['etat', 'diametre', 'proprietaire'],
    MOB: ['etat', 'materiau', 'proprietaire'],
    VEG: ['essence', 'hauteur', 'circonference', 'houppier', 'etat_sanitaire', 'proprietaire'],
    OSM: ['osm_tag', 'etat', 'materiau', 'proprietaire'],
    OSM_VOIE: ['voie_nom', 'voie_surface', 'voie_largeur', 'voie_tracktype', 'voie_acces', 'voie_eclairage', 'voie_difficulte', 'osm_tag'],
    OSM_SERV: ['osm_tag', 'etat', 'materiau', 'proprietaire'],
    OSM_LOIS: ['osm_tag', 'etat', 'materiau', 'proprietaire'],
    OSM_PAT: ['osm_tag', 'etat', 'materiau', 'proprietaire'],
    TOPO: ['materiau'],
    CIM: ['cim_carre', 'cim_rang', 'cim_num', 'cim_statut', 'cim_type', 'cim_duree', 'cim_echeance', 'cim_places', 'cim_etat', 'materiau', 'cim_concession'],
    DIV: ['etat', 'materiau', 'dimension', 'proprietaire']
  };
  const attrsFor = group => (GROUP_ATTRS[group] || GROUP_ATTRS.DIV).map(k => ({ key: k, ...ATTRS[k] }));

  global.PointTypes = { GROUPS, BUILTIN, DEFAULT: 'TOPO_POINT', precisionClass, ATTRS, attrsFor, METHODS };
})(window);
