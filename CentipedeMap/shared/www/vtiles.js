/* Tuiles vectorielles (Mapbox Vector Tile, .pbf) : décodage et dessin sur canvas, sans bibliothèque.
 * Les formes sont dessinées tuile par tuile ; les noms sur un calque à part, pour ne pas être coupés entre deux tuiles.
 * Styles prévus : OpenMapTiles, Shortbread, Plan IGN et cadastre (PCI, Etalab). Autres fichiers : une couleur par couche.
 * Format : https://github.com/mapbox/vector-tile-spec/tree/master/2.1 */
(function (global) {
  'use strict';

  /** Lecture des tuiles. Fonction autonome : elle est recopiée dans un fil séparé (Worker), l'écran reste fluide. */
  function core() {
  // ---------- Décodage ----------
  const utf8 = new TextDecoder('utf-8');
  /** Parcourt les champs d'un message protobuf : fn(numéro, valeur entière ou octets). */
  function fields(d, fn) {
    let i = 0;
    const vint = () => {
      let v = 0, m = 1, b;
      do { if (i >= d.length) throw new Error('tuile abîmée'); b = d[i++]; v += (b & 127) * m; m *= 128; } while (b > 127);
      return v;
    };
    while (i < d.length) {
      const t = vint(), w = t & 7;
      let v;
      if (w === 0) v = vint();
      else {
        const n = w === 2 ? vint() : w === 1 ? 8 : w === 5 ? 4 : -1;
        if (n < 0 || i + n > d.length) throw new Error('tuile abîmée');
        v = d.subarray(i, i += n);
      }
      fn(Math.floor(t / 8), v);
    }
  }
  function value(d) {
    let r = null;
    fields(d, (n, v) => {
      if (n === 1) r = utf8.decode(v);
      else if (n === 2 || n === 3) { const dv = new DataView(v.buffer, v.byteOffset, v.length); r = n === 2 ? dv.getFloat32(0, true) : dv.getFloat64(0, true); }
      else if (n === 6) r = v % 2 ? -(v + 1) / 2 : v / 2;
      else if (n === 7) r = !!v;
      else r = v;
    });
    return r;
  }
  /** Entiers d'un champ « packed ». */
  function ints(d) {
    const out = [];
    for (let i = 0; i < d.length;) {
      let v = 0, s = 0, b;
      do { b = d[i++]; v |= (b & 127) << s; s += 7; } while (b > 127 && s < 35);
      out.push(v >>> 0);
    }
    return out;
  }
  const zig = n => (n >>> 1) ^ -(n & 1);
  /** Géométrie : morceaux de coordonnées [x, y, x, y…] et emprise [x0, y0, x1, y1]. */
  function geometry(d, type) {
    const g = ints(d), parts = [], box = [Infinity, Infinity, -Infinity, -Infinity];
    let x = 0, y = 0, cur = null;
    for (let i = 0; i < g.length;) {
      const cmd = g[i] & 7, n = g[i++] >> 3;
      if (cmd === 7) { if (cur) cur.closed = true; continue; }
      for (let k = 0; k < n && i + 1 < g.length; k++) {
        x += zig(g[i++]); y += zig(g[i++]);
        if (cmd === 1 && (!cur || type !== 1)) parts.push(cur = []);
        if (!cur) continue;
        cur.push(x, y);
        if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y;
        if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y;
      }
    }
    return { parts, box };
  }
  async function unpack(d) {
    const kind = d[0] === 0x1F && d[1] === 0x8B ? 'gzip' : d[0] === 0x78 && ((d[0] << 8) | d[1]) % 31 === 0 ? 'deflate' : '';
    if (!kind) return d;
    if (typeof DecompressionStream === 'undefined') throw new Error('tuiles compressées : mets à jour « Android System WebView »');
    return new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer());
  }
  function rawLayers(d) {
    const out = [];
    fields(d, (n, v) => {
      if (n !== 3 || typeof v === 'number') return;
      const l = { name: '', version: 1, extent: 4096, keys: [], vals: [], feats: [] };
      fields(v, (k, b) => {
        if (k === 1) l.name = utf8.decode(b);
        else if (k === 2) l.feats.push(b);
        else if (k === 3) l.keys.push(utf8.decode(b));
        else if (k === 4) l.vals.push(b);
        else if (k === 5) l.extent = b || 4096;
        else if (k === 15) l.version = b;
      });
      if (l.name) out.push(l);
    });
    return out;
  }

  // ---------- Règles par format ----------
  const pick = (v, table) => { for (const [re, c] of table) if (re.test(v)) return c; return null; };
  const LAND = [
    [/wood|forest/, 'wood'], [/farmland|farmyard|farm/, 'farmland'], [/wetland|swamp|bog|marsh|mud/, 'wetland'], [/ice|glacier/, 'ice'], [/sand|beach|dune/, 'sand'], [/rock|scree|quarry/, 'rock'],
    [/scrub|heath/, 'scrub'], [/orchard|vineyard|plant_nursery/, 'orchard'], [/cemetery|grave/, 'cemetery'], [/pitch|playground|track|stadium|golf|sport/, 'sport'], [/park$|garden|village_green|recreation|allotment/, 'park'],
    [/grass|meadow/, 'grass'], [/industrial|railway|military|retail|commercial|landfill|garages/, 'industrial'], [/school|education|university|college|kindergarten|library/, 'school'], [/hospital/, 'health'], [/residential|suburb|quarter|neighbourhood/, 'residential']
  ];
  const ROAD = [[/motorway|trunk/, 'motorway'], [/primary/, 'primary'], [/secondary/, 'secondary'], [/tertiary/, 'tertiary'], [/minor|residential|unclassified|living|busway|raceway/, 'minor'],
    [/service/, 'service'], [/track/, 'track'], [/path|foot|cycle|steps|pedestrian|bridleway/, 'path'], [/rail|transit|tram|subway|funicular/, 'rail'], [/runway|taxiway/, 'runway'], [/ferry/, null]];
  const PLACES = { country: [4, 0, 16], state: [6, 1, 14], city: [5, 1, 16], town: [8, 2, 14], village: [11, 3, 12.5], suburb: [12, 4, 12], hamlet: [13, 5, 11.5], quarter: [13, 5, 11.5], neighbourhood: [14, 6, 11], neighborhood: [14, 6, 11], isolated_dwelling: [15, 7, 11], farm: [15, 7, 11], locality: [15, 7, 11], island: [12, 5, 11.5] };
  const place = p => {
    const s = PLACES[p('class') || p('kind')];
    return s && { text: p('name'), min: s[0], prio: s[1], size: s[2], bold: s[1] < 4 };
  };
  const BLUE = '#2b6d9c', BROWN = '#8a5a2b', GREY = '#5b6472';

  // Chaque couche connue donne { c: classe de dessin, t: texte à écrire }. p(clé) lit un attribut.
  const OMT = {
    water: () => ({ c: 'water' }),
    waterway: p => ({ c: /river|canal/.test(p('class')) ? 'river' : p('intermittent') ? 'streamTemp' : 'stream', t: { text: p('name'), min: 14, prio: 8, size: 11, color: BLUE, italic: true } }),
    landcover: p => ({ c: pick(`${p('class')}`, LAND) }),
    landuse: p => ({ c: pick(`${p('class')}`, LAND) }),
    park: () => ({}),
    boundary: p => ({ c: p('maritime') ? null : p('admin_level') <= 4 ? 'borderBig' : 'border' }),
    aeroway: (p, type) => ({ c: type === 3 ? 'apron' : 'runway' }),
    transportation: (p, type) => {
      const k = `${p('class')}`;
      if (type === 3) return { c: /rail/.test(k) ? null : 'plaza' };
      const c = pick(k, ROAD);
      return { c: c && p('brunnel') === 'tunnel' ? 'tunnel' : c };
    },
    transportation_name: p => (p('name')
      ? { t: { text: p('name'), min: /motorway|trunk|primary|secondary/.test(p('class')) ? 14 : 15, prio: 9, size: 11, color: GREY } }
      : { t: { text: p('ref'), min: 10, prio: 7, size: 10, shield: true } }),
    building: () => ({ c: 'building' }),
    water_name: p => ({ t: { text: p('name'), min: 12, prio: 5, size: 11.5, color: BLUE, italic: true } }),
    place: p => ({ t: place(p) }),
    housenumber: p => ({ t: { text: p('housenumber'), min: 18, prio: 12, size: 10, color: GREY } }),
    mountain_peak: p => ({ t: p('class') === 'peak' && { text: p('name') ? `${p('name')}${p('ele') ? ` (${p('ele')} m)` : ''}` : '', min: 13, prio: 6, size: 11, color: BROWN, dot: true } }),
    aerodrome_label: p => ({ t: { text: p('name'), min: 11, prio: 5, size: 11.5, color: '#6d5f96' } }),
    poi: p => ({ t: p('rank') <= 12 && { text: p('name'), min: 17, prio: 10, size: 10.5, color: '#7a4b1e', dot: true } })
  };
  const SHORTBREAD = {
    ocean: () => ({ c: 'water' }), water_polygons: () => ({ c: 'water' }),
    water_lines: p => ({ c: /river|canal/.test(p('kind')) ? 'river' : 'stream' }),
    water_polygons_labels: p => ({ t: { text: p('name'), min: 12, prio: 5, size: 11.5, color: BLUE, italic: true } }),
    water_lines_labels: p => ({ t: { text: p('name'), min: 13, prio: 8, size: 11, color: BLUE, italic: true } }),
    land: p => ({ c: pick(`${p('kind')}`, LAND) }), sites: p => ({ c: pick(`${p('kind')}`, LAND) }),
    boundaries: p => ({ c: p('maritime') ? null : p('admin_level') <= 4 ? 'borderBig' : 'border' }),
    buildings: () => ({ c: 'building' }), street_polygons: () => ({ c: 'plaza' }), bridges: () => ({ c: 'plaza' }), pier_polygons: () => ({ c: 'plaza' }),
    streets: p => { const c = p('rail') ? 'rail' : pick(`${p('kind')}`, ROAD); return { c: c && p('tunnel') ? 'tunnel' : c }; },
    street_labels: p => (p('name') ? { t: { text: p('name'), min: 15, prio: 9, size: 11, color: GREY } } : { t: { text: p('ref'), min: 12, prio: 7, size: 10, shield: true } }),
    place_labels: p => ({ t: place(p) }),
    addresses: p => ({ t: { text: p('housenumber') || p('housename'), min: 18, prio: 12, size: 10, color: GREY } }),
    pois: p => ({ t: { text: p('name'), min: 17, prio: 10, size: 10.5, color: '#7a4b1e', dot: true } }),
    streets_polygons_labels: () => ({}), streets_labels_points: () => ({}), boundary_labels: () => ({}), public_transport: () => ({}), ferries: () => ({}), dam_lines: () => ({ c: 'wall' }), dam_polygons: () => ({ c: 'plaza' }), pier_lines: () => ({ c: 'wall' }), aerialways: () => ({ c: 'power' })
  };
  const IGN_ROAD = [[/^AUTOROU/, 'motorway'], [/^PRINCIPALE/, 'primary'], [/^REGIONALE/, 'secondary'], [/^NON_REVETUE/, 'track'], [/^NON_CLASSEE/, 'service'], [/./, 'minor']];
  const ignRoad = p => { const s = `${p('symbo')}`; return { c: /_SOU$/.test(s) ? 'tunnel' : pick(s.replace(/^BRET_/, ''), IGN_ROAD) }; };
  const ignPath = p => ({ c: /_SOU$/.test(p('symbo')) ? 'tunnel' : /^CHEMIN/.test(p('symbo')) ? 'track' : 'path' });
  const ignText = (min, prio, size, more) => p => ({ t: { text: p('texte'), min, prio, size, ...more } });
  const ignPlace = p => {
    const k = `${p('txt_typo')}`, big = k.match(/COMMUNE_(\d)/);
    if (/CHEF_LIEU|PREFECTURE/.test(k)) return { t: { text: p('texte'), min: 8, prio: 1, size: 14, bold: true } };
    if (big) return { t: { text: p('texte'), min: 7 + Number(big[1]), prio: 2 + Number(big[1]) / 10, size: 15 - Number(big[1]) / 2, bold: true } };
    return { t: { text: p('texte'), min: /HAMEAU/.test(k) ? 13 : 14, prio: 6, size: 11 } };
  };
  const IGN = {
    fond_opaque: () => ({}),
    ocs_vegetation_surf: p => ({ c: /LANDE/.test(p('symbo')) ? 'scrub' : /VIGNE|VERGER/.test(p('symbo')) ? 'orchard' : 'wood' }),
    ocs_nature_sol_surf: p => ({ c: pick(`${p('symbo')}`, [[/HUMIDE|MARAIS/, 'wetland'], [/SABLE/, 'sand'], [/GLACIER/, 'ice'], [/ROCHE|EBOULIS/, 'rock']]) }),
    hydro_surf: () => ({ c: 'water' }),
    hydro_reseau: p => ({ c: /TEMP/.test(p('symbo')) ? 'streamTemp' : /LAR|MOY/.test(p('symbo')) ? 'river' : 'stream' }),
    bati_zone_surf: p => ({ c: /INDUS/.test(p('symbo')) ? 'industrial' : 'residential' }),
    bati_surf: p => ({ c: pick(`${p('symbo')}`, [[/CIMETIERE/, 'cemetery'], [/TENNIS|FOOT|SPORT_SURF|SPORT_INDIF|PISTE_(SPORT|HERBE)/, 'sport'], [/POSTE_ELEC/, 'industrial'], [/NATATION/, 'water'], [/./, 'building']]) }),
    bati_lin: p => ({ c: pick(`${p('symbo')}`, [[/ELECTRIQUE/, 'power'], [/PISTE/, 'runway'], [/./, 'wall']]) }),
    bati_zai: () => ({}), bati_ponc: () => ({}), hydro_ponc: () => ({}), routier_ponc: () => ({}), hydro_reseau_sou: () => ({}), routier_liaison: () => ({}),
    oro_courbe: p => ({ c: /MAITRESSE/.test(p('symbo')) ? 'contourM' : 'contour' }),
    oro_lin: () => ({ c: 'wall' }), oro_ponc: ignText(15, 11, 10, { color: BROWN, dot: true }),
    limite_lin: p => ({ c: /COMMUNE/.test(p('symbo')) ? 'border' : 'borderBig' }),
    routier_route: ignRoad, routier_route_sup: ignRoad, routier_route_sou: ignRoad, routier_chemin: ignPath, routier_chemin_sup: ignPath, routier_chemin_sou: ignPath, routier_surf: () => ({ c: 'plaza' }),
    ferre: () => ({ c: 'rail' }), ferre_sup: () => ({ c: 'rail' }), ferre_sou: () => ({ c: 'tunnel' }),
    toponyme_localite_ponc: ignPlace,
    toponyme_hydro_lin: ignText(13, 8, 11, { color: BLUE, italic: true }), toponyme_hydro_ponc: ignText(13, 7, 11, { color: BLUE, italic: true }),
    toponyme_oro_ponc: p => ({ t: { text: p('texte'), min: /COURBE/.test(p('txt_typo')) ? 14 : 12, prio: /COURBE/.test(p('txt_typo')) ? 11 : 6, size: /COURBE/.test(p('txt_typo')) ? 9.5 : 11, color: BROWN } }),
    toponyme_oro_lin: ignText(11, 5, 12, { color: BROWN }), toponyme_ocs_lin: ignText(12, 6, 11.5, { color: '#3f7a3a', italic: true }), toponyme_ocs_ponc: ignText(16, 9, 10.5, { italic: true, color: GREY }),
    toponyme_bati_ponc: ignText(16, 9, 10.5, { color: '#7a4b1e' }),
    toponyme_routier_numero_lin: ignText(11, 7, 10, { shield: true }),
    toponyme_routier_odonyme_lin: p => ({ t: { text: p('nom_desabrege') || p('nom_gauche'), min: 16, prio: 9, size: 10.5, color: GREY } })
  };
  const num = v => `${v ?? ''}`.replace(/^0+(?=\d)/, '');
  const PARCEL = p => ({ c: 'parcel', t: { text: num(p('numero')), min: 17, prio: 9, size: 10.5, color: '#9a3412' } });
  const CADASTRE = {
    parcelle: PARCEL, parcelles: PARCEL, batiment: () => ({ c: 'parcelB' }), batiments: () => ({ c: 'parcelB' }),
    section: p => ({ c: 'section', t: { text: p('section') || p('code'), min: 13, prio: 4, size: 14, bold: true, color: '#9a3412' } }), feuille: p => ({ c: 'section', t: { text: p('section'), min: 13, prio: 4, size: 14, bold: true, color: '#9a3412' } }),
    commune: () => ({ c: 'border' }), communes: () => ({ c: 'border' }), localisant: () => ({}), feuilles: () => ({ c: 'section' }),
    lieux_dits: p => ({ t: { text: p('nom'), min: 14, prio: 7, size: 11, italic: true } }), subdivisions_fiscales: () => ({}), subdivision_fiscale: () => ({}), borne_limite_propriete: () => ({ c: 'bornes' })
  };
  CADASTRE.sections = CADASTRE.section;
  const SCHEMAS = { omt: OMT, shortbread: SHORTBREAD, ign: IGN, cadastre: CADASTRE };
  const BACKGROUND = { omt: '#f8f5ee', shortbread: '#f8f5ee', ign: '#fbf8f0' };   // cartes complètes ; les autres restent transparentes
  /** Reconnaît le format d'après les noms de couches. */
  function schemaOf(names) {
    const has = (...l) => l.filter(n => names.includes(n)).length;
    if (has('fond_opaque', 'routier_route', 'oro_courbe', 'bati_surf', 'ocs_vegetation_surf') >= 2) return 'ign';
    if (has('transportation', 'landcover', 'waterway', 'transportation_name', 'water_name', 'landuse') >= 2) return 'omt';
    if (has('streets', 'street_labels', 'place_labels', 'water_polygons', 'water_lines', 'land') >= 2) return 'shortbread';
    if (has('parcelle', 'parcelles', 'feuille', 'feuilles', 'lieux_dits', 'subdivisions_fiscales') >= 1) return 'cadastre';
    return 'libre';
  }
  const NAME_KEYS = /^(name|nom|label|libelle|libellé|texte|text|titre|title|numero|numéro|num|ref|id_parcelle)$/i;
  const free = name => (p, type, keys) => {
    const k = keys.find(q => NAME_KEYS.test(q) && p(q) !== null && p(q) !== '');
    return { c: name, t: k && { text: p(k), min: type === 1 ? 12 : 14, prio: 5, size: 11.5, below: type === 1 } };
  };

  // ---------- Tuile prête à dessiner ----------
  /** { groups: { classe: Int32Array }, labels, bg }.
   * Une forme : [longueur totale, type, contours à traiter un par un, étendue, x0, y0, x1, y1, puis pour chaque morceau : nombre, x, y, x, y…] */
  async function parse(bytes, schema) {
    const out = { groups: {}, labels: [], bg: BACKGROUND[schema] || null }, lists = new Map();
    const rules = SCHEMAS[schema] || {};
    for (const l of rawLayers(await unpack(bytes))) {
      const rule = rules[l.name] || (BACKGROUND[schema] ? null : free(l.name));
      if (!rule) continue;
      const vals = new Array(l.vals.length), ext = l.extent;
      const val = i => (vals[i] === undefined ? (vals[i] = l.vals[i] ? value(l.vals[i]) : null) : vals[i]);
      for (const raw of l.feats) {
        let type = 0, tags = [], geom = null;
        fields(raw, (n, v) => { if (n === 2) tags = ints(v); else if (n === 3) type = v; else if (n === 4) geom = v; });
        if (!geom || type < 1 || type > 3) continue;
        const p = key => { for (let i = 0; i < tags.length; i += 2) if (l.keys[tags[i]] === key) return val(tags[i + 1]); return null; };
        const r = rule(p, type, l.keys);
        const t = r.t && r.t.text !== null && r.t.text !== undefined && `${r.t.text}`.trim() ? r.t : null;
        if (!r.c && !t) continue;
        const g = geometry(geom, type);
        if (!g.parts.length) continue;
        if (r.c) {
          if (!lists.has(r.c)) lists.set(r.c, []);
          lists.get(r.c).push([type, l.version < 2 ? 1 : 0, ext, g]);
        }
        if (t) label(out.labels, t, type, g, ext);
      }
    }
    lists.forEach((feats, c) => {
      const size = ([, , , g]) => g.parts.reduce((n, q) => n + 1 + q.length, 8);
      const a = new Int32Array(feats.reduce((n, f) => n + size(f), 0));
      let i = 0;
      for (const f of feats) {
        const [type, even, ext, g] = f;
        a.set([size(f), type, even, ext, ...g.box], i);
        i += 8;
        for (const q of g.parts) { a[i++] = q.length; a.set(q, i); i += q.length; }
      }
      out.groups[c] = a;
    });
    return out;
  }
  function label(list, t, type, g, ext) {
    const base = { ...t, text: `${t.text}`.trim() };
    if (type === 2) {
      // Nom écrit le long du plus grand morceau
      const len = q => { let s = 0; for (let i = 2; i < q.length; i += 2) s += Math.hypot(q[i] - q[i - 2], q[i + 1] - q[i - 1]); return s; };
      const best = g.parts.reduce((a, q) => { const n = len(q); return n > a.n ? { q, n } : a; }, { n: 0 });
      if (best.q) list.push({ ...base, line: best.q.map(v => v / ext), len: best.n / ext });
      return;
    }
    const pts = type === 1 ? g.parts[0] : [(g.box[0] + g.box[2]) / 2, (g.box[1] + g.box[3]) / 2];
    for (let i = 0; i < pts.length; i += 2) {
      // Un point de la marge appartient à la tuile voisine
      if (type === 1 && (pts[i] < 0 || pts[i + 1] < 0 || pts[i] >= ext || pts[i + 1] >= ext)) continue;
      list.push({ ...base, x: pts[i] / ext, y: pts[i + 1] / ext, area: type === 3 ? Math.min(g.box[2] - g.box[0], g.box[3] - g.box[1]) / ext : 0 });
    }
  }

  // ---------- Styles ----------
  /** Valeur selon le zoom, entre des paliers [zoom, valeur]. */
  const at = (z, stops) => {
    if (z <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      const [z1, v1] = stops[i], [z0, v0] = stops[i - 1];
      if (z <= z1) return v0 + (v1 - v0) * (z - z0) / (z1 - z0);
    }
    return stops[stops.length - 1][1];
  };
  const road = (fill, edge, min, stops) => ({ stroke: fill, casing: edge, min, width: stops });
  // Ordre du tableau = ordre de dessin, du dessous au dessus
  const STYLES = {
    residential: { fill: '#ece9e4' }, industrial: { fill: '#e6e1e6' }, school: { fill: '#f3ecd8' }, health: { fill: '#f6e3e1' },
    farmland: { fill: '#f1eedb' }, grass: { fill: '#dcebc8' }, scrub: { fill: '#d3e0b5' }, orchard: { fill: '#d5e6b9' }, wood: { fill: '#bcd9a7' },
    wetland: { fill: '#d4e6da' }, sand: { fill: '#f3e7bf' }, rock: { fill: '#e2ddd6' }, ice: { fill: '#eef6fa' },
    cemetery: { fill: '#cfdcc6' }, sport: { fill: '#c3e2c5' }, park: { fill: '#d3eac4' },
    contour: { stroke: '#d9b48f', width: [[12, 0.4], [18, 0.8]], min: 12 }, contourM: { stroke: '#c99868', width: [[10, 0.5], [18, 1.3]], min: 10 },
    stream: { stroke: '#8dbfe0', width: [[9, 0.5], [13, 1], [18, 3]], min: 9 }, streamTemp: { stroke: '#8dbfe0', width: [[12, 0.7], [18, 2]], dash: [5, 3], min: 12 },
    river: { stroke: '#8dbfe0', width: [[6, 0.6], [12, 2], [18, 7]] }, water: { fill: '#a9d3ec', stroke: '#8dbfe0', width: [[13, 0], [14, 0.6]] },
    apron: { fill: '#e3e1e8' }, runway: { stroke: '#cfccd8', width: [[10, 1], [14, 8], [18, 40]], min: 10 },
    plaza: { fill: '#f7f5f1', stroke: '#dcd7cf', width: [[14, 0.5], [18, 1]], min: 13 },
    building: { fill: '#d9cfc4', stroke: '#b9ac9d', width: [[14, 0.4], [18, 1]], min: 13 }, wall: { stroke: '#a59a8d', width: [[14, 0.5], [18, 1.2]], min: 15 },
    tunnel: { stroke: '#c9c4bd', width: [[10, 1], [18, 6]], dash: [6, 4], min: 10 },
    path: { stroke: '#a9845c', width: [[13, 0.7], [18, 2]], dash: [4, 3], min: 13 }, track: { stroke: '#a9845c', width: [[12, 0.6], [15, 1.3], [18, 3]], dash: [9, 3], min: 12 },
    service: road('#ffffff', '#cfc8bf', 13, [[13, 0.8], [15, 2], [18, 7], [20, 16]]),
    minor: road('#ffffff', '#c4bcb2', 12, [[12, 0.8], [14, 2.2], [16, 5], [18, 12], [20, 28]]),
    tertiary: road('#fff6c9', '#c8b98a', 10, [[10, 0.8], [13, 2.4], [16, 7], [18, 14], [20, 32]]),
    secondary: road('#fde99a', '#cfae5c', 9, [[9, 0.8], [13, 3], [16, 8], [18, 16], [20, 36]]),
    primary: road('#fbcf7c', '#cf9a45', 7, [[7, 0.8], [12, 3], [16, 9], [18, 18], [20, 40]]),
    motorway: road('#f3a36b', '#c8713a', 5, [[5, 0.8], [11, 3], [16, 11], [18, 20], [20, 44]]),
    rail: { stroke: '#8b8b93', width: [[9, 0.7], [14, 1.6], [18, 4]], min: 9, over: { stroke: '#ffffff', ratio: 0.5, dash: [7, 7], min: 14 } },
    power: { stroke: '#9a93b5', width: [[13, 0.5], [18, 1]], min: 13 },
    border: { stroke: '#a77fb0', width: [[4, 0.8], [12, 1.4], [18, 2.2]], dash: [8, 3, 2, 3] },
    borderBig: { stroke: '#8d5f99', width: [[3, 1], [12, 2.2], [18, 3]], dash: [10, 4, 2, 4] },
    parcelB: { fill: 'rgba(214,140,60,.45)', stroke: '#b0611c', width: [[15, 0.6], [19, 1.4]], min: 14 },
    parcel: { stroke: '#c2410c', width: [[14, 0.4], [17, 1], [20, 1.8]], min: 14 },
    section: { stroke: '#9a3412', width: [[12, 1], [18, 2.6]], dash: [12, 4], min: 11 }
  };
  const ORDER = Object.keys(STYLES);
  const PALETTE = ['#2563eb', '#db2777', '#16a34a', '#ea580c', '#7c3aed', '#0891b2', '#b45309', '#4d7c0f', '#be123c', '#0f766e'];
  const hash = s => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
  /** Style d'une couche inconnue : une couleur fixe d'après son nom. */
  function styleOf(cls) {
    if (STYLES[cls]) return STYLES[cls];
    const c = PALETTE[hash(cls) % PALETTE.length];
    return { fill: c + '1f', stroke: c, width: [[8, 1], [14, 1.8], [18, 3]], dot: c };
  }

  const rank = c => { const i = ORDER.indexOf(c); return i < 0 ? 1000 : i; };

  // ---------- Dessin ----------
  const BATCH = 400;
  /** Dessine une tuile. k : pixels par tuile source, ox / oy : décalage, size : côté du canvas en pixels d'écran. */
  function draw(ctx, tile, z, k, ox, oy, size, ratio) {
    if (tile.bg) { ctx.fillStyle = tile.bg; ctx.fillRect(0, 0, size * ratio, size * ratio); }
    ctx.lineJoin = 'round';
    // a : formes d'une classe, i : début de la forme
    const inside = (a, i, m) => {
      const s = k / a[i + 3];
      return a[i + 6] * s + ox >= -m && a[i + 7] * s + oy >= -m && a[i + 4] * s + ox <= size + m && a[i + 5] * s + oy <= size + m;
    };
    const path = (a, i) => {
      const s = k / a[i + 3] * ratio, dx = ox * ratio, dy = oy * ratio, end = i + a[i], close = a[i + 1] === 3;
      for (let p = i + 8; p < end;) {
        const stop = p + 1 + a[p];
        ctx.moveTo(a[p + 1] * s + dx, a[p + 2] * s + dy);
        for (p += 3; p < stop; p += 2) ctx.lineTo(a[p] * s + dx, a[p + 1] * s + dy);
        if (close) ctx.closePath();
      }
    };
    // Par petits paquets : un tracé unique avec tous les bâtiments d'une ville est très lent à remplir
    const batch = (a, keep, m, paint) => {
      let n = 0;
      ctx.beginPath();
      for (let i = 0; i < a.length; i += a[i]) {
        if (!keep(i) || !inside(a, i, m)) continue;
        path(a, i);
        n += a[i];
        if (n > BATCH) { paint(); ctx.beginPath(); n = 0; }
      }
      if (n) paint();
    };
    const line = (a, color, w, dash, cap) => {
      if (w <= 0) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = w * ratio;
      ctx.setLineDash(dash ? dash.map(v => v * ratio) : []);
      ctx.lineCap = cap;
      batch(a, i => a[i + 1] !== 1, w + 1, () => ctx.stroke());
    };
    const order = Object.keys(tile.groups).sort((a, b) => rank(a) - rank(b));
    const visible = order.map(c => [tile.groups[c], styleOf(c)]).filter(([, s]) => z >= (s.min || 0));
    const roads = visible.filter(([, s]) => s.casing);
    let cased = false;
    for (const [a, s] of visible) {
      if (s.casing && !cased) {
        // Bords de toutes les routes d'abord : les carrefours restent propres
        cased = true;
        if (z >= 12) for (const [f, r] of roads) { const w = at(z, r.width); line(f, r.casing, w + (z >= 15 ? 2 : 1.4), null, 'butt'); }
      }
      if (s.fill) {
        ctx.fillStyle = s.fill;
        batch(a, i => a[i + 1] === 3 && !a[i + 2], 1, () => ctx.fill('nonzero'));
        // Anciennes tuiles (version 1) : sens des contours non garanti, une forme à la fois
        for (let i = 0; i < a.length; i += a[i]) if (a[i + 1] === 3 && a[i + 2] && inside(a, i, 1)) { ctx.beginPath(); path(a, i); ctx.fill('evenodd'); }
      }
      if (s.stroke) {
        const w = at(z, s.width);
        line(a, s.stroke, w, s.dash, s.dash ? 'butt' : 'round');
        if (s.over && z >= s.over.min) line(a, s.over.stroke, w * s.over.ratio, s.over.dash, 'butt');
      }
      if (s.dot) {
        ctx.setLineDash([]);
        for (let i = 0; i < a.length; i += a[i]) {
          if (a[i + 1] !== 1) continue;
          for (let p = i + 9; p < i + a[i]; p += 2) {
            const x = a[p] / a[i + 3] * k + ox, y = a[p + 1] / a[i + 3] * k + oy;
            if (x < -6 || y < -6 || x > size + 6 || y > size + 6) continue;
            ctx.beginPath();
            ctx.arc(x * ratio, y * ratio, 4 * ratio, 0, 2 * Math.PI);
            ctx.fillStyle = s.dot; ctx.fill();
            ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * ratio; ctx.stroke();
          }
        }
      }
    }
  }

  // Tuiles décodées, gardées ici : l'écran ne reçoit que les noms et les images
  const tiles = new Map();
  const api = {
    schemaOf,
    names: async bytes => rawLayers(await unpack(bytes)).map(l => l.name),
    load(key, bytes, schema) {
      const p = parse(bytes, schema);
      tiles.set(key, p);
      p.catch(() => tiles.delete(key));
      return p.then(t => t.labels);
    },
    drop: key => tiles.delete(key),
    async draw(ctx, key, v) {
      const t = await tiles.get(key);
      if (t) draw(ctx, t, v.z, v.k, v.ox, v.oy, v.size, v.ratio);
    }
  };
  return api;
  }
  const local = core();

  // Décodage et dessin dans un fil séparé ; à défaut (refusé par le navigateur), sur place, une tuile à la fois
  let worker = null, tried = false, next = 0;
  const waiting = new Map();
  function start() {
    if (tried) return;
    tried = true;
    if (!global.Worker || !global.OffscreenCanvas || !global.ImageBitmapRenderingContext) return;
    try {
      const code = `const c = (${core})();
        onmessage = async ({ data: m }) => {
          try {
            if (m.op === 'drop') { c.drop(m.key); return; }
            if (m.op === 'load') { postMessage({ id: m.id, r: await c.load(m.key, m.bytes, m.schema) }); return; }
            const cv = new OffscreenCanvas(m.v.px, m.v.px);
            await c.draw(cv.getContext('2d'), m.key, m.v);
            const r = cv.transferToImageBitmap();
            postMessage({ id: m.id, r }, [r]);
          } catch (e) { postMessage({ id: m.id, error: e.message }); }
        };`;
      worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      worker.onmessage = ({ data: m }) => {
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        if (w) if (m.error) w.reject(new Error(m.error)); else w.resolve(m.r);
      };
      worker.onerror = () => {
        worker = null;
        waiting.forEach(w => (w.m.op === 'load' ? local.load(w.m.key, w.m.bytes, w.m.schema).then(w.resolve, w.reject) : w.reject(new Error('dessin interrompu'))));
        waiting.clear();
      };
    } catch (e) { worker = null; }
  }
  const ask = m => new Promise((resolve, reject) => {
    m.id = next++;
    waiting.set(m.id, { resolve, reject, m });
    worker.postMessage(m);
  });
  const load = (key, bytes, schema) => { start(); return worker ? ask({ op: 'load', key, bytes: bytes.slice(), schema }) : local.load(key, bytes, schema); };
  const drop = key => { if (worker) worker.postMessage({ op: 'drop', key }); local.drop(key); };

  // ---------- Noms ----------
  const FONT = "'Helvetica Neue', Roboto, Arial, sans-serif";
  const widths = new Map();
  function measure(ctx, font, text) {
    const id = font + text;
    if (!widths.has(id)) {
      if (widths.size > 5000) widths.clear();
      widths.set(id, ctx.measureText(text).width);
    }
    return widths.get(id);
  }
  /** Coupe un nom long en deux lignes à peu près égales. */
  function wrap(text) {
    if (text.length < 17) return [text];
    let cut = -1;
    for (let i = text.indexOf(' '); i >= 0; i = text.indexOf(' ', i + 1)) if (cut < 0 || Math.abs(i - text.length / 2) < Math.abs(cut - text.length / 2)) cut = i;
    return cut < 0 ? [text] : [text.slice(0, cut), text.slice(cut + 1)];
  }
  /** Position d'un texte de largeur w au milieu d'une ligne : seulement si la ligne est à peu près droite à cet endroit. */
  function along(q, total, w) {
    if (total < w * 1.1) return null;
    for (const mid of [0.5, 0.3, 0.7]) {
      const from = total * mid - w / 2, to = from + w;
      if (from < 0 || to > total) continue;
      let s = 0, a = null, b = null, turn = 0, last = null;
      for (let i = 2; i < q.length && !b; i += 2) {
        const dx = q[i] - q[i - 2], dy = q[i + 1] - q[i - 1], n = Math.hypot(dx, dy);
        if (!n) continue;
        if (!a && s + n >= from) { const r = (from - s) / n; a = [q[i - 2] + dx * r, q[i - 1] + dy * r]; last = null; }
        if (a) {
          const ang = Math.atan2(dy, dx);
          if (last !== null) turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(ang - last), Math.cos(ang - last))));
          else last = ang;
        }
        if (s + n >= to) { const r = (to - s) / n; b = [q[i - 2] + dx * r, q[i - 1] + dy * r]; }
        s += n;
      }
      if (!a || !b || turn > 0.5) continue;
      let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
      return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, ang };
    }
    return null;
  }
  /** Écrit les noms sans chevauchement. items : [{ l: nom, k, ox, oy }] en pixels du canvas. */
  function drawLabels(ctx, items, z, w, h) {
    items.sort((a, b) => a.l.prio - b.l.prio || b.l.size - a.l.size || (b.l.len || 0) - (a.l.len || 0) || (a.l.text < b.l.text ? -1 : a.l.text > b.l.text ? 1 : 0));
    const CELL = 64, grid = new Map(), seen = new Map();
    const cells = b => { const out = []; for (let x = Math.floor(b[0] / CELL); x <= Math.floor(b[2] / CELL); x++) for (let y = Math.floor(b[1] / CELL); y <= Math.floor(b[3] / CELL); y++) out.push(`${x},${y}`); return out; };
    const free = boxes => boxes.every(b => cells(b).every(c => (grid.get(c) || []).every(o => b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3])));
    const take = boxes => boxes.forEach(b => cells(b).forEach(c => { if (grid.has(c)) grid.get(c).push(b); else grid.set(c, [b]); }));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    let n = 0;
    for (const { l, k, ox, oy } of items) {
      if (n >= 400) break;
      const size = l.size, font = `${l.italic ? 'italic ' : ''}${l.bold ? '600 ' : ''}${size}px ${FONT}`;
      ctx.font = font;
      let x, y, ang = 0, lines = [l.text];
      if (l.line) {
        const len = l.len * k, tw = measure(ctx, font, l.text) + 4;
        if (l.shield ? len < 30 : len < tw) continue;
        const q = l.line.map((v, i) => v * k + (i % 2 ? oy : ox));
        const pos = along(q, len, l.shield ? 12 : tw);
        if (!pos) continue;
        ({ x, y, ang } = pos);
        if (l.shield) ang = 0;
      } else {
        x = l.x * k + ox; y = l.y * k + oy;
        if (l.area && l.area * k < size * 1.6) continue;
        if (!l.shield) lines = wrap(l.text);
        if (l.dot || l.below) y += size * 0.5 * lines.length + 5;
      }
      if (x < -40 || y < -20 || x > w + 40 || y > h + 20) continue;
      const near = seen.get(l.text);
      if (near && near.some(o => Math.hypot(o[0] - x, o[1] - y) < (l.shield ? 180 : 260))) continue;
      const tw = Math.max(...lines.map(s => measure(ctx, font, s))), th = size * 1.15 * lines.length;
      let boxes;
      if (ang) {
        // Texte penché : suite de petits carrés
        const m = Math.max(1, Math.ceil(tw / (size * 1.4)));
        boxes = Array.from({ length: m }, (_, i) => { const d = (i + 0.5) / m * tw - tw / 2, cx = x + Math.cos(ang) * d, cy = y + Math.sin(ang) * d; return [cx - size * 0.75, cy - size * 0.75, cx + size * 0.75, cy + size * 0.75]; });
      } else boxes = [[x - tw / 2 - 3, y - th / 2 - 2 - (l.dot ? 8 : 0), x + tw / 2 + 3, y + th / 2 + 2]];
      if (!free(boxes)) continue;
      take(boxes);
      if (near) near.push([x, y]); else seen.set(l.text, [[x, y]]);
      n++;
      if (l.shield) {
        ctx.fillStyle = '#fff8dc'; ctx.strokeStyle = '#a98a3c'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.rect(x - tw / 2 - 3, y - size * 0.7, tw + 6, size * 1.4); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#5f4b16';
        ctx.fillText(l.text, x, y + 0.5);
        continue;
      }
      const color = l.color || '#27303d';
      ctx.save();
      ctx.translate(x, y);
      if (ang) ctx.rotate(ang);
      if (l.dot) { ctx.beginPath(); ctx.arc(0, -size * 0.5 * lines.length - 5, 2.2, 0, 2 * Math.PI); ctx.fillStyle = color; ctx.fill(); }
      ctx.strokeStyle = 'rgba(255,255,255,.92)';
      ctx.lineWidth = 3;
      ctx.fillStyle = color;
      lines.forEach((s, i) => { const dy = (i - (lines.length - 1) / 2) * size * 1.15; ctx.strokeText(s, 0, dy); ctx.fillText(s, 0, dy); });
      ctx.restore();
    }
    return n;
  }

  // ---------- Couche Leaflet ----------
  const pixelRatio = () => Math.min(3, Math.max(1, global.devicePixelRatio || 1));
  const jobs = [];
  let busy = false;
  function enqueue(job) {
    jobs.push(job);
    if (busy) return;
    busy = true;
    const run = () => {
      const t0 = performance.now();
      while (jobs.length && performance.now() - t0 < 12) jobs.shift()();
      if (jobs.length) setTimeout(run, 0); else busy = false;
    };
    setTimeout(run, 0);
  }
  let serial = 0;
  const VectorLayer = global.L && L.GridLayer.extend({
    /** source() → promesse d'un objet { tile(z, x, y) } ; options : dataMin, dataMax, schema. */
    initialize(source, options) {
      L.GridLayer.prototype.initialize.call(this, options);
      this._source = source;
      this._parsed = new Map();     // tuiles du fichier : clé → { ready, value : noms à écrire }
      this._key = `${serial++}:`;
    },
    /** Niveau du fichier utilisé : un cran sous celui de la carte, les tuiles vectorielles étant prévues pour 512 pixels. */
    _dataCoords(c) {
      const z = Math.min(this.options.dataMax, Math.max(this.options.dataMin, c.z - 1)), n = 2 ** (c.z - z);
      return { z, x: Math.floor(c.x / n), y: Math.floor(c.y / n), n };
    },
    _tileData(z, x, y) {
      const id = `${z}/${x}/${y}`;
      let p = this._parsed.get(id);
      if (p) this._parsed.delete(id);
      else {
        p = { value: null };
        p.ready = this._source().then(m => m.tile(z, x, y)).then(d => (d && d.length && this._map ? load(this._key + id, d, this.options.schema) : null)).then(t => (p.value = t));
        p.ready.catch(() => this._parsed.delete(id));
      }
      this._parsed.set(id, p);
      // Tuiles décodées gardées en mémoire : celles de l'écran et quelques autres
      if (this._parsed.size > Math.max(24, Object.keys(this._tiles || {}).length + 8)) { const old = this._parsed.keys().next().value; this._parsed.delete(old); drop(this._key + old); }
      return p.ready;
    },
    createTile(c, done) {
      const cv = document.createElement('canvas'), size = this.getTileSize().x, ratio = pixelRatio(), d = this._dataCoords(c);
      cv.width = cv.height = Math.round(size * ratio);
      this._tileData(d.z, d.x, d.y).then(t => {
        if (!t) { done(null, cv); return; }
        const key = this._key + `${d.z}/${d.x}/${d.y}`, k = size * d.n;
        const v = { z: c.z, k, ox: d.x * k - c.x * size, oy: d.y * k - c.y * size, size, px: cv.width, ratio: cv.width / size };
        // Tuile sortie de l'écran entre-temps : rien à dessiner
        const gone = () => { const now = this._tiles && this._tiles[this._tileCoordsToKey(c)]; return !this._map || (now && now.el !== cv); };
        if (gone()) { done(null, cv); return; }
        if (worker) return ask({ op: 'draw', key, v }).then(img => { cv.getContext('bitmaprenderer').transferFromImageBitmap(img); done(null, cv); });
        enqueue(() => (gone() ? done(null, cv) : local.draw(cv.getContext('2d'), key, v).then(() => done(null, cv), e => done(e, cv))));
      }).catch(e => done(e, cv));
      return cv;
    },
    onAdd(map) {
      const cv = this._names = document.createElement('canvas');
      cv.className = 'leaflet-zoom-hide vt-names';
      cv.style.cssText = 'position:absolute;pointer-events:none;z-index:1000';
      L.GridLayer.prototype.onAdd.call(this, map);
      this._container.appendChild(cv);
      this.on('load', this._drawNames, this);
      this.on('tileload', this._soon, this);
      map.on('moveend', this._drawNames, this);
    },
    onRemove(map) {
      this.off('load', this._drawNames, this);
      this.off('tileload', this._soon, this);
      map.off('moveend', this._drawNames, this);
      clearTimeout(this._timer);
      this._timer = 0;
      this._names = null;
      this._parsed.forEach((p, id) => drop(this._key + id));
      this._parsed.clear();
      L.GridLayer.prototype.onRemove.call(this, map);
    },
    _soon() { if (!this._timer) this._timer = setTimeout(() => { this._timer = 0; this._drawNames(); }, 250); },
    _drawNames() {
      const cv = this._names, map = this._map;
      if (!cv || !map || map._animatingZoom) return;
      const z = Math.round(map.getZoom()), view = map.getSize(), pad = view.multiplyBy(0.15).round(), size = view.add(pad.multiplyBy(2)), ratio = pixelRatio();
      const top = map.containerPointToLayerPoint(pad.multiplyBy(-1)).round(), origin = map.getPixelOrigin().add(top);
      const ts = this.getTileSize().x, seen = new Set(), items = [];
      for (const id in this._tiles) {
        const t = this._tiles[id];
        if (t.coords.z !== z || !t.loaded) continue;
        // Coordonnées ramenées dans le monde, et décalage pour le dessin de part et d'autre du 180e méridien
        const w = this._wrapCoords(t.coords), d = this._dataCoords(w), shift = t.coords.x - w.x, key = `${d.z}/${d.x}/${d.y}/${shift}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const p = this._parsed.get(`${d.z}/${d.x}/${d.y}`);
        if (!p || !p.value) continue;
        const k = ts * d.n, ox = d.x * k + shift * ts - origin.x, oy = d.y * k - origin.y;
        for (const l of p.value) if (z >= l.min) items.push({ l, k, ox, oy });
      }
      cv.width = size.x * ratio;
      cv.height = size.y * ratio;
      cv.style.width = `${size.x}px`;
      cv.style.height = `${size.y}px`;
      L.DomUtil.setPosition(cv, top);
      const ctx = cv.getContext('2d');
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      this.namesDrawn = drawLabels(ctx, items, z, size.x, size.y);
    }
  });

  global.VectorTiles = {
    /** Noms des couches d'une tuile ; erreur si ce n'est pas une tuile vectorielle. */
    names: local.names,
    schemaOf: local.schemaOf,
    inWorker: () => !!worker,
    layer: (source, options) => new VectorLayer(source, options)
  };
})(window);
