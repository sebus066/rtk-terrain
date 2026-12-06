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
    { id: 'OSM', label: 'OpenStreetMap', color: '#2f855a' },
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
    ['VEG_HAIE', 'Haie', 'VEG', 'HA', '', '', 'round'],
    ['VEG_SOUCHE', 'Souche', 'VEG', 'SO', '', '', 'round'],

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
    ['OSM_RALENTISSEUR', 'Ralentisseur', 'OSM', 'RAL', '', '', 'square'],
    ['OSM_ARRET_BUS', 'Arrêt de bus', 'OSM', 'BUS', '', '', 'square'],
    ['OSM_RECHARGE', 'Borne de recharge', 'OSM', 'IRVE', '', '', 'square'],
    ['OSM_PARKING_VELO', 'Parking vélo', 'OSM', 'PV', '', '', 'square'],
    ['OSM_PLACE_PMR', 'Place handicapé', 'OSM', 'PMR', '', '', 'square'],
    ['OSM_BARRIERE', 'Barrière levante', 'OSM', 'BAR', '', '', 'diamond'],
    ['OSM_PORTAIL', 'Portail', 'OSM', 'POR', '', '', 'diamond'],
    ['OSM_DAE', 'Défibrillateur', 'OSM', 'DAE', '', '', 'diamond'],
    ['OSM_FONTAINE', 'Fontaine d’eau potable', 'OSM', 'FON', '', '', 'round'],
    ['OSM_TOILETTES', 'Toilettes publiques', 'OSM', 'WC', '', '', 'square'],
    ['OSM_BOITE_LIVRES', 'Boîte à livres', 'OSM', 'BAL', '', '', 'square'],
    ['OSM_PIQUE_NIQUE', 'Table de pique-nique', 'OSM', 'TPN', '', '', 'square'],
    ['OSM_AIRE_JEUX', 'Aire de jeux', 'OSM', 'JEU', '', '', 'round'],
    ['OSM_POINT_VUE', 'Point de vue', 'OSM', 'VUE', '', '', 'diamond'],
    ['OSM_BORNE_KM', 'Borne kilométrique', 'OSM', 'PK', '', '', 'ring'],
    ['OSM_CALVAIRE', 'Croix / calvaire', 'OSM', 'CRX', '', '', 'diamond'],
    ['OSM_MONUMENT', 'Monument / stèle', 'OSM', 'MON', '', '', 'diamond'],
    ['OSM_CAMERA', 'Caméra de surveillance', 'OSM', 'CAM', '', '', 'ring'],
    ['OSM_CANISAC', 'Distributeur canisac', 'OSM', 'CAN', '', '', 'round'],
    ['OSM_AUTRE', 'Autre objet OSM (saisir l’étiquette)', 'OSM', 'OSM', '', '', 'round'],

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
    center2: ['ELEC_POTEAU', 'TEL_POTEAU', 'ECL_CANDELABRE', 'ECL_FEU', 'INCE_POTEAU', 'MOB_POTEAU', 'VEG_ARBRE', 'VEG_SOUCHE'],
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
    osm_tag: { label: 'Étiquettes OSM en plus', kind: 'text', placeholder: 'ex. amenity=bicycle_repair_station ; name=…' },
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
    VEG: ['etat', 'dimension'],
    OSM: ['osm_tag', 'etat', 'materiau', 'proprietaire'],
    TOPO: ['materiau'],
    CIM: ['cim_carre', 'cim_rang', 'cim_num', 'cim_statut', 'cim_type', 'cim_duree', 'cim_echeance', 'cim_places', 'cim_etat', 'materiau', 'cim_concession'],
    DIV: ['etat', 'materiau', 'dimension', 'proprietaire']
  };
  const attrsFor = group => (GROUP_ATTRS[group] || GROUP_ATTRS.DIV).map(k => ({ key: k, ...ATTRS[k] }));

  global.PointTypes = { GROUPS, BUILTIN, DEFAULT: 'TOPO_POINT', precisionClass, ATTRS, attrsFor, METHODS };
})(window);
