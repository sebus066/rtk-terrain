/* Coordonnées affichées et saisies.
 * Les positions RTK du réseau Centipède sont en RGF93 (ETRS89). Elles sont affichées telles quelles sous le nom
 * « WGS 84 », comme le font toutes les applications : aucune transformation n'est appliquée, car passer au vrai
 * WGS 84 (G2139) décalerait les points d'environ 80 cm en 2026.
 * Formats : degrés décimaux (dd), degrés-minutes-secondes (dms), degrés-minutes décimales (dm),
 * Lambert 93 (l93), conique conforme de la zone (cc). */
(function (global) {
  'use strict';

  const Proj = global.Projection;
  const FORMATS = ['dd', 'dms', 'dm', 'l93', 'cc'];

  // France métropolitaine et Corse, avec une marge
  const inLat = v => v >= 41 && v <= 51.6;
  const inLon = v => v >= -5.6 && v <= 10;
  const inFrance = (lat, lon) => inLat(lat) && inLon(lon);

  const pad = (n, w) => String(n).padStart(w, '0');
  function sexa(value, pos, neg, withSeconds) {
    const hemi = value < 0 ? neg : pos;
    let v = Math.abs(value);
    let d = Math.floor(v);
    let m = (v - d) * 60;
    if (!withSeconds) {
      let mm = m.toFixed(6);
      if (Number(mm) >= 60) { d += 1; mm = (0).toFixed(6); }
      return `${d}°${pad(mm, 9)}′ ${hemi}`;
    }
    let mi = Math.floor(m);
    let s = ((m - mi) * 60).toFixed(4);
    if (Number(s) >= 60) { s = (0).toFixed(4); mi += 1; }
    if (mi >= 60) { mi = 0; d += 1; }
    return `${d}°${pad(mi, 2)}′${pad(s, 7)}″ ${hemi}`;
  }
  const metres = v => v.toFixed(3);

  /** Texte d'une position selon le format choisi ; le libellé court du système en tête pour les formats projetés. */
  function format(lat, lon, fmt) {
    if (typeof lat !== 'number' || typeof lon !== 'number') return '—';
    switch (fmt) {
      case 'dms': return `${sexa(lat, 'N', 'S', true)}  ${sexa(lon, 'E', 'W', true)}`;
      case 'dm': return `${sexa(lat, 'N', 'S', false)}  ${sexa(lon, 'E', 'W', false)}`;
      case 'l93':
      case 'cc': {
        const sys = Proj.system(fmt, lat);
        const p = Proj.project(sys, lat, lon);
        return `${fmt === 'l93' ? 'L93' : `CC${sys.epsg - 3900}`}  E ${metres(p.x)}  N ${metres(p.y)}`;
      }
      default: return `${lat.toFixed(8)}, ${lon.toFixed(8)}`;
    }
  }

  /** Lien vers une carte en ligne (itinéraire avec Google Maps, Waze, Plans…). */
  const mapUrl = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(7)},${lon.toFixed(7)}`;

  // ---------- Lecture d'un texte collé ----------
  const toNum = s => Number(String(s).replace(',', '.'));
  const choiceOf = sys => (sys.geographic ? 'wgs84' : sys.epsg === 2154 ? 'l93' : `cc${sys.epsg - 3900}`);

  /** Degrés, minutes, secondes avec hémisphère : « 42°25'55.6"N 2°04'16"E », « N 42 25.926 E 2 4.274 », « 42.43N 2.07E ». */
  function parseSexa(text) {
    const t = text.replace(/[′’´`]/g, "'").replace(/[″”“]|''/g, '"').replace(/º/g, '°');
    const re = /([NSEOW])?\s*(-?\d+(?:[.,]\d+)?)\s*(?:°|d|\s(?=\d))?\s*(?:(\d+(?:[.,]\d+)?)\s*(?:'|m|\s(?=\d))?\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:"|s)?\s*)?([NSEOW])?/gi;
    const out = [];
    let m;
    while ((m = re.exec(t)) && out.length < 3) {
      if (m[0].trim() === '') { re.lastIndex++; continue; }
      const deg = toNum(m[2]), min = m[3] ? toNum(m[3]) : 0, sec = m[4] ? toNum(m[4]) : 0;
      if (min >= 60 || sec >= 60) return null;
      const hemi = (m[1] || m[5] || '').toUpperCase();
      let v = Math.abs(deg) + min / 60 + sec / 3600;
      if (deg < 0 || hemi === 'S' || hemi === 'W' || hemi === 'O') v = -v;
      out.push({ v, axis: hemi === 'N' || hemi === 'S' ? 'lat' : hemi ? 'lon' : '' });
    }
    if (out.length !== 2) return null;
    let [a, b] = out;
    if (a.axis === 'lon' || b.axis === 'lat') [a, b] = [b, a];
    return { lat: a.v, lon: b.v, z: null };
  }

  /** Nombres séparés par des espaces, virgules, points-virgules ou tabulations ; virgule décimale acceptée. */
  function numbers(text) {
    const t = text.replace(/[A-Za-z_=:()[\]{}]+/g, ' ').trim();
    let parts;
    if (/[;\t\n]/.test(t)) parts = t.split(/\s*[;\t\n]\s*/);
    else if (t.includes('.')) parts = t.split(/[\s,]+/);
    else if (/\s/.test(t)) parts = t.split(/,?\s+/);
    else {
      const c = t.split(',');
      parts = c.length === 4 || c.length === 6 ? c.reduce((acc, v, i) => (i % 2 ? acc : [...acc, `${v},${c[i + 1]}`]), []) : c;
    }
    const n = parts.filter(s => s !== '').map(s => toNum(s.replace(/\s/g, '')));
    return n.every(Number.isFinite) ? n : null;
  }

  /**
   * Lit des coordonnées collées et devine leur système.
   * choice : système choisi dans le formulaire (« auto », « wgs84 », « l93 », « cc44 »…).
   * Résultat : { lat, lon, z, choice, notes: [] } ou { error }.
   */
  function parse(text, choice = 'auto') {
    const src = String(text || '').trim();
    if (!src) return { error: 'Aucune coordonnée' };
    const notes = [];
    // Préfixe de système recopié d'un affichage (« L93 E … N … », « CC43 … »)
    let body = src;
    const cc = /\bCC\s?(4[2-9]|50)\b/i.exec(body);
    if (cc) { if (choice === 'auto') choice = `cc${cc[1]}`; body = body.replace(cc[0], ' '); }
    const l93 = /\bL(?:ambert)?[\s-]?93\b/i.exec(body);
    if (l93) { if (choice === 'auto') choice = 'l93'; body = body.replace(l93[0], ' '); }
    const sexaLike = /[°º'′"″]/.test(src) || /\d\s*[NSEOW]\b|\b[NSEOW]\s*-?\d/i.test(src);
    if (sexaLike && (choice === 'auto' || choice === 'wgs84')) {
      const r = parseSexa(body);
      if (!r) return { error: 'Format en degrés non reconnu' };
      if (!inLat(r.lat) && inLat(r.lon) && inLon(r.lat)) { [r.lat, r.lon] = [r.lon, r.lat]; notes.push('Latitude et longitude inversées : corrigé'); }
      return finish({ ...r, choice: 'wgs84', notes });
    }
    const n = numbers(body);
    if (!n || n.length < 2 || n.length > 3) return { error: 'Il faut 2 nombres (X Y ou latitude longitude), ou 3 avec l’altitude' };
    let [a, b] = n;
    const z = n.length === 3 ? n[2] : null;
    const geographic = choice === 'wgs84' || (choice === 'auto' && Math.abs(a) <= 180 && Math.abs(b) <= 180);
    if (geographic) {
      // Ordre le plus courant : latitude, longitude (Google Maps, GPS) ; X = longitude dans un fichier SIG
      let lat = a, lon = b;
      if (inLat(b) && inLon(a) && !(inLat(a) && inLon(b))) { lat = b; lon = a; notes.push('Ordre longitude, latitude détecté : inversé'); }
      if (Math.abs(lat) > 90) return { error: 'Latitude au-delà de 90°' };
      return finish({ lat, lon, z, choice: 'wgs84', notes });
    }
    // Coordonnées planes : X et Y inversés si seul l'ordre inverse tombe dans la plage d'un système français
    if (!planeOk(a, b) && planeOk(b, a)) { [a, b] = [b, a]; notes.push('X et Y inversés : corrigé'); }
    const sys = choice === 'auto' ? Proj.guess(a, b) : choice === 'l93' ? Proj.system('l93') : Proj.system('cc', Number(choice.slice(2)));
    const ll = Proj.unproject(sys, a, b);
    if (!Number.isFinite(ll.lat) || !Number.isFinite(ll.lon)) return { error: 'Coordonnées non valables' };
    return finish({ lat: ll.lat, lon: ll.lon, z, choice: choiceOf(sys), x: a, y: b, notes });
  }
  /** Plages de Lambert 93 et des coniques conformes CC42 à CC50 en France. */
  const planeOk = (x, y) => (x > 0 && x < 1.4e6 && y > 6e6 && y < 7.2e6) || (x > 1e6 && x < 2.4e6 && y > 1e6 && y < 9.5e6);
  function finish(r) {
    if (!inFrance(r.lat, r.lon)) r.notes.push('Attention : ce point est hors de France métropolitaine');
    return r;
  }

  global.Coords = { FORMATS, format, parse, mapUrl, inFrance };
})(window);
