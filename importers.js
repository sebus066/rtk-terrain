/* Import de fichiers à afficher et à implanter : GeoJSON, KML, GPX, CSV, DXF, Shapefile (.zip ou .shp + .dbf).
 * Résultat : { features: [{ geom: 'Point' | 'Line' | 'Polygon', coords: [{lat, lon, z}], name, props }], crs }.
 * Coordonnées planes (Lambert 93, CC42 à CC50) converties en latitude / longitude ; Z conservé tel quel (IGN69 supposé). */
(function (global) {
  'use strict';

  const P = () => global.Projection;
  const num = v => {
    if (v === null || v === undefined) return NaN;
    const s = String(v).trim().replace(/\s/g, '').replace(',', '.');
    return s === '' ? NaN : Number(s);
  };

  /** Choix du système : « auto » (d'après les coordonnées / le .prj), « l93 », « cc44 »…, « wgs84 ». */
  function systemFrom(choice, sampleX, sampleY, prj) {
    if (choice === 'l93') return P().system('l93');
    if (choice === 'wgs84') return P().system('wgs84');
    if (/^cc\d\d$/.test(choice || '')) return P().system('cc', Number(choice.slice(2)));
    return P().guess(sampleX, sampleY, prj);
  }

  /** Convertit les géométries brutes [x, y, z] (ou lon, lat) en {lat, lon, z}. */
  function finish(raw, choice, prj) {
    const first = raw.find(f => f.xy.length);
    if (!first) throw new Error('aucune géométrie lisible dans le fichier');
    const sys = systemFrom(choice, first.xy[0][0], first.xy[0][1], prj);
    const features = raw.filter(f => f.xy.length).map(f => ({
      geom: f.geom,
      name: f.name ? String(f.name) : '',
      props: f.props || {},
      coords: f.xy.map(([x, y, z]) => {
        const ll = P().unproject(sys, x, y);
        return { lat: ll.lat, lon: ll.lon, z: Number.isFinite(z) ? z : null };
      })
    })).filter(f => f.coords.every(c => Number.isFinite(c.lat) && Number.isFinite(c.lon) && Math.abs(c.lat) <= 90));
    return { features, crs: sys.name };
  }

  const nameFrom = props => {
    const keys = Object.keys(props || {});
    const k = keys.find(x => /^(name|nom|num|numero|numéro|id|matricule|libelle|label|code)$/i.test(x));
    return k ? props[k] : '';
  };

  // ---------- GeoJSON ----------
  function geojson(text, choice) {
    const data = JSON.parse(text);
    const crsName = data.crs && data.crs.properties ? String(data.crs.properties.name || '') : '';
    const list = data.type === 'FeatureCollection' ? data.features : data.type === 'Feature' ? [data] : [{ type: 'Feature', geometry: data, properties: {} }];
    const raw = [];
    list.forEach(f => {
      const g = f.geometry;
      if (!g) return;
      const props = f.properties || {};
      // Export CentipedeMap : le Z de la géométrie est ellipsoïdal, l'altitude IGN69 est dans « z_ign69 »
      const zProp = typeof props.z_ign69 === 'number' ? props.z_ign69 : null;
      const add = (geom, xy) => raw.push({ geom, xy: xy.map(c => [c[0], c[1], geom === 'Point' && zProp !== null ? zProp : c[2]]), name: nameFrom(props), props });
      const walk = geo => {
        switch (geo.type) {
          case 'Point': add('Point', [geo.coordinates]); break;
          case 'MultiPoint': geo.coordinates.forEach(c => add('Point', [c])); break;
          case 'LineString': add('Line', geo.coordinates); break;
          case 'MultiLineString': geo.coordinates.forEach(l => add('Line', l)); break;
          case 'Polygon': add('Polygon', geo.coordinates[0].slice(0, -1)); break;
          case 'MultiPolygon': geo.coordinates.forEach(pg => add('Polygon', pg[0].slice(0, -1))); break;
          case 'GeometryCollection': geo.geometries.forEach(walk); break;
          default: break;
        }
      };
      walk(g);
    });
    const epsg = /EPSG::?(\d+)/.exec(crsName);
    const fromCrs = epsg ? (epsg[1] === '2154' ? 'l93' : /^39(4[2-9]|50)$/.test(epsg[1]) ? `cc${epsg[1].slice(2)}` : epsg[1] === '4326' ? 'wgs84' : null) : null;
    return finish(raw, choice === 'auto' && fromCrs ? fromCrs : choice);
  }

  // ---------- KML / GPX ----------
  function xmlDoc(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('fichier XML illisible');
    return doc;
  }
  const kmlCoords = s => String(s || '').trim().split(/\s+/).filter(Boolean).map(t => t.split(',').map(Number));
  const byTag = (el, tag) => [...el.getElementsByTagNameNS('*', tag)];

  function kml(text) {
    const doc = xmlDoc(text);
    const raw = [];
    byTag(doc, 'Placemark').forEach(pm => {
      const nameEl = byTag(pm, 'name')[0];
      const name = nameEl ? nameEl.textContent.trim() : '';
      const props = {};
      byTag(pm, 'Data').forEach(d => { const v = byTag(d, 'value')[0]; props[d.getAttribute('name')] = v ? v.textContent : ''; });
      byTag(pm, 'SimpleData').forEach(d => { props[d.getAttribute('name')] = d.textContent; });
      const desc = byTag(pm, 'description')[0];
      if (desc && desc.textContent.trim()) props.description = desc.textContent.trim();
      byTag(pm, 'Point').forEach(g => raw.push({ geom: 'Point', xy: kmlCoords(byTag(g, 'coordinates')[0]?.textContent), name, props }));
      byTag(pm, 'LineString').forEach(g => raw.push({ geom: 'Line', xy: kmlCoords(byTag(g, 'coordinates')[0]?.textContent), name, props }));
      byTag(pm, 'Polygon').forEach(g => {
        const outer = byTag(g, 'outerBoundaryIs')[0] || g;
        const xy = kmlCoords(byTag(outer, 'coordinates')[0]?.textContent);
        raw.push({ geom: 'Polygon', xy: xy.length > 1 ? xy.slice(0, -1) : xy, name, props });
      });
    });
    return finish(raw, 'wgs84');
  }

  function gpx(text) {
    const doc = xmlDoc(text);
    const raw = [];
    const pt = el => [Number(el.getAttribute('lon')), Number(el.getAttribute('lat')), el.getElementsByTagNameNS('*', 'ele')[0] ? Number(byTag(el, 'ele')[0].textContent) : NaN];
    const nm = el => { const n = [...el.children].find(c => c.localName === 'name'); return n ? n.textContent.trim() : ''; };
    byTag(doc, 'wpt').forEach(w => raw.push({ geom: 'Point', xy: [pt(w)], name: nm(w), props: {} }));
    byTag(doc, 'rte').forEach(r => raw.push({ geom: 'Line', xy: byTag(r, 'rtept').map(pt), name: nm(r), props: {} }));
    byTag(doc, 'trkseg').forEach((s, i) => raw.push({ geom: 'Line', xy: byTag(s, 'trkpt').map(pt), name: `Trace ${i + 1}`, props: {} }));
    return finish(raw, 'wgs84');
  }

  // ---------- CSV / texte ----------
  function csv(text, choice) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) throw new Error('fichier vide');
    const delim = [';', '\t', ','].map(d => [d, lines[0].split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const split = l => {
      const out = [];
      let cur = '', q = false;
      for (let i = 0; i < l.length; i++) {
        const c = l[i];
        if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
        else if (c === delim && !q) { out.push(cur); cur = ''; }
        else cur += c;
      }
      out.push(cur);
      return out.map(s => s.trim());
    };
    let rows = lines.map(split);
    const head = rows[0].map(h => h.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
    const hasHeader = head.some(h => Number.isNaN(num(h)));
    const find = re => head.findIndex(h => re.test(h));
    let iName, iX, iY, iZ;
    if (hasHeader) {
      rows = rows.slice(1);
      iX = find(/^(x|e|est|easting|lon|lng|longitude)$/);
      iY = find(/^(y|n|nord|northing|lat|latitude)$/);
      iZ = find(/^(z|alt|altitude|z_ign69|h|hauteur|cote)$/);
      iName = find(/^(name|nom|num|numero|point|id|matricule|code|label)$/);
      // « lat, lon » : l'ordre des colonnes est donné par leur nom
      if (iX < 0 || iY < 0) throw new Error('colonnes de coordonnées introuvables (X / Y, E / N ou lon / lat)');
    } else {
      // Sans en-tête : nom, X, Y, Z ou X, Y, Z
      const firstNum = Number.isNaN(num(rows[0][0]));
      [iName, iX, iY, iZ] = firstNum ? [0, 1, 2, 3] : [-1, 0, 1, 2];
    }
    const headers = split(lines[0]);
    const raw = rows.map((r, i) => {
      const props = {};
      if (hasHeader) headers.forEach((h, j) => { props[h] = r[j]; });
      return { geom: 'Point', xy: [[num(r[iX]), num(r[iY]), iZ >= 0 ? num(r[iZ]) : NaN]], name: iName >= 0 ? r[iName] : `P${i + 1}`, props };
    }).filter(f => Number.isFinite(f.xy[0][0]) && Number.isFinite(f.xy[0][1]));
    return finish(raw, choice);
  }

  // ---------- DXF ----------
  function dxf(text, choice) {
    const lines = text.split(/\r?\n/);
    const pairs = [];
    for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1].trim()]);
    let i = pairs.findIndex(([c, v], k) => c === 2 && v === 'ENTITIES' && pairs[k - 1] && pairs[k - 1][1] === 'SECTION');
    if (i < 0) throw new Error('section ENTITIES absente');
    const raw = [];
    let ent = null, poly = null;
    const flush = () => {
      if (!ent) return;
      const e = ent;
      const props = { calque: e.layer || '' };
      const xyz = (x, y, z) => [num(x), num(y), num(z)];
      if (e.type === 'POINT' || e.type === 'CIRCLE' || e.type === 'INSERT') {
        if (e.type === 'INSERT') props.bloc = e.block || '';
        raw.push({ geom: 'Point', xy: [xyz(e[10], e[20], e[30])], name: e.block || e.layer || '', props });
      } else if (e.type === 'TEXT' || e.type === 'MTEXT') {
        props.texte = e.text || '';
        raw.push({ geom: 'Point', xy: [xyz(e[10], e[20], e[30])], name: (e.text || '').replace(/\\P/g, ' ').slice(0, 40), props: { ...props, label: true } });
      } else if (e.type === 'LINE') {
        raw.push({ geom: 'Line', xy: [xyz(e[10], e[20], e[30]), xyz(e[11], e[21], e[31])], name: e.layer || '', props });
      } else if (e.type === 'LWPOLYLINE') {
        raw.push({ geom: (e.flag & 1) ? 'Polygon' : 'Line', xy: e.verts.map(v => [num(v[0]), num(v[1]), num(e[38])]), name: e.layer || '', props });
      }
      ent = null;
    };
    let mode = null, vert = null;
    const endPoly = () => {
      if (poly) raw.push({ geom: (poly.flag & 1) ? 'Polygon' : 'Line', xy: poly.verts, name: poly.layer, props: { calque: poly.layer } });
      poly = null;
    };
    for (i += 1; i < pairs.length; i++) {
      const [code, v] = pairs[i];
      if (code === 0) {
        flush();
        if (v === 'ENDSEC') { endPoly(); break; }
        if (v === 'POLYLINE') { endPoly(); poly = { layer: '', flag: 0, verts: [] }; mode = 'poly'; continue; }
        if (v === 'VERTEX' && poly) { vert = [NaN, NaN, NaN]; poly.verts.push(vert); mode = 'vertex'; continue; }
        if (v === 'SEQEND' && poly) { endPoly(); mode = null; continue; }
        endPoly();
        ent = { type: v, verts: [] };
        mode = 'ent';
        continue;
      }
      if (mode === 'poly') {
        if (code === 8) poly.layer = v;
        else if (code === 70) poly.flag = parseInt(v, 10);
        continue;
      }
      if (mode === 'vertex') {
        if (code === 10 || code === 20 || code === 30) vert[code / 10 - 1] = num(v);
        continue;
      }
      if (!ent) continue;
      if (code === 8) ent.layer = v;
      else if (code === 2) ent.block = v;
      else if (code === 1) ent.text = (ent.text || '') + v;
      else if (code === 70) ent.flag = parseInt(v, 10);
      else if (ent.type === 'LWPOLYLINE' && code === 10) ent.verts.push([v, null]);
      else if (ent.type === 'LWPOLYLINE' && code === 20) ent.verts[ent.verts.length - 1][1] = v;
      else if ([10, 20, 30, 11, 21, 31, 38].includes(code) && !(code in ent)) ent[code] = v;
    }
    flush();
    return finish(raw, choice);
  }

  // ---------- ZIP (Shapefile) ----------
  async function unzip(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let e = bytes.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('archive ZIP illisible');
    const count = v.getUint16(e + 10, true);
    let o = v.getUint32(e + 16, true);
    const out = {};
    for (let k = 0; k < count; k++) {
      const method = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true);
      const nLen = v.getUint16(o + 28, true), xLen = v.getUint16(o + 30, true), cLen = v.getUint16(o + 32, true);
      const local = v.getUint32(o + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(o + 46, o + 46 + nLen));
      o += 46 + nLen + xLen + cLen;
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + size);
      if (method === 0) out[name] = data;
      else if (method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('archive compressée non prise en charge ici : décompresse-la');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        out[name] = new Uint8Array(await new Response(stream).arrayBuffer());
      }
    }
    return out;
  }

  function readDbf(bytes, cpg) {
    if (!bytes) return [];
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = v.getUint32(4, true), hLen = v.getUint16(8, true), rLen = v.getUint16(10, true);
    const fields = [];
    for (let o = 32; o < hLen - 1 && bytes[o] !== 0x0d; o += 32) {
      let end = o;
      while (end < o + 11 && bytes[end]) end++;
      fields.push({ name: new TextDecoder('latin1').decode(bytes.subarray(o, end)), len: bytes[o + 16] });
    }
    let dec;
    try { dec = new TextDecoder(/1252|latin/i.test(cpg || '') ? 'windows-1252' : 'utf-8', { fatal: !/1252|latin/i.test(cpg || '') }); } catch (e) { dec = new TextDecoder('windows-1252'); }
    const text = b => { try { return dec.decode(b); } catch (e) { return new TextDecoder('windows-1252').decode(b); } };
    const rows = [];
    for (let r = 0; r < n; r++) {
      let o = hLen + r * rLen + 1;
      const row = {};
      fields.forEach(f => { row[f.name] = text(bytes.subarray(o, o + f.len)).trim(); o += f.len; });
      rows.push(row);
    }
    return rows;
  }

  function readShp(bytes, rows, choice, prj) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const raw = [];
    let o = 100, idx = 0;
    while (o + 8 <= bytes.length) {
      const len = v.getInt32(o + 4) * 2;
      const c = o + 8;
      const type = v.getInt32(c, true);
      const props = rows[idx] || {};
      const name = nameFrom(props);
      const hasZ = type === 11 || type === 13 || type === 15 || type === 18;
      if (type === 1 || type === 11 || type === 21) {
        raw.push({ geom: 'Point', xy: [[v.getFloat64(c + 4, true), v.getFloat64(c + 12, true), type === 11 ? v.getFloat64(c + 20, true) : NaN]], name, props });
      } else if ([3, 13, 23, 5, 15, 25].includes(type)) {
        const np = v.getInt32(c + 36, true), n = v.getInt32(c + 40, true);
        const parts = [];
        for (let k = 0; k < np; k++) parts.push(v.getInt32(c + 44 + 4 * k, true));
        const p0 = c + 44 + 4 * np, z0 = p0 + 16 * n + 16;
        const pts = [];
        for (let k = 0; k < n; k++) pts.push([v.getFloat64(p0 + 16 * k, true), v.getFloat64(p0 + 16 * k + 8, true), hasZ ? v.getFloat64(z0 + 8 * k, true) : NaN]);
        parts.forEach((s, k) => {
          const seg = pts.slice(s, k + 1 < np ? parts[k + 1] : n);
          const poly = type % 10 === 5;
          // Polygones : chaque anneau est affiché comme contour
          raw.push({ geom: poly ? 'Polygon' : 'Line', xy: poly ? seg.slice(0, -1) : seg, name, props });
        });
      } else if (type === 8 || type === 18 || type === 28) {
        const n = v.getInt32(c + 36, true);
        for (let k = 0; k < n; k++) raw.push({ geom: 'Point', xy: [[v.getFloat64(c + 40 + 16 * k, true), v.getFloat64(c + 48 + 16 * k, true), NaN]], name, props });
      }
      o = c + len;
      idx++;
    }
    return finish(raw, choice, prj);
  }

  /** files : liste de File (un .zip, ou un .shp avec son .dbf / .prj, ou un fichier texte). */
  async function read(files, choice) {
    choice = choice || 'auto';
    const list = [...files];
    const ext = f => (f.name.split('.').pop() || '').toLowerCase();
    const bytes = async f => new Uint8Array(await f.arrayBuffer());
    const shp = list.find(f => ext(f) === 'shp');
    const zipFile = list.find(f => ext(f) === 'zip');
    if (zipFile || shp) {
      let entries = {};
      if (zipFile) entries = await unzip(await bytes(zipFile));
      for (const f of list) if (f !== zipFile) entries[f.name] = await bytes(f);
      const names = Object.keys(entries);
      const shpNames = names.filter(n => /\.shp$/i.test(n));
      if (!shpNames.length) throw new Error('aucun fichier .shp dans l’archive');
      const td = new TextDecoder();
      const out = { features: [], crs: '' };
      shpNames.forEach(n => {
        const stem = n.slice(0, -4);
        const find = e => names.find(x => x.toLowerCase() === `${stem}.${e}`.toLowerCase());
        const prj = find('prj') ? td.decode(entries[find('prj')]) : '';
        const cpg = find('cpg') ? td.decode(entries[find('cpg')]) : '';
        const res = readShp(entries[n], readDbf(entries[find('dbf')], cpg), choice, prj);
        res.features.forEach(f => { f.props.couche = stem.split('/').pop(); });
        out.features.push(...res.features);
        out.crs = res.crs;
      });
      return out;
    }
    const f = list[0];
    const text = await f.text();
    switch (ext(f)) {
      case 'geojson': case 'json': return geojson(text, choice);
      case 'kml': return kml(text);
      case 'gpx': return gpx(text);
      case 'dxf': return dxf(text, choice);
      case 'csv': case 'txt': case 'xyz': return csv(text, choice);
      default: throw new Error(`format .${ext(f)} non pris en charge`);
    }
  }

  global.Importers = { read, csv, dxf, geojson, kml, gpx };
})(window);
