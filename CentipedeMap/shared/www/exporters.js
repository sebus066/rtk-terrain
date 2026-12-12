/* Exports d'un projet : Shapefile, GML, DXF, CSV, GeoJSON, KML, GPX.
 * GeoJSON, KML et GPX restent en WGS84 (imposé par ces formats). Shapefile, DXF et les colonnes X/Y du CSV
 * utilisent le système choisi : Lambert 93, conique conforme (CC42 à CC50) ou WGS84.
 * Altitude « z_ign69 » = NGF-IGN69 calculée avec la grille RAF20 ; « alt_msl » = géoïde interne du module.
 * Le Z des Shapefile, DXF, KML et GPX est l'IGN69 (à défaut, hors de France continentale, celui du module).
 * z_ign69 est donnée au sol : hauteur de canne « h_antenne » déduite. Sans hauteur renseignée (anciens points),
 * elle reste au niveau de l'antenne (colonne « z_au »). alt_msl et h_ellips sont toujours ceux de l'antenne.
 * Les points « kind: point » sont des mesures ; « kind: track » les positions du suivi temps réel. */
(function (global) {
  'use strict';

  const COLUMNS = [
    'kind', 'name', 'type', 'categorie', 'reseau', 'nature_pcrs', 'classe_pcrs', 'classe_a_indic',
    'lat', 'lon', 'x', 'y', 'epsg', 'z_ign69', 'z_fe', 'z_au', 'h_antenne', 'z_antenne_ign69', 'ref_alt', 'alt_msl', 'h_ellips', 'geoid_sep',
    'fix', 'fix_q', 'sats', 'hdop', 'pdop', 'vdop', 'h_acc', 'v_acc', 'std_lat', 'std_lon', 'std_h',
    'age_diff', 'station', 'utc', 'epochs', 'created', 'notes', 'type_code',
    'etat', 'materiau', 'diametre', 'dimension', 'profondeur', 'proprietaire', 'osm_tag',
    'essence', 'hauteur', 'circonference', 'houppier', 'etat_sanitaire', 'photos',
    'implante', 'ecart_e', 'ecart_n', 'ecart_h', 'ecart_v', 'methode', 'longueur_m', 'largeur_m', 'orientation_deg'
  ];
  // Cimetière : colonnes ajoutées seulement si le projet contient des objets de cimetière
  const CIM_KEYS = ['cim_carre', 'cim_rang', 'cim_num', 'cim_statut', 'cim_type', 'cim_duree', 'cim_echeance', 'cim_places', 'cim_etat', 'cim_concession'];
  const VEG_KEYS = ['essence', 'hauteur', 'circonference', 'houppier', 'etat_sanitaire'];
  const VOIE_KEYS = ['voie_nom', 'voie_surface', 'voie_largeur', 'voie_tracktype', 'voie_acces', 'voie_eclairage', 'voie_difficulte'];
  const ATTR_KEYS = ['etat', 'materiau', 'diametre', 'dimension', 'profondeur', 'proprietaire', 'osm_tag', ...VEG_KEYS, ...CIM_KEYS, ...VOIE_KEYS];
  const isCim = p => String(p.type_code || '').startsWith('CIM_');
  const SHAPE_COLUMNS = ['kind', 'name', 'type', 'categorie', 'reseau', 'type_code', 'sommets', 'longueur_m', 'surface_m2', 'perimetre_m', 'notes', 'created',
    'etat', 'materiau', 'diametre', 'dimension', 'profondeur', 'proprietaire', 'essence', 'etat_sanitaire'];

  const xml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const tt = (fr, ...a) => (global.I18N ? global.I18N.t(fr, ...a) : fr.replace(/\{(\d+)\}/g, (m, n) => a[n]));
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const val = (v, digits) => (v === null || v === undefined ? '' : isNum(v) && digits !== undefined ? v.toFixed(digits) : String(v));

  /** Complète un point : type, classes de précision et coordonnées dans le système demandé. */
  function enrich(p, sys) {
    const types = global.PointTypes;
    const base = { kind: 'point', ...p };
    if (base.kind !== 'track' && !base.type_code) {
      const t = types.BUILTIN.find(x => x.code === types.DEFAULT);
      Object.assign(base, { type_code: t.code, type: t.label, categorie: 'Topographie, voirie et bâti', color: t.color });
    }
    base.classe_pcrs = types.precisionClass(base.h_acc);
    // Indication seulement : seuils de précision de la classe A des réseaux sensibles (11 cm en plan, 15 cm en altitude), RTK fixe
    base.classe_a_indic = isNum(base.h_acc)
      ? (base.fix_q === 4 && base.h_acc <= 0.11 && (!isNum(base.v_acc) || base.v_acc <= 0.15) ? 'oui' : 'non')
      : null;
    const q = global.Projection.project(sys, base.lat, base.lon);
    const pole = isNum(base.h_antenne) ? base.h_antenne : 0;
    base.z_antenne_ign69 = global.Geoid.ign69(base.lat, base.lon, base.h_ellips);
    base.z_ign69 = isNum(base.z_antenne_ign69) ? base.z_antenne_ign69 - pole : null;
    base.z = isNum(base.z_ign69) ? base.z_ign69 : isNum(base.alt_msl) ? base.alt_msl - pole : null;
    base.z_au = base.z === null ? null : isNum(base.h_antenne) ? 'sol' : 'antenne';
    base.ref_alt = isNum(base.z_ign69) ? 'NGF-IGN69 (RAF20)' : isNum(base.alt_msl) ? 'geoide du module' : null;
    base.x = q.x;
    base.y = q.y;
    base.epsg = sys.epsg;
    const attrs = base.attrs || {};
    // Cote du fond (fil d'eau, radier) : cote tampon moins la profondeur saisie
    const depth = attrs.profondeur === undefined || attrs.profondeur === '' ? NaN : Number(String(attrs.profondeur).replace(',', '.'));
    base.z_fe = isNum(base.z) && Number.isFinite(depth) ? base.z - depth : null;
    ['methode', 'longueur_m', 'largeur_m', 'orientation_deg'].forEach(k => { if (base[k] === undefined) base[k] = null; });
    ATTR_KEYS.forEach(k => { base[k] = attrs[k] === undefined || attrs[k] === '' ? null : attrs[k]; });
    base.photos = Array.isArray(base.photos) && base.photos.length ? base.photos.map(f => `photos/${f.file}`).join(';') : null;
    const st = base.stake;
    if (st) Object.assign(base, { implante: st.target, ecart_e: st.dE, ecart_n: st.dN, ecart_h: st.dH, ecart_v: st.dZ });
    else Object.assign(base, { implante: null, ecart_e: null, ecart_n: null, ecart_h: null, ecart_v: null });
    return base;
  }

  /** Lignes et surfaces du projet, avec leurs sommets enrichis et leurs mesures. */
  function shapesOf(project, points, sys) {
    const byId = new Map(points.map(p => [p.id, p]));
    return (project.shapes || []).map(s => {
      // Chemin tracé en marchant : sommets enregistrés avec la ligne (positions successives), pas des points du projet
      const pts = Array.isArray(s.track) && s.track.length
        ? s.track.map((v, i) => enrich({ id: `${s.id}_${i}`, name: '', kind: 'track', type_code: s.type_code, ...v }, sys))
        : s.vertices.map(id => byId.get(id)).filter(Boolean);
      const closed = s.kind === 'polygon';
      if (pts.length < (closed ? 3 : 2)) return null;
      const m = global.Projection.measureLine(pts, closed);
      const attrs = s.attrs || {};
      const out = {
        ...s, pts, closed, kind: closed ? 'surface' : 'ligne', sommets: pts.map(p => p.name).join(' '),
        longueur_m: closed ? null : m.length, surface_m2: m.area, perimetre_m: m.perimeter
      };
      ATTR_KEYS.forEach(k => { out[k] = attrs[k] === undefined || attrs[k] === '' ? null : attrs[k]; });
      return out;
    }).filter(Boolean);
  }

  function systemFor(project, kind) {
    const pts = project.points;
    const lat = pts.length ? pts.reduce((a, p) => a + p.lat, 0) / pts.length : 46.5;
    return global.Projection.system(kind || 'l93', lat);
  }

  /** Contours des tombes et emplacements (angles levés) : surfaces, avec les attributs du point. */
  function tombsOf(points, sys) {
    return points.filter(p => Array.isArray(p.cim_poly) && p.cim_poly.length >= 3).map(p => {
      const pts = p.cim_poly.map(([lat, lon], i) => enrich({ id: `${p.id}_${i}`, lat, lon, h_ellips: p.h_ellips, h_antenne: p.h_antenne, type_code: p.type_code }, sys));
      const m = global.Projection.measureLine(pts, true);
      const out = { ...p, pts, closed: true, tomb: true, kind: 'surface', sommets: '', surface_m2: m.area, perimetre_m: m.perimeter };
      return out;
    });
  }

  // Valeurs en texte traduites dans la langue de l'application (les noms de colonnes restent fixes)
  const TEXT_KEYS = ['type', 'fix', 'categorie', 'reseau', 'etat', 'materiau', 'methode', 'z_au', 'ref_alt', 'classe_a_indic',
    'cim_statut', 'cim_type', 'cim_duree', 'cim_etat'];
  const localize = o => {
    if (!global.I18N || global.I18N.lang === 'fr') return o;
    TEXT_KEYS.forEach(k => { if (typeof o[k] === 'string') o[k] = global.I18N.tr(o[k]); });
    return o;
  };

  const all = (project, opts) => {
    const sys = systemFor(project, opts && opts.crs);
    const points = project.points.map(p => enrich(p, sys));
    const tombs = tombsOf(points, sys);
    const cim = points.some(isCim);
    const shapes = [...shapesOf(project, points, sys), ...tombs];
    // L'export OpenStreetMap lit les valeurs françaises (matériau…) : pas de traduction pour lui
    if (!(opts && opts.raw)) { points.forEach(localize); shapes.forEach(localize); }
    return { sys, points, shapes, tombs, cim };
  };
  const colsFor = cim => (cim ? [...COLUMNS, ...CIM_KEYS] : COLUMNS);
  const shapeColsFor = cim => (cim ? [...SHAPE_COLUMNS, 'largeur_m', 'longueur_m', 'orientation_deg', ...CIM_KEYS] : SHAPE_COLUMNS);
  const measures = pts => pts.filter(p => p.kind !== 'track');
  const tracks = pts => pts.filter(p => p.kind === 'track');

  // ---------- CSV ----------
  function csvCell(v) {
    const s = isNum(v) ? (Number.isInteger(v) ? String(v) : v.toFixed(6)) : val(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function csv(project, opts) {
    const { sys, points, cim } = all(project, opts);
    const digits = sys.geographic ? 9 : 3;
    const cols = colsFor(cim);
    const cell = (p, k) => (k === 'lat' || k === 'lon' ? p[k].toFixed(9) : k === 'x' || k === 'y' ? p[k].toFixed(digits) : csvCell(p[k]));
    return [cols.join(','), ...points.map(p => cols.map(k => cell(p, k)).join(','))].join('\n') + '\n';
  }

  // ---------- GeoJSON ----------
  function geojson(project, opts) {
    const { points, shapes, cim } = all(project, { crs: (opts && opts.crs) || 'l93' });
    const COLS = colsFor(cim), SCOLS = shapeColsFor(cim);
    const pos = p => [p.lon, p.lat, isNum(p.h_ellips) ? p.h_ellips - (p.h_antenne || 0) : 0];
    const features = points.map(p => {
      const props = {};
      COLS.forEach(k => { if (k !== 'lat' && k !== 'lon') props[k] = p[k] ?? null; });
      props.color = p.color || null;
      props.project = project.name;
      return { type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: pos(p) } };
    });
    shapes.forEach(s => {
      const props = {};
      SCOLS.forEach(k => { props[k] = s[k] ?? null; });
      props.color = s.color || null;
      props.project = project.name;
      const ring = s.pts.map(pos);
      features.push({ type: 'Feature', properties: props,
        geometry: s.closed ? { type: 'Polygon', coordinates: [[...ring, ring[0]]] } : { type: 'LineString', coordinates: ring } });
    });
    return JSON.stringify({ type: 'FeatureCollection', name: project.name, features }, null, 2);
  }

  // ---------- GPX ----------
  function gpx(project, opts) {
    const { points, shapes } = all(project, opts);
    const wpts = measures(points).map(p => [
      `  <wpt lat="${p.lat.toFixed(9)}" lon="${p.lon.toFixed(9)}">`,
      isNum(p.z) ? `    <ele>${p.z.toFixed(3)}</ele>` : '',
      p.created ? `    <time>${new Date(p.created).toISOString()}</time>` : '',
      isNum(p.geoid_sep) ? `    <geoidheight>${p.geoid_sep.toFixed(3)}</geoidheight>` : '',
      `    <name>${xml(p.name)}</name>`,
      p.notes ? `    <cmt>${xml(p.notes)}</cmt>` : '',
      `    <desc>${xml(tt('{0}; fix {1}; {2} sat; précision H {3} m; ellipsoïdal {4} m; époques {5}', p.type, p.fix, p.sats ?? '?', val(p.h_acc, 3), val(p.h_ellips, 3), p.epochs ?? 1))}</desc>`,
      `    <type>${xml(p.type)}</type>`,
      p.fix_q ? '    <fix>3d</fix>' : '    <fix>none</fix>',
      isNum(p.sats) ? `    <sat>${Math.round(p.sats)}</sat>` : '',
      isNum(p.hdop) ? `    <hdop>${p.hdop.toFixed(2)}</hdop>` : '',
      isNum(p.vdop) ? `    <vdop>${p.vdop.toFixed(2)}</vdop>` : '',
      isNum(p.pdop) ? `    <pdop>${p.pdop.toFixed(2)}</pdop>` : '',
      '  </wpt>'
    ].filter(Boolean).join('\n'));
    const parts = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="RTK Terrain" xmlns="http://www.topografix.com/GPX/1/1">',
      `  <metadata><name>${xml(project.name)}</name></metadata>`,
      ...wpts
    ];
    const trk = tracks(points);
    if (trk.length) {
      parts.push('  <trk>', `    <name>${tt('Suivi temps réel')}</name>`, '    <trkseg>', ...trk.map(p => [
        `      <trkpt lat="${p.lat.toFixed(9)}" lon="${p.lon.toFixed(9)}">`,
        isNum(p.z) ? `        <ele>${p.z.toFixed(3)}</ele>` : '',
        p.created ? `        <time>${new Date(p.created).toISOString()}</time>` : '',
        p.fix_q ? '        <fix>3d</fix>' : '        <fix>none</fix>',
        isNum(p.sats) ? `        <sat>${Math.round(p.sats)}</sat>` : '',
        isNum(p.hdop) ? `        <hdop>${p.hdop.toFixed(2)}</hdop>` : '',
        '      </trkpt>'
      ].filter(Boolean).join('\n')), '    </trkseg>', '  </trk>');
    }
    shapes.forEach(s => {
      const list = s.closed ? [...s.pts, s.pts[0]] : s.pts;
      parts.push('  <rte>', `    <name>${xml(s.name)}</name>`, `    <type>${xml(s.type || s.kind)}</type>`,
        ...list.map(p => `    <rtept lat="${p.lat.toFixed(9)}" lon="${p.lon.toFixed(9)}">${isNum(p.z) ? `<ele>${p.z.toFixed(3)}</ele>` : ''}<name>${xml(p.name)}</name></rtept>`),
        '  </rte>');
    });
    parts.push('</gpx>', '');
    return parts.join('\n');
  }

  // ---------- KML (un dossier par catégorie, couleur du type conservée) ----------
  const kmlColor = hex => { const h = (hex || '#64748b').slice(1); return `ff${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`; };
  function kml(project, opts) {
    const { points, shapes, cim } = all(project, opts);
    const COLS = colsFor(cim), SCOLS = shapeColsFor(cim);
    const list = measures(points);
    const colors = [...new Set(list.map(p => p.color || '#64748b'))];
    const styles = colors.map(c => `    <Style id="c${c.slice(1)}"><IconStyle><color>${kmlColor(c)}</color><scale>0.9</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle></Style>`);
    const placemark = p => [
      '      <Placemark>',
      `        <name>${xml(p.name)}</name>`,
      `        <description>${xml(p.type)}${p.notes ? ` - ${xml(p.notes)}` : ''}</description>`,
      `        <styleUrl>#c${(p.color || '#64748b').slice(1)}</styleUrl>`,
      '        <ExtendedData>',
      ...COLS.filter(k => k !== 'name').map(k => `          <Data name="${k}"><value>${xml(val(p[k]))}</value></Data>`),
      '        </ExtendedData>',
      `        <Point><coordinates>${p.lon.toFixed(9)},${p.lat.toFixed(9)},${isNum(p.z) ? p.z.toFixed(3) : 0}</coordinates></Point>`,
      '      </Placemark>'
    ].join('\n');
    const folders = [...new Set(list.map(p => p.categorie || tt('Points')))].map(cat =>
      [`    <Folder><name>${xml(cat)}</name>`, ...list.filter(p => (p.categorie || tt('Points')) === cat).map(placemark), '    </Folder>'].join('\n'));
    const trk = tracks(points);
    if (trk.length) {
      folders.push(['    <Placemark>', `      <name>${tt('Suivi temps réel')}</name>`,
        '      <Style><LineStyle><color>ff3535e5</color><width>3</width></LineStyle></Style>',
        '      <LineString><tessellate>1</tessellate><coordinates>',
        trk.map(p => `${p.lon.toFixed(9)},${p.lat.toFixed(9)},${isNum(p.z) ? p.z.toFixed(3) : 0}`).join(' '),
        '      </coordinates></LineString>', '    </Placemark>'].join('\n'));
    }
    if (shapes.length) {
      const c = p => `${p.lon.toFixed(9)},${p.lat.toFixed(9)},${isNum(p.z) ? p.z.toFixed(3) : 0}`;
      folders.push(['    <Folder><name>Lignes et surfaces</name>', ...shapes.map(s => [
        '      <Placemark>', `        <name>${xml(s.name)}</name>`,
        `        <description>${xml(s.type || s.kind)}${s.surface_m2 ? ` - ${s.surface_m2.toFixed(2)} m²` : s.longueur_m ? ` - ${s.longueur_m.toFixed(2)} m` : ''}</description>`,
        `        <Style><LineStyle><color>${kmlColor(s.color)}</color><width>3</width></LineStyle><PolyStyle><color>55${kmlColor(s.color).slice(2)}</color></PolyStyle></Style>`,
        '        <ExtendedData>', ...SCOLS.filter(k => k !== 'name').map(k => `          <Data name="${k}"><value>${xml(val(s[k]))}</value></Data>`), '        </ExtendedData>',
        s.closed
          ? `        <Polygon><outerBoundaryIs><LinearRing><coordinates>${[...s.pts, s.pts[0]].map(c).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon>`
          : `        <LineString><tessellate>1</tessellate><coordinates>${s.pts.map(c).join(' ')}</coordinates></LineString>`,
        '      </Placemark>'].join('\n')), '    </Folder>'].join('\n'));
    }
    return ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2">', '  <Document>',
      `    <name>${xml(project.name)}</name>`, ...styles, ...folders, '  </Document>', '</kml>', ''].join('\n');
  }

  // ---------- DXF (R12, lisible par AutoCAD, Covadis, QGIS) : un calque par type ----------
  const ascii = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").replace(/[^\x20-\x7e]/g, '?');
  // Index de couleur AutoCAD par catégorie
  const ACI = { '#8b5a2b': 32, '#1d4ed8': 5, '#15803d': 3, '#dc2626': 1, '#b91c1c': 12, '#eab308': 2, '#e11d48': 240, '#7c3aed': 200, '#334155': 7, '#0e7490': 4, '#4d7c0f': 80, '#64748b': 8 };

  function dxf(project, opts) {
    // Un plan de CAO se dessine en mètres : jamais en degrés
    const { points, shapes } = all(project, { crs: opts && opts.crs === 'cc' ? 'cc' : 'l93' });
    const out = [];
    const g = (...pairs) => { for (let i = 0; i < pairs.length; i += 2) out.push(String(pairs[i]), String(pairs[i + 1])); };
    const layerOf = p => ascii(p.type_code || 'POINT').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 28);
    const layers = new Map();
    measures(points).forEach(p => {
      const color = ACI[p.color] || 7;
      layers.set(layerOf(p), color);
      layers.set(`${layerOf(p)}_TXT`, color);
    });
    if (tracks(points).length) layers.set('SUIVI', 1);
    const shapeLayer = s => (s.tomb ? `TOMBE_${ascii(s.cim_statut || 'NON_RENSEIGNE').toUpperCase().replace(/[^A-Z0-9_-]/g, '_')}` : `${s.closed ? 'SURF' : 'LIGNE'}_${layerOf(s)}`).slice(0, 31);
    shapes.forEach(s => layers.set(shapeLayer(s), ACI[s.color] || 7));
    g(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC');
    g(0, 'SECTION', 2, 'TABLES');
    g(0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, '0.0', 0, 'ENDTAB');
    g(0, 'TABLE', 2, 'LAYER', 70, layers.size);
    layers.forEach((color, name) => g(0, 'LAYER', 2, name, 70, 0, 62, color, 6, 'CONTINUOUS'));
    g(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
    const z = p => (isNum(p.z) ? p.z : 0).toFixed(3);
    measures(points).forEach(p => {
      const layer = layerOf(p), x = p.x.toFixed(3), y = p.y.toFixed(3);
      g(0, 'POINT', 8, layer, 10, x, 20, y, 30, z(p));
      g(0, 'CIRCLE', 8, layer, 10, x, 20, y, 30, z(p), 40, '0.15');
      g(0, 'TEXT', 8, `${layer}_TXT`, 10, (p.x + 0.22).toFixed(3), 20, (p.y + 0.08).toFixed(3), 30, z(p), 40, '0.25', 1, ascii(p.name));
      if (isNum(p.z)) g(0, 'TEXT', 8, `${layer}_TXT`, 10, (p.x + 0.22).toFixed(3), 20, (p.y - 0.28).toFixed(3), 30, z(p), 40, '0.18', 1, p.z.toFixed(2));
    });
    const trk = tracks(points);
    if (trk.length) {
      g(0, 'POLYLINE', 8, 'SUIVI', 66, 1, 70, 8, 10, '0.0', 20, '0.0', 30, '0.0');
      trk.forEach(p => g(0, 'VERTEX', 8, 'SUIVI', 10, p.x.toFixed(3), 20, p.y.toFixed(3), 30, z(p), 70, 32));
      g(0, 'SEQEND', 8, 'SUIVI');
    }
    shapes.forEach(s => {
      const layer = shapeLayer(s);
      g(0, 'POLYLINE', 8, layer, 66, 1, 70, s.closed ? 9 : 8, 10, '0.0', 20, '0.0', 30, '0.0');
      s.pts.forEach(p => g(0, 'VERTEX', 8, layer, 10, p.x.toFixed(3), 20, p.y.toFixed(3), 30, z(p), 70, 32));
      g(0, 'SEQEND', 8, layer);
    });
    g(0, 'ENDSEC', 0, 'EOF');
    return out.join('\r\n') + '\r\n';
  }

  // ---------- Shapefile (PointZ) dans une archive ZIP ----------
  const utf8 = new TextEncoder();
  // [nom (10 car. max), type, longueur, décimales, valeur]
  const DBF_FIELDS = [
    ['NUM', 'C', 40, 0, p => p.name], ['TYPE', 'C', 80, 0, p => p.type], ['CATEGORIE', 'C', 60, 0, p => p.categorie],
    ['CODE', 'C', 32, 0, p => p.type_code], ['RESEAU', 'C', 10, 0, p => p.reseau], ['NAT_PCRS', 'C', 4, 0, p => p.nature_pcrs],
    ['CL_PCRS', 'C', 4, 0, p => p.classe_pcrs], ['CLA_INDIC', 'C', 4, 0, p => p.classe_a_indic],
    ['X', 'N', 18, 9, p => p.x], ['Y', 'N', 18, 9, p => p.y], ['Z_IGN69', 'N', 12, 3, p => p.z_ign69], ['Z_AU', 'C', 8, 0, p => p.z_au], ['H_ANT', 'N', 8, 3, p => p.h_antenne], ['Z_ANT', 'N', 12, 3, p => p.z_antenne_ign69], ['REF_ALT', 'C', 20, 0, p => p.ref_alt], ['Z_MODULE', 'N', 12, 3, p => p.alt_msl], ['H_ELLIPS', 'N', 12, 3, p => p.h_ellips],
    ['PREC_H', 'N', 10, 3, p => p.h_acc], ['PREC_V', 'N', 10, 3, p => p.v_acc], ['FIX', 'C', 20, 0, p => p.fix],
    ['SATS', 'N', 4, 0, p => p.sats], ['HDOP', 'N', 7, 2, p => p.hdop], ['EPOQUES', 'N', 6, 0, p => p.epochs],
    ['DATE_MES', 'C', 24, 0, p => p.created], ['REMARQUE', 'C', 254, 0, p => p.notes]
  ];
  const ATTR_DBF = [
    ['ETAT', 'C', 20, 0, p => p.etat], ['MATERIAU', 'C', 30, 0, p => p.materiau], ['DIAMETRE', 'N', 10, 1, p => (p.diametre === null ? null : Number(p.diametre))],
    ['DIMENSION', 'C', 40, 0, p => p.dimension], ['PROFONDEUR', 'N', 10, 3, p => (p.profondeur === null ? null : Number(p.profondeur))],
    ['GESTION', 'C', 60, 0, p => p.proprietaire], ['ESSENCE', 'C', 60, 0, p => p.essence],
    ['HAUTEUR', 'N', 8, 2, p => (p.hauteur === null || p.hauteur === undefined ? null : Number(p.hauteur))],
    ['CIRCONF', 'N', 8, 0, p => (p.circonference === null || p.circonference === undefined ? null : Number(p.circonference))],
    ['HOUPPIER', 'N', 8, 2, p => (p.houppier === null || p.houppier === undefined ? null : Number(p.houppier))],
    ['ETAT_SANIT', 'C', 20, 0, p => p.etat_sanitaire]
  ];
  const POINT_DBF = [...DBF_FIELDS, ...ATTR_DBF, ['PHOTOS', 'C', 254, 0, p => p.photos], ['IMPLANTE', 'C', 40, 0, p => p.implante],
    ['ECART_H', 'N', 10, 3, p => p.ecart_h], ['ECART_V', 'N', 10, 3, p => p.ecart_v], ['Z_FE', 'N', 12, 3, p => p.z_fe],
    ['METHODE', 'C', 60, 0, p => p.methode], ['LONGUEUR', 'N', 10, 3, p => p.longueur_m], ['LARGEUR', 'N', 10, 3, p => p.largeur_m],
    ['ORIENT', 'N', 7, 2, p => p.orientation_deg]];
  const CIM_DBF = [
    ['CARRE', 'C', 20, 0, p => p.cim_carre], ['RANG', 'C', 20, 0, p => p.cim_rang], ['NUMERO', 'C', 20, 0, p => p.cim_num],
    ['OCCUPATION', 'C', 20, 0, p => p.cim_statut], ['SEPULTURE', 'C', 30, 0, p => p.cim_type], ['DUREE', 'C', 20, 0, p => p.cim_duree],
    ['ECHEANCE', 'C', 12, 0, p => p.cim_echeance], ['PLACES', 'N', 4, 0, p => (p.cim_places === null || p.cim_places === undefined ? null : Number(p.cim_places))],
    ['ETAT_SEP', 'C', 20, 0, p => p.cim_etat], ['CONCESSION', 'C', 40, 0, p => p.cim_concession]
  ];
  const TOMB_DBF = [
    ['NUM', 'C', 40, 0, s => s.name], ['TYPE', 'C', 80, 0, s => s.type], ['CODE', 'C', 32, 0, s => s.type_code],
    ...CIM_DBF, ['LARGEUR', 'N', 10, 3, s => s.largeur_m], ['LONGUEUR', 'N', 10, 3, s => s.longueur_m],
    ['SURFACE', 'N', 12, 3, s => s.surface_m2], ['ORIENT', 'N', 7, 2, s => s.orientation_deg], ['METHODE', 'C', 80, 0, s => s.methode],
    ['MATERIAU', 'C', 30, 0, s => s.materiau], ['PHOTOS', 'C', 254, 0, s => s.photos], ['DATE', 'C', 24, 0, s => s.created], ['REMARQUE', 'C', 254, 0, s => s.notes]
  ];
  const SHAPE_DBF = [
    ['NOM', 'C', 60, 0, s => s.name], ['TYPE', 'C', 80, 0, s => s.type], ['CATEGORIE', 'C', 60, 0, s => s.categorie],
    ['CODE', 'C', 32, 0, s => s.type_code], ['RESEAU', 'C', 10, 0, s => s.reseau], ['SOMMETS', 'C', 254, 0, s => s.sommets],
    ['LONGUEUR', 'N', 14, 3, s => s.longueur_m], ['SURFACE', 'N', 14, 3, s => s.surface_m2], ['PERIMETRE', 'N', 14, 3, s => s.perimetre_m],
    ...ATTR_DBF, ['DATE', 'C', 24, 0, s => s.created], ['REMARQUE', 'C', 254, 0, s => s.notes]
  ];

  function dbf(points, fields) {
    const DBF_FIELDS = fields || POINT_DBF;
    const recordLength = 1 + DBF_FIELDS.reduce((a, f) => a + f[2], 0);
    const headerLength = 32 + 32 * DBF_FIELDS.length + 1;
    const buf = new Uint8Array(headerLength + recordLength * points.length + 1);
    const view = new DataView(buf.buffer);
    const now = new Date();
    buf.set([3, now.getFullYear() - 1900, now.getMonth() + 1, now.getDate()], 0);
    view.setUint32(4, points.length, true);
    view.setUint16(8, headerLength, true);
    view.setUint16(10, recordLength, true);
    DBF_FIELDS.forEach(([name, type, len, dec], i) => {
      const o = 32 + 32 * i;
      buf.set(utf8.encode(name), o);
      buf[o + 11] = type.charCodeAt(0);
      buf[o + 16] = len;
      buf[o + 17] = dec;
    });
    buf[headerLength - 1] = 0x0d;
    let o = headerLength;
    points.forEach(p => {
      buf[o++] = 0x20;
      DBF_FIELDS.forEach(([, type, len, dec, get]) => {
        const v = get(p);
        let bytes;
        if (type === 'N') {
          let s = isNum(v) ? v.toFixed(dec) : '';
          if (s.length > len) s = s.slice(0, len);
          bytes = utf8.encode(s.padStart(len, ' '));
        } else {
          // Coupe sur une frontière de caractère UTF-8
          let s = String(v ?? '');
          while (utf8.encode(s).length > len) s = s.slice(0, -1);
          bytes = new Uint8Array(len).fill(0x20);
          bytes.set(utf8.encode(s));
        }
        buf.set(bytes, o);
        o += len;
      });
    });
    buf[o] = 0x1a;
    return buf;
  }

  function shapeFiles(points, fields) {
    const n = points.length;
    const zs = points.map(p => (isNum(p.z) ? p.z : 0));
    const range = values => [Math.min(...values), Math.max(...values)];
    const [xmin, xmax] = range(points.map(p => p.x));
    const [ymin, ymax] = range(points.map(p => p.y));
    const [zmin, zmax] = range(zs);
    const header = (buf, bytes) => {
      const v = new DataView(buf.buffer);
      v.setInt32(0, 9994);
      v.setInt32(24, bytes / 2);
      v.setInt32(28, 1000, true);
      v.setInt32(32, 11, true);
      [xmin, ymin, xmax, ymax, zmin, zmax, 0, 0].forEach((d, i) => v.setFloat64(36 + 8 * i, d, true));
      return v;
    };
    const shp = new Uint8Array(100 + 44 * n);
    const shx = new Uint8Array(100 + 8 * n);
    const a = header(shp, shp.length);
    const b = header(shx, shx.length);
    points.forEach((p, i) => {
      const o = 100 + 44 * i;
      a.setInt32(o, i + 1);
      a.setInt32(o + 4, 18);
      a.setInt32(o + 8, 11, true);
      [p.x, p.y, zs[i], 0].forEach((d, j) => a.setFloat64(o + 12 + 8 * j, d, true));
      b.setInt32(100 + 8 * i, o / 2);
      b.setInt32(104 + 8 * i, 18);
    });
    return { shp, shx, dbf: dbf(points, fields) };
  }

  /** Lignes (PolyLineZ, 13) ou surfaces (PolygonZ, 15) : une partie par objet. */
  function polyFiles(shapes, type, fields) {
    const parts = shapes.map(s => {
      let pts = s.pts.slice();
      if (type === 15) {
        // Anneau extérieur dans le sens horaire, fermé
        const area = pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + (p.x * q.y - q.x * p.y); }, 0);
        if (area > 0) pts.reverse();
        pts = [...pts, pts[0]];
      }
      return pts;
    });
    const zOf = p => (isNum(p.z) ? p.z : 0);
    const allPts = parts.flat();
    const range = values => [Math.min(...values), Math.max(...values)];
    const [xmin, xmax] = range(allPts.map(p => p.x)), [ymin, ymax] = range(allPts.map(p => p.y)), [zmin, zmax] = range(allPts.map(zOf));
    const sizes = parts.map(pts => 44 + 4 + 16 * pts.length + 16 + 8 * pts.length);
    const shp = new Uint8Array(100 + sizes.reduce((a, s) => a + 8 + s, 0));
    const shx = new Uint8Array(100 + 8 * parts.length);
    const header = (buf, bytes) => {
      const v = new DataView(buf.buffer);
      v.setInt32(0, 9994); v.setInt32(24, bytes / 2); v.setInt32(28, 1000, true); v.setInt32(32, type, true);
      [xmin, ymin, xmax, ymax, zmin, zmax, 0, 0].forEach((d, i) => v.setFloat64(36 + 8 * i, d, true));
      return v;
    };
    const a = header(shp, shp.length), b = header(shx, shx.length);
    let o = 100;
    parts.forEach((pts, i) => {
      b.setInt32(100 + 8 * i, o / 2); b.setInt32(104 + 8 * i, sizes[i] / 2);
      a.setInt32(o, i + 1); a.setInt32(o + 4, sizes[i] / 2);
      let c = o + 8;
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y), zs = pts.map(zOf);
      a.setInt32(c, type, true); c += 4;
      [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach(d => { a.setFloat64(c, d, true); c += 8; });
      a.setInt32(c, 1, true); a.setInt32(c + 4, pts.length, true); a.setInt32(c + 8, 0, true); c += 12;
      pts.forEach(p => { a.setFloat64(c, p.x, true); a.setFloat64(c + 8, p.y, true); c += 16; });
      a.setFloat64(c, Math.min(...zs), true); a.setFloat64(c + 8, Math.max(...zs), true); c += 16;
      zs.forEach(z => { a.setFloat64(c, z, true); c += 8; });
      o += 8 + sizes[i];
    });
    return { shp, shx, dbf: dbf(shapes, fields || SHAPE_DBF) };
  }

  const CRC_TABLE = Array.from({ length: 256 }, (_, i) => {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = data => {
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  /** Archive ZIP sans compression. */
  function zip(files) {
    const local = [], central = [];
    let offset = 0;
    files.forEach(([name, data]) => {
      const n = utf8.encode(name), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true); lh.setUint16(26, n.length, true);
      local.push(new Uint8Array(lh.buffer), n, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true); ch.setUint16(28, n.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), n);
      offset += 30 + n.length + data.length;
    });
    const size = central.reduce((a, p) => a + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true);
    const parts = [...local, ...central, new Uint8Array(end.buffer)];
    const result = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
    parts.reduce((o, p) => { result.set(p, o); return o + p.length; }, 0);
    return result;
  }

  function shapefileEntries(project, opts) {
    const { sys, points, shapes, tombs, cim } = all(project, opts);
    const base = ascii(project.name).replace(/[^A-Za-z0-9_-]+/g, '_') || 'projet';
    const files = [];
    const lines = shapes.filter(s => !s.closed), polys = shapes.filter(s => s.closed && !s.tomb);
    [['points', measures(points)], ['suivi', tracks(points)], ['lignes', lines, 13], ['surfaces', polys, 15], ['tombes', tombs, 15, TOMB_DBF]].forEach(([suffix, list, type, fields]) => {
      if (!list.length) return;
      const s = type ? polyFiles(list, type, fields) : shapeFiles(list, cim ? [...POINT_DBF, ...CIM_DBF] : POINT_DBF);
      const stem = `${base}_${suffix}`;
      files.push([`${stem}.shp`, s.shp], [`${stem}.shx`, s.shx], [`${stem}.dbf`, s.dbf],
        [`${stem}.prj`, utf8.encode(global.Projection.wkt(sys))], [`${stem}.cpg`, utf8.encode('UTF-8')]);
    });
    return files;
  }
  const shapefile = (project, opts) => zip(shapefileEntries(project, opts));

  // ---------- GML 3.2 (avec son schéma XSD), dans une archive ZIP ----------
  // Format d'échange général.
  const GML_NS = 'urn:rtkterrain:leve';
  // [élément, type XSD, valeur]
  const GML_FIELDS = [
    ['numero', 'string', p => p.name], ['type', 'string', p => p.type], ['categorie', 'string', p => p.categorie],
    ['code_type', 'string', p => p.type_code], ['reseau', 'string', p => p.reseau], ['nature_pcrs', 'string', p => p.nature_pcrs],
    ['classe_pcrs', 'string', p => p.classe_pcrs], ['classe_a_indic', 'string', p => p.classe_a_indic],
    ['x', 'double', p => p.x], ['y', 'double', p => p.y], ['z_ign69', 'double', p => p.z_ign69], ['z_au', 'string', p => p.z_au],
    ['h_antenne', 'double', p => p.h_antenne], ['z_antenne_ign69', 'double', p => p.z_antenne_ign69], ['ref_alt', 'string', p => p.ref_alt],
    ['alt_module', 'double', p => p.alt_msl], ['h_ellips', 'double', p => p.h_ellips], ['latitude', 'double', p => p.lat], ['longitude', 'double', p => p.lon],
    ['precision_h', 'double', p => p.h_acc], ['precision_v', 'double', p => p.v_acc], ['fix', 'string', p => p.fix], ['fix_q', 'int', p => p.fix_q],
    ['satellites', 'int', p => p.sats], ['hdop', 'double', p => p.hdop], ['pdop', 'double', p => p.pdop], ['vdop', 'double', p => p.vdop],
    ['age_correction', 'double', p => p.age_diff], ['station', 'string', p => p.station], ['epoques', 'int', p => p.epochs],
    ['date_mesure', 'dateTime', p => p.created], ['remarque', 'string', p => p.notes],
    ['etat', 'string', p => p.etat], ['materiau', 'string', p => p.materiau], ['diametre_mm', 'double', p => (p.diametre === null ? null : Number(p.diametre))],
    ['dimension', 'string', p => p.dimension], ['profondeur', 'double', p => (p.profondeur === null ? null : Number(p.profondeur))],
    ['gestionnaire', 'string', p => p.proprietaire], ['photos', 'string', p => p.photos], ['implante', 'string', p => p.implante],
    ['ecart_h', 'double', p => p.ecart_h], ['ecart_v', 'double', p => p.ecart_v], ['z_fil_eau', 'double', p => p.z_fe],
    ['methode', 'string', p => p.methode], ['longueur', 'double', p => p.longueur_m], ['largeur', 'double', p => p.largeur_m],
    ['orientation_deg', 'double', p => p.orientation_deg]
  ];
  const GML_SHAPE_FIELDS = [
    ['nom', 'string', s => s.name], ['type', 'string', s => s.type], ['categorie', 'string', s => s.categorie], ['code_type', 'string', s => s.type_code],
    ['reseau', 'string', s => s.reseau], ['sommets', 'string', s => s.sommets], ['longueur', 'double', s => s.longueur_m],
    ['surface', 'double', s => s.surface_m2], ['perimetre', 'double', s => s.perimetre_m], ['etat', 'string', s => s.etat],
    ['materiau', 'string', s => s.materiau], ['diametre_mm', 'double', s => (s.diametre === null ? null : Number(s.diametre))],
    ['dimension', 'string', s => s.dimension], ['profondeur', 'double', s => (s.profondeur === null ? null : Number(s.profondeur))],
    ['gestionnaire', 'string', s => s.proprietaire], ['date_creation', 'dateTime', s => s.created], ['remarque', 'string', s => s.notes]
  ];
  // Caractères interdits en XML supprimés avant échappement
  const xmlText = s => xml(String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, ''));

  function gmlSchema() {
    const element = ([name, type]) => `          <xs:element name="${name}" type="xs:${type}" minOccurs="0"/>`;
    const feature = (name, geometry, fields) => [
      `  <xs:element name="${name}" type="cm:${name}Type" substitutionGroup="gml:AbstractFeature"/>`,
      `  <xs:complexType name="${name}Type">`,
      '    <xs:complexContent>',
      '      <xs:extension base="gml:AbstractFeatureType">',
      '        <xs:sequence>',
      `          <xs:element name="geometrie" type="gml:${geometry}"/>`,
      ...fields.map(element),
      '        </xs:sequence>',
      '      </xs:extension>',
      '    </xs:complexContent>',
      '  </xs:complexType>'
    ].join('\n');
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:cm="${GML_NS}" targetNamespace="${GML_NS}" elementFormDefault="qualified" version="1.0">`,
      '  <xs:import namespace="http://www.opengis.net/gml/3.2" schemaLocation="http://schemas.opengis.net/gml/3.2.1/gml.xsd"/>',
      '  <xs:element name="FeatureCollection" type="cm:FeatureCollectionType" substitutionGroup="gml:AbstractGML"/>',
      '  <xs:complexType name="FeatureCollectionType">',
      '    <xs:complexContent>',
      '      <xs:extension base="gml:AbstractFeatureType">',
      '        <xs:sequence>',
      '          <xs:element name="featureMember" minOccurs="0" maxOccurs="unbounded">',
      '            <xs:complexType><xs:sequence><xs:element ref="gml:AbstractFeature"/></xs:sequence></xs:complexType>',
      '          </xs:element>',
      '        </xs:sequence>',
      '      </xs:extension>',
      '    </xs:complexContent>',
      '  </xs:complexType>',
      feature('PointLeve', 'PointPropertyType', GML_FIELDS),
      feature('Suivi', 'CurvePropertyType', [['nom', 'string'], ['nombre_positions', 'int']]),
      feature('LigneLevee', 'CurvePropertyType', GML_SHAPE_FIELDS),
      feature('SurfaceLevee', 'SurfacePropertyType', GML_SHAPE_FIELDS),
      '</xs:schema>', ''
    ].join('\n');
  }

  function gmlValues(fields, obj, out) {
    fields.forEach(([name, type, get]) => {
      let v = get(obj);
      if (v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v))) return;
      if (type === 'int') v = Math.round(v);
      else if (type === 'double') v = Number(Number(v).toFixed(name === 'latitude' || name === 'longitude' ? 9 : 4));
      out.push(`      <cm:${name}>${xmlText(v)}</cm:${name}>`);
    });
  }

  function gmlDocument(project, sys, points, schemaName, shapes) {
    const srs = `urn:ogc:def:crs:EPSG::${sys.epsg}`;
    const digits = sys.geographic ? 9 : 3;
    // En coordonnées géographiques, l'ordre officiel EPSG est latitude puis longitude
    const xy = p => (sys.geographic ? [p.lat.toFixed(9), p.lon.toFixed(9)] : [p.x.toFixed(digits), p.y.toFixed(digits)]);
    const list = measures(points), trk = tracks(points);
    const corner = pick => (sys.geographic
      ? [pick(...points.map(p => p.lat)), pick(...points.map(p => p.lon))]
      : [pick(...points.map(p => p.x)), pick(...points.map(p => p.y))]).map(v => v.toFixed(digits)).join(' ');
    const out = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<cm:FeatureCollection xmlns:cm="${GML_NS}" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="${GML_NS} ${schemaName}" gml:id="projet">`,
      `  <gml:description>${xmlText(project.name)}</gml:description>`,
      `  <gml:boundedBy><gml:Envelope srsName="${srs}" srsDimension="2"><gml:lowerCorner>${corner(Math.min)}</gml:lowerCorner><gml:upperCorner>${corner(Math.max)}</gml:upperCorner></gml:Envelope></gml:boundedBy>`
    ];
    list.forEach((p, i) => {
      const coords = [...xy(p), ...(isNum(p.z) ? [p.z.toFixed(3)] : [])];
      out.push('  <cm:featureMember>', `    <cm:PointLeve gml:id="point.${i + 1}">`,
        `      <cm:geometrie><gml:Point gml:id="point.geom.${i + 1}" srsName="${srs}" srsDimension="${coords.length}"><gml:pos>${coords.join(' ')}</gml:pos></gml:Point></cm:geometrie>`);
      gmlValues(GML_FIELDS, p, out);
      out.push('    </cm:PointLeve>', '  </cm:featureMember>');
    });
    if (trk.length > 1) {
      const dim = trk.every(p => isNum(p.z)) ? 3 : 2;
      const positions = trk.map(p => [...xy(p), ...(dim === 3 ? [p.z.toFixed(3)] : [])].join(' ')).join(' ');
      out.push('  <cm:featureMember>', '    <cm:Suivi gml:id="suivi.1">',
        `      <cm:geometrie><gml:LineString gml:id="suivi.geom.1" srsName="${srs}" srsDimension="${dim}"><gml:posList srsDimension="${dim}">${positions}</gml:posList></gml:LineString></cm:geometrie>`,
        `      <cm:nom>${xml(tt('Suivi temps réel'))}</cm:nom>`, `      <cm:nombre_positions>${trk.length}</cm:nombre_positions>`,
        '    </cm:Suivi>', '  </cm:featureMember>');
    }
    (shapes || []).forEach((s, i) => {
      const dim = s.pts.every(p => isNum(p.z)) ? 3 : 2;
      const list = s.closed ? [...s.pts, s.pts[0]] : s.pts;
      const positions = list.map(p => [...xy(p), ...(dim === 3 ? [p.z.toFixed(3)] : [])].join(' ')).join(' ');
      const id = `${s.closed ? 'surface' : 'ligne'}.${i + 1}`;
      const geom = s.closed
        ? `<gml:Polygon gml:id="${id}.geom" srsName="${srs}" srsDimension="${dim}"><gml:exterior><gml:LinearRing><gml:posList srsDimension="${dim}">${positions}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>`
        : `<gml:LineString gml:id="${id}.geom" srsName="${srs}" srsDimension="${dim}"><gml:posList srsDimension="${dim}">${positions}</gml:posList></gml:LineString>`;
      const el = s.closed ? 'SurfaceLevee' : 'LigneLevee';
      out.push('  <cm:featureMember>', `    <cm:${el} gml:id="${id}">`, `      <cm:geometrie>${geom}</cm:geometrie>`);
      gmlValues(GML_SHAPE_FIELDS, s, out);
      out.push(`    </cm:${el}>`, '  </cm:featureMember>');
    });
    out.push('</cm:FeatureCollection>', '');
    return out.join('\n');
  }

  function gml(project, opts) {
    const { sys, points, shapes } = all(project, opts);
    const base = ascii(project.name).replace(/[^A-Za-z0-9_-]+/g, '_') || 'projet';
    return zip([
      [`${base}.gml`, utf8.encode(gmlDocument(project, sys, points, `${base}.xsd`, shapes))],
      [`${base}.xsd`, utf8.encode(gmlSchema())]
    ]);
  }

  // ---------- OpenStreetMap (fichier .osm à ouvrir dans JOSM, vérifier puis envoyer) ----------
  // Étiquettes OSM par type de point. Un type absent (point topo, angle, axe…) n'a pas d'équivalent :
  // il n'est pas exporté seul, mais reste sommet des lignes et surfaces.
  const OSM_TAGS = {
    ASSA_TAMPON_EU: { man_made: 'manhole', manhole: 'sewer', substance: 'sewage' },
    ASSA_TAMPON_EP: { man_made: 'manhole', manhole: 'drain', substance: 'rainwater' },
    ASSA_REGARD_UN: { man_made: 'manhole', manhole: 'sewer', substance: 'sewage' },
    ASSA_AVALOIR: { man_made: 'manhole', manhole: 'drain', substance: 'rainwater' },
    ASSA_GRILLE: { man_made: 'manhole', manhole: 'drain', substance: 'rainwater' },
    ASSA_BRANCHEMENT: { man_made: 'manhole', manhole: 'sewer', substance: 'sewage' },
    AEP_BOUCHE_CLE: { pipeline: 'valve', substance: 'water' },
    AEP_VANNE: { pipeline: 'valve', substance: 'water' },
    AEP_REGARD: { man_made: 'manhole', manhole: 'water' },
    TEL_CHAMBRE: { man_made: 'manhole', manhole: 'telecom' },
    TEL_ARMOIRE: { man_made: 'street_cabinet', street_cabinet: 'telecom' },
    TEL_COFFRET: { man_made: 'street_cabinet', street_cabinet: 'telecom' },
    TEL_POTEAU: { man_made: 'utility_pole', utility: 'telecom' },
    ELEC_COFFRET: { man_made: 'street_cabinet', street_cabinet: 'power' },
    ELEC_ARMOIRE: { man_made: 'street_cabinet', street_cabinet: 'power' },
    ELEC_CHAMBRE: { man_made: 'manhole', manhole: 'power' },
    ELEC_POTEAU: { power: 'pole' },
    ELEC_TRANSFO: { power: 'substation', substation: 'minor_distribution' },
    ECL_CANDELABRE: { highway: 'street_lamp' },
    ECL_BORNE: { highway: 'street_lamp', lamp_mount: 'bollard' },
    ECL_ARMOIRE: { man_made: 'street_cabinet', street_cabinet: 'street_lighting' },
    ECL_FEU: { highway: 'traffic_signals' },
    GAZ_BOUCHE_CLE: { pipeline: 'valve', substance: 'gas' },
    GAZ_COFFRET: { man_made: 'street_cabinet', street_cabinet: 'gas' },
    GAZ_REGARD: { man_made: 'manhole', manhole: 'gas' },
    INCE_POTEAU: { emergency: 'fire_hydrant', 'fire_hydrant:type': 'pillar' },
    INCE_BOUCHE: { emergency: 'fire_hydrant', 'fire_hydrant:type': 'underground' },
    CHAU_REGARD: { man_made: 'manhole', manhole: 'heating' },
    TOPO_REPERE: { man_made: 'survey_point' },
    MOB_PANNEAU: { traffic_sign: 'yes', fixme: 'préciser le code du panneau, ex. FR:B14' },
    MOB_POTELET: { barrier: 'bollard' },
    MOB_BANC: { amenity: 'bench' },
    MOB_CORBEILLE: { amenity: 'waste_basket' },
    MOB_CONTENEUR: { amenity: 'recycling', recycling_type: 'container' },
    MOB_ABRIBUS: { amenity: 'shelter', shelter_type: 'public_transport' },
    MOB_BOITE_LETTRES: { amenity: 'post_box' },
    VEG_ARBRE: { natural: 'tree' },
    VEG_ARBRE_REMARQUABLE: { natural: 'tree', denotation: 'natural_monument' },
    VEG_JEUNE_ARBRE: { natural: 'tree' },
    VEG_ARBRE_MORT: { natural: 'tree', fixme: 'arbre mort ou dépérissant : vérifier avant envoi' },
    VEG_ARBUSTE: { natural: 'shrub' },
    VEG_SOUCHE: { natural: 'tree_stump' },
    VEG_JARDINIERE: { man_made: 'planter' },
    VEG_ARROSAGE: { pipeline: 'valve', substance: 'water', usage: 'irrigation' },
    VEG_COMPOST: { amenity: 'recycling', recycling_type: 'container', 'recycling:organic': 'yes' },
    // Catégories OpenStreetMap
    OSM_PASSAGE_PIETON: { highway: 'crossing' },
    OSM_ABAISSE: { barrier: 'kerb', kerb: 'lowered' },
    OSM_RALENTISSEUR: { traffic_calming: 'hump' },
    OSM_COUSSIN: { traffic_calming: 'cushion' },
    OSM_PLATEAU: { traffic_calming: 'table' },
    OSM_CHICANE: { traffic_calming: 'chicane' },
    OSM_STOP: { highway: 'stop' },
    OSM_CEDEZ: { highway: 'give_way' },
    OSM_GIRATOIRE: { highway: 'mini_roundabout' },
    OSM_RADAR: { highway: 'speed_camera' },
    OSM_PASSAGE_NIVEAU: { railway: 'level_crossing' },
    OSM_ARRET_BUS: { highway: 'bus_stop', public_transport: 'platform', bus: 'yes' },
    OSM_ARRET_TRAM: { railway: 'tram_stop', public_transport: 'stop_position', tram: 'yes' },
    OSM_TAXI: { amenity: 'taxi' },
    OSM_COVOITURAGE: { amenity: 'parking', carpool: 'designated' },
    OSM_PARKING_ENTREE: { amenity: 'parking_entrance' },
    OSM_PLACE_PMR: { amenity: 'parking_space', parking_space: 'disabled' },
    OSM_RECHARGE: { amenity: 'charging_station' },
    OSM_PARKING_VELO: { amenity: 'bicycle_parking' },
    OSM_PARKING_MOTO: { amenity: 'motorcycle_parking' },
    OSM_VELO_LOCATION: { amenity: 'bicycle_rental' },
    OSM_VELO_REPARATION: { amenity: 'bicycle_repair_station' },
    OSM_BARRIERE: { barrier: 'lift_gate' },
    OSM_PORTAIL: { barrier: 'gate' },
    OSM_PLOT: { barrier: 'block' },
    OSM_BORNE_KM: { highway: 'milestone' },
    OSM_DAE: { emergency: 'defibrillator' },
    OSM_TOILETTES: { amenity: 'toilets' },
    OSM_FONTAINE: { amenity: 'drinking_water' },
    OSM_ROBINET: { man_made: 'water_tap' },
    OSM_DOUCHE: { amenity: 'shower' },
    OSM_VERRE: { amenity: 'recycling', recycling_type: 'container', 'recycling:glass_bottles': 'yes' },
    OSM_VETEMENTS: { amenity: 'recycling', recycling_type: 'container', 'recycling:clothes': 'yes' },
    OSM_CANISAC: { amenity: 'waste_basket', waste: 'dog_excrement', vending: 'excrement_bags' },
    OSM_BOITE_LIVRES: { amenity: 'public_bookcase' },
    OSM_CONSIGNE: { amenity: 'parcel_locker' },
    OSM_DAB: { amenity: 'atm' },
    OSM_HORODATEUR: { amenity: 'vending_machine', vending: 'parking_tickets' },
    OSM_TELEPHONE: { amenity: 'telephone' },
    OSM_PANNEAU_INFO: { tourism: 'information', information: 'board' },
    OSM_PLAN: { tourism: 'information', information: 'map' },
    OSM_HORLOGE: { amenity: 'clock' },
    OSM_SIRENE: { emergency: 'siren' },
    OSM_RASSEMBLEMENT: { emergency: 'assembly_point' },
    OSM_CAMERA: { man_made: 'surveillance', 'surveillance:type': 'camera' },
    OSM_PIQUE_NIQUE: { leisure: 'picnic_table' },
    OSM_BARBECUE: { amenity: 'bbq' },
    OSM_ABRI: { amenity: 'shelter' },
    OSM_AIRE_JEUX: { leisure: 'playground' },
    OSM_FITNESS: { leisure: 'fitness_station' },
    OSM_PETANQUE: { leisure: 'pitch', sport: 'boules' },
    OSM_MULTISPORT: { leisure: 'pitch', sport: 'multi' },
    OSM_BASKET: { leisure: 'pitch', sport: 'basketball' },
    OSM_PING_PONG: { leisure: 'pitch', sport: 'table_tennis' },
    OSM_SKATE: { leisure: 'pitch', sport: 'skateboard' },
    OSM_POINT_VUE: { tourism: 'viewpoint' },
    OSM_RANDO: { tourism: 'information', information: 'guidepost' },
    OSM_CAMPING_CAR: { amenity: 'sanitary_dump_station' },
    OSM_SOURCE: { natural: 'spring' },
    OSM_SOURCE_CAPTEE: { natural: 'spring', man_made: 'spring_box' },
    OSM_GROTTE: { natural: 'cave_entrance' },
    OSM_HOTEL_INSECTES: { man_made: 'insect_hotel' },
    OSM_NICHOIR: { man_made: 'nesting_site' },
    OSM_RUCHE: { man_made: 'beehive' },
    OSM_CALVAIRE: { historic: 'wayside_cross' },
    OSM_ORATOIRE: { historic: 'wayside_shrine' },
    OSM_LIEU_CULTE: { amenity: 'place_of_worship' },
    OSM_MONUMENT: { historic: 'memorial' },
    OSM_MONUMENT_MORTS: { historic: 'memorial', memorial: 'war_memorial' },
    OSM_PLAQUE: { historic: 'memorial', memorial: 'plaque' },
    OSM_STATUE: { historic: 'memorial', memorial: 'statue' },
    OSM_OEUVRE: { tourism: 'artwork' },
    OSM_FONTAINE_DECO: { amenity: 'fountain' },
    OSM_LAVOIR: { amenity: 'lavoir' },
    OSM_PUITS: { man_made: 'water_well' },
    OSM_ABREUVOIR: { amenity: 'watering_place' },
    OSM_CADRAN: { amenity: 'clock', display: 'sundial' },
    OSM_BORNE_ANCIENNE: { historic: 'boundary_stone' },
    OSM_MINE_GALERIE: { man_made: 'adit', resource: 'yes', fixme: 'préciser resource=* (charbon : coal, fer : iron_ore…)' },
    OSM_MINE_PUITS: { man_made: 'mineshaft' },
    OSM_MINE_CHEVALEMENT: { man_made: 'mineshaft', headframe: 'yes' },
    OSM_MINE_TERRIL: { man_made: 'spoil_heap' },
    OSM_CARRIERE: { landuse: 'quarry' },
    OSM_AUTRE: {}
  };
  // Lignes (line) et surfaces (polygon) selon le type choisi au tracé
  const OSM_SHAPE_TAGS = {
    line: {
      TOPO_BORDURE: { barrier: 'kerb' }, TOPO_CLOTURE: { barrier: 'fence' }, TOPO_ANGLE_MUR: { barrier: 'wall' },
      VEG_HAIE: { barrier: 'hedge' }, VEG_ALIGNEMENT: { natural: 'tree_row' },
      OSM_SENTIER: { highway: 'path' }, OSM_CHEMIN_AGRI: { highway: 'track' }, OSM_CHEMIN_PIETON: { highway: 'footway' },
      OSM_TROTTOIR: { highway: 'footway', footway: 'sidewalk' }, OSM_ESCALIER: { highway: 'steps' },
      OSM_PISTE_CYCLABLE: { highway: 'cycleway' }, OSM_VOIE_VERTE: { highway: 'path', foot: 'designated', bicycle: 'designated', segregated: 'no' },
      OSM_RUE_PIETONNE: { highway: 'pedestrian' }, OSM_SERVICE: { highway: 'service' }, OSM_ALLEE_PARKING: { highway: 'service', service: 'parking_aisle' },
      OSM_RUE: { highway: 'residential' }, OSM_ROUTE: { highway: 'unclassified' },
      OSM_FOSSE: { waterway: 'ditch' }, OSM_RUISSEAU: { waterway: 'stream' }
    },
    polygon: {
      TOPO_ANGLE_BATI: { building: 'yes' }, TOPO_ANGLE_MUR: { building: 'yes' }, TOPO_CLOTURE: { barrier: 'fence' },
      VEG_HAIE: { barrier: 'hedge' }, VEG_ARBRE: { natural: 'wood' }, VEG_BOIS: { natural: 'wood' },
      VEG_ARBUSTE: { natural: 'scrub' }, VEG_BROUSSAILLES: { natural: 'scrub' }, VEG_MASSIF: { landuse: 'flowerbed' },
      VEG_PELOUSE: { landuse: 'grass' }, VEG_PRAIRIE: { landuse: 'meadow' }, VEG_VERGER: { landuse: 'orchard' },
      VEG_VIGNE: { landuse: 'vineyard' }, VEG_POTAGER: { landuse: 'allotments' }, VEG_ZONE_HUMIDE: { natural: 'wetland' },
      OSM_AIRE_JEUX: { leisure: 'playground' }, OSM_MULTISPORT: { leisure: 'pitch', sport: 'multi' },
      OSM_CARRIERE: { landuse: 'quarry' }, OSM_MINE_TERRIL: { man_made: 'spoil_heap' },
      OSM_PETANQUE: { leisure: 'pitch', sport: 'boules' }, OSM_SKATE: { leisure: 'pitch', sport: 'skateboard' }, ELEC_TRANSFO: { power: 'substation', substation: 'minor_distribution' }
    }
  };
  // Valeurs des attributs de chemin vers OSM
  const OSM_SURFACE = { 'Enrobé': 'asphalt', 'Béton': 'concrete', 'Pavés': 'sett', 'Dalles': 'paving_stones', 'Gravier': 'gravel', 'Gravillons compactés': 'compacted',
    'Terre': 'dirt', 'Herbe': 'grass', 'Sable': 'sand', 'Rocher': 'rock', 'Bois': 'wood', 'Non revêtu': 'unpaved' };
  const OSM_ACCESS = { 'Public': 'yes', 'Riverains': 'destination', 'Agricole ou forestier': 'agricultural;forestry', 'Privé': 'private', 'Interdit': 'no' };
  const OSM_SAC = { 'Randonnée facile': 'hiking', 'Montagne': 'mountain_hiking', 'Montagne exigeante': 'demanding_mountain_hiking', 'Alpine': 'alpine_hiking',
    'Alpine difficile': 'demanding_alpine_hiking', 'Alpine très difficile': 'difficult_alpine_hiking' };
  const OSM_MATERIAL = { 'Fonte': 'cast_iron', 'Béton': 'concrete', 'PVC': 'plastic', 'PEHD': 'plastic', 'Acier': 'steel', 'Bois': 'wood', 'Grès': 'stoneware' };

  /** « clé=valeur ; clé=valeur » (séparateurs ; , ou retour à la ligne) saisi par l'utilisateur. */
  function parseOsmTags(text) {
    return String(text || '').split(/[;\n]+|,(?=\s*[\w:]+\s*=)/).map(x => x.trim()).filter(Boolean).map(x => {
      const i = x.indexOf('=');
      return i > 0 ? [x.slice(0, i).trim(), x.slice(i + 1).trim()] : null;
    }).filter(kv => kv && /^[\w:.-]+$/.test(kv[0]) && kv[1]);
  }

  /** Étiquettes OSM d'un objet : celles du type, plus matériau, diamètre et gestionnaire s'ils sont remplis. */
  function osmTags(base, o, z) {
    const tags = { ...base };
    if (o.materiau && OSM_MATERIAL[o.materiau]) tags.material = OSM_MATERIAL[o.materiau];
    if (isNum(Number(o.diametre)) && Number(o.diametre) > 0) tags[tags.emergency === 'fire_hydrant' ? 'fire_hydrant:diameter' : 'diameter'] = String(Math.round(Number(o.diametre)));
    if (o.proprietaire) tags.operator = String(o.proprietaire);
    const num = v => Number(String(v ?? '').replace(',', '.'));
    if (o.essence) tags['species:fr'] = String(o.essence);
    if (num(o.hauteur) > 0) tags.height = String(num(o.hauteur));
    if (num(o.circonference) > 0) tags.circumference = (num(o.circonference) / 100).toFixed(2);
    if (num(o.houppier) > 0) tags.diameter_crown = String(num(o.houppier));
    if (o.voie_nom) tags.name = String(o.voie_nom);
    if (o.voie_surface && OSM_SURFACE[o.voie_surface]) tags.surface = OSM_SURFACE[o.voie_surface];
    if (num(o.voie_largeur) > 0) tags.width = String(num(o.voie_largeur));
    const grade = /^([1-5])/.exec(String(o.voie_tracktype || ''));
    if (grade && tags.highway === 'track') tags.tracktype = `grade${grade[1]}`;
    if (o.voie_acces) {
      const acc = OSM_ACCESS[o.voie_acces];
      if (acc === 'agricultural;forestry') { tags.motor_vehicle = 'agricultural;forestry'; } else if (acc) tags.access = acc;
    }
    if (o.voie_eclairage) tags.lit = o.voie_eclairage === 'Oui' ? 'yes' : 'no';
    if (o.voie_difficulte && OSM_SAC[o.voie_difficulte]) tags.sac_scale = OSM_SAC[o.voie_difficulte];
    parseOsmTags(o.osm_tag).forEach(([k, v]) => { tags[k] = v; });
    if (tags.man_made === 'survey_point' && isNum(z)) { tags.ele = z.toFixed(3); tags['ele:datum'] = 'NGF-IGN69'; }
    return tags;
  }

  /** Construit le fichier .osm et le bilan (objets exportés, points sans équivalent OSM). */
  function osmBuild(project, opts) {
    const { points, shapes } = all(project, { ...opts, raw: true });
    const meas = measures(points);
    const ids = new Map();
    let next = -1;
    const nodes = [];
    const nodeOf = (p, tags) => {
      if (ids.has(p.id)) { if (tags) nodes.find(n => n.id === ids.get(p.id)).tags = tags; return ids.get(p.id); }
      const id = next--;
      ids.set(p.id, id);
      nodes.push({ id, lat: p.lat, lon: p.lon, tags });
      return id;
    };
    let skippedShapes = 0;
    meas.forEach(p => {
      const base = OSM_TAGS[p.type_code] || (p.osm_tag ? {} : null);
      const tags = base && osmTags(base, p, p.z);
      if (tags && Object.keys(tags).length) nodeOf(p, tags);
    });
    const ways = [];
    shapes.filter(s => !s.tomb).forEach(s => {
      const base = (OSM_SHAPE_TAGS[s.closed ? 'polygon' : 'line'] || {})[s.type_code];
      if (!base) { skippedShapes++; return; }
      const refs = s.pts.map(p => nodeOf(p));
      if (s.closed) refs.push(refs[0]);
      ways.push({ id: next--, refs, tags: osmTags(base, s) });
    });
    const tagXml = (tags, ind) => Object.entries(tags || {}).map(([k, v]) => `${ind}<tag k="${xml(k)}" v="${xml(v)}"/>`);
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="RTK Terrain" upload="true">'];
    nodes.forEach(n => {
      const t = tagXml(n.tags, '    ');
      const head = `  <node id="${n.id}" action="modify" visible="true" lat="${n.lat.toFixed(7)}" lon="${n.lon.toFixed(7)}"`;
      out.push(t.length ? `${head}>\n${t.join('\n')}\n  </node>` : `${head}/>`);
    });
    ways.forEach(w => {
      out.push(`  <way id="${w.id}" action="modify" visible="true">`, ...w.refs.map(r => `    <nd ref="${r}"/>`), ...tagXml(w.tags, '    '), '  </way>');
    });
    out.push('</osm>', '');
    // Points sans équivalent OSM et qui ne sont pas non plus sommets d'un chemin ou d'une surface exportés
    const skippedPoints = meas.filter(p => !ids.has(p.id)).length;
    return { text: out.join('\n'), stats: { nodes: nodes.filter(n => n.tags).length, ways: ways.length, skippedPoints, skippedShapes } };
  }
  const osm = (project, opts) => osmBuild(project, opts).text;

  // ---------- ISOXML (ISO 11783-10, TASKDATA pour terminal agricole) ----------
  // Un parcellaire (PFD) par projet : surfaces en polygones (PLN), lignes en LineString (LSG), points en PNT.
  // Coordonnées WGS 84 en degrés décimaux, altitude ellipsoïdale au sol en millimètres.
  const ISO_PLN = { TOPO_ANGLE_BATI: 4, TOPO_ANGLE_MUR: 4, ELEC_TRANSFO: 4, VEG_ZONE_HUMIDE: 3, VEG_HAIE: 12, VEG_ALIGNEMENT: 12,
    VEG_BOIS: 6, VEG_ARBRE: 6, OSM_CARRIERE: 6, OSM_MINE_TERRIL: 6 };
  const ISO_LSG = { TOPO_CLOTURE: 7, TOPO_ANGLE_MUR: 7, VEG_HAIE: 7, OSM_FOSSE: 6, OSM_RUISSEAU: 6 };
  const ISO_PNT_OTHER = ['TOPO_POINT', 'TOPO_REPERE', 'TOPO_BORNE', 'DIV_AUTRE'];
  const ISO_PNT_ACCESS = ['OSM_PORTAIL', 'OSM_BARRIERE'];
  function isoxmlBuild(project, opts) {
    const { points, shapes } = all(project, { ...opts, raw: true });
    const des = t => xml(String(t || '').slice(0, 32));
    const coord = v => v.toFixed(9);
    const up = p => {
      const h = isNum(p.h_ellips) ? p.h_ellips - (isNum(p.h_antenne) ? p.h_antenne : 0) : null;
      return h === null ? '' : ` E="${Math.round(h * 1000)}"`;
    };
    let pntId = 0;
    const pnt = (p, type, name, ind) => {
      pntId++;
      const acc = isNum(p.h_acc) ? ` H="${p.h_acc.toFixed(3)}"` : '';
      const vacc = isNum(p.v_acc) ? ` I="${p.v_acc.toFixed(3)}"` : '';
      return `${ind}<PNT A="${type}"${name ? ` B="${des(name)}"` : ''} C="${coord(p.lat)}" D="${coord(p.lon)}"${up(p)} G="PNT${pntId}"${acc}${vacc}/>`;
    };
    const out = [];
    const meas = measures(points);
    meas.forEach(p => {
      const grp = (global.PointTypes.BUILTIN.find(t => t.code === p.type_code) || {}).group;
      const type = p.saisi || ISO_PNT_OTHER.includes(p.type_code) || grp === 'OSM_VOIE' ? 2 : ISO_PNT_ACCESS.includes(p.type_code) ? 3 : 5;
      out.push(pnt(p, type, `${p.name} ${p.type || ''}`.trim(), '    '));
    });
    let area = 0, plnId = 0, lsgId = 0, nPln = 0, nLsg = 0;
    const plns = [], lsgs = [];
    shapes.filter(s => !s.tomb).forEach(s => {
      const name = `${s.name} ${s.type || ''}`.trim();
      if (s.closed) {
        const type = ISO_PLN[s.type_code] || 1;
        const a = isNum(s.surface_m2) ? Math.round(s.surface_m2) : 0;
        if (type === 1) area += a;
        const ring = [...s.pts, s.pts[0]];
        plns.push(`    <PLN A="${type}" B="${des(name)}" C="${a}" E="PLN${++plnId}">`,
          `      <LSG A="1" F="LSG${++lsgId}">`, ...ring.map(p => pnt(p, 2, '', '        ')), '      </LSG>', '    </PLN>');
        nPln++;
      } else {
        const type = ISO_LSG[s.type_code] || 8;
        const w = Number(String((s.attrs && s.attrs.voie_largeur) ?? '').replace(',', '.'));
        const width = Number.isFinite(w) && w > 0 ? ` C="${Math.round(w * 1000)}"` : '';
        const len = isNum(s.longueur_m) ? ` D="${Math.round(s.longueur_m)}"` : '';
        lsgs.push(`    <LSG A="${type}" B="${des(name)}"${width}${len} F="LSG${++lsgId}">`, ...s.pts.map(p => pnt(p, 2, '', '      ')), '    </LSG>');
        nLsg++;
      }
    });
    const text = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<ISO11783_TaskData VersionMajor="4" VersionMinor="3" ManagementSoftwareManufacturer="RTK Terrain" DataTransferOrigin="1">',
      `  <PFD A="PFD1" C="${des(project.name || 'Parcelle')}" D="${area}">`,
      ...plns, ...lsgs, ...out,
      '  </PFD>',
      '</ISO11783_TaskData>', ''
    ].join('\n');
    return { text, stats: { points: meas.length, polygons: nPln, lines: nLsg } };
  }
  const isoxml = (project, opts) => zip([['TASKDATA/TASKDATA.XML', utf8.encode(isoxmlBuild(project, opts).text)]]);

  // « projected » : le format utilise le système de coordonnées choisi (ajouté au nom du fichier)
  const FORMATS = {
    shp: { ext: 'zip', mime: 'application/zip', build: shapefile, projected: true, label: 'Shapefile' },
    gml: { ext: 'gml.zip', mime: 'application/zip', build: gml, projected: true, label: 'GML' },
    dxf: { ext: 'dxf', mime: 'application/dxf', build: dxf, projected: true, metric: true, label: 'DXF' },
    csv: { ext: 'csv', mime: 'text/csv', build: csv, projected: true, label: 'CSV' },
    geojson: { ext: 'geojson', mime: 'application/geo+json', build: geojson, label: 'GeoJSON' },
    kml: { ext: 'kml', mime: 'application/vnd.google-earth.kml+xml', build: kml, label: 'KML' },
    gpx: { ext: 'gpx', mime: 'application/gpx+xml', build: gpx, label: 'GPX' },
    osm: { ext: 'osm', mime: 'application/xml', build: osm, label: 'OpenStreetMap (JOSM)' },
    isoxml: { ext: 'isoxml.zip', mime: 'application/zip', build: isoxml, label: 'ISOXML' }
  };

  /** Dossier complet pour QGIS : Shapefile, GeoJSON, CSV, DXF, GML et photos (chemins relatifs de la colonne « photos »). */
  function complete(project, opts, photos) {
    const base = ascii(project.name).replace(/[^A-Za-z0-9_-]+/g, '_') || 'projet';
    const { sys, points, shapes } = all(project, opts);
    return zip([
      ...shapefileEntries(project, opts),
      [`${base}.geojson`, utf8.encode(geojson(project, opts))],
      [`${base}.csv`, utf8.encode(csv(project, opts))],
      [`${base}.dxf`, utf8.encode(dxf(project, opts))],
      [`${base}.gml`, utf8.encode(gmlDocument(project, sys, points, `${base}.xsd`, shapes))],
      [`${base}.xsd`, utf8.encode(gmlSchema())],
      ...(photos || []).map(([name, bytes]) => [`photos/${name}`, bytes])
    ]);
  }

  global.Exporters = { FORMATS, systemFor, complete, zip, osmBuild, isoxmlBuild, OSM_TAGS,shapesOf: (project, opts) => all(project, opts).shapes, enrichAll: (project, opts) => all(project, opts) };
})(window);
