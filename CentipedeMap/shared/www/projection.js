/* Projections officielles françaises : RGF93 / Lambert 93 (EPSG:2154) et coniques conformes CC42 à CC50
 * (EPSG:3942 à 3950). Projection conique conforme de Lambert sur l'ellipsoïde GRS80.
 * Les positions RTK (RGF93 via le réseau de stations) sont projetées sans changement de référentiel. */
(function (global) {
  'use strict';

  const A = 6378137;
  const F = 1 / 298.257222101;
  const E = Math.sqrt(F * (2 - F));
  const RAD = Math.PI / 180;

  const m = phi => Math.cos(phi) / Math.sqrt(1 - (E * Math.sin(phi)) ** 2);
  const t = phi => Math.tan(Math.PI / 4 - phi / 2) / (((1 - E * Math.sin(phi)) / (1 + E * Math.sin(phi))) ** (E / 2));

  function lambert(p, lat, lon) {
    const p1 = p.lat1 * RAD, p2 = p.lat2 * RAD;
    const n = (Math.log(m(p1)) - Math.log(m(p2))) / (Math.log(t(p1)) - Math.log(t(p2)));
    const c = m(p1) / (n * t(p1) ** n);
    const rho = A * c * t(lat * RAD) ** n;
    const rho0 = A * c * t(p.lat0 * RAD) ** n;
    const theta = n * (lon - p.lon0) * RAD;
    return { x: p.x0 + rho * Math.sin(theta), y: p.y0 + rho0 - rho * Math.cos(theta) };
  }

  const L93 = { epsg: 2154, name: 'RGF93 v1 / Lambert-93', lat0: 46.5, lat1: 49, lat2: 44, lon0: 3, x0: 700000, y0: 6600000 };
  const cc = z => ({
    epsg: 3900 + z, name: `RGF93 v1 / CC${z}`, lat0: z, lat1: z - 0.75, lat2: z + 0.75, lon0: 3,
    x0: 1700000, y0: (z - 41) * 1000000 + 200000
  });
  /** Zone conique conforme la plus proche d'une latitude. */
  const zoneFor = lat => Math.min(50, Math.max(42, Math.round(lat)));

  /** « wgs84 », « l93 » ou « cc » (zone choisie d'après la latitude moyenne). */
  function system(kind, lat) {
    if (kind === 'l93') return L93;
    if (kind === 'cc') return cc(zoneFor(lat));
    return { epsg: 4326, name: 'WGS 84', geographic: true };
  }

  function project(sys, lat, lon) {
    return sys.geographic ? { x: lon, y: lat } : lambert(sys, lat, lon);
  }

  /** Description WKT (fichier .prj) lue par QGIS et les logiciels de CAO / SIG. */
  function wkt(sys) {
    if (sys.geographic) {
      return 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]';
    }
    return `PROJCS["${sys.name}",GEOGCS["RGF93 v1",DATUM["Reseau_Geodesique_Francais_1993_v1",SPHEROID["GRS 1980",6378137,298.257222101],TOWGS84[0,0,0,0,0,0,0]],` +
      'PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4171"]],PROJECTION["Lambert_Conformal_Conic_2SP"],' +
      `PARAMETER["latitude_of_origin",${sys.lat0}],PARAMETER["central_meridian",${sys.lon0}],` +
      `PARAMETER["standard_parallel_1",${sys.lat1}],PARAMETER["standard_parallel_2",${sys.lat2}],` +
      `PARAMETER["false_easting",${sys.x0}],PARAMETER["false_northing",${sys.y0}],UNIT["metre",1],` +
      `AXIS["Easting",EAST],AXIS["Northing",NORTH],AUTHORITY["EPSG","${sys.epsg}"]]`;
  }

  /** Inverse : coordonnées planes (m) vers latitude / longitude (degrés), par itération sur la latitude isométrique. */
  function unproject(sys, x, y) {
    if (sys.geographic) return { lat: y, lon: x };
    const p1 = sys.lat1 * RAD, p2 = sys.lat2 * RAD;
    const n = (Math.log(m(p1)) - Math.log(m(p2))) / (Math.log(t(p1)) - Math.log(t(p2)));
    const c = m(p1) / (n * t(p1) ** n);
    const rho0 = A * c * t(sys.lat0 * RAD) ** n;
    const dx = x - sys.x0, dy = rho0 - (y - sys.y0);
    const rho = Math.sign(n) * Math.hypot(dx, dy);
    const theta = Math.atan2(dx, dy);
    const tt = (rho / (A * c)) ** (1 / n);
    let phi = Math.PI / 2 - 2 * Math.atan(tt);
    for (let i = 0; i < 15; i++) {
      const es = E * Math.sin(phi);
      phi = Math.PI / 2 - 2 * Math.atan(tt * ((1 - es) / (1 + es)) ** (E / 2));
    }
    return { lat: phi / RAD, lon: theta / n / RAD + sys.lon0 };
  }

  /** Système le plus probable d'après la grandeur des coordonnées (et le texte d'un fichier .prj s'il existe). */
  function guess(x, y, prjText) {
    const prj = String(prjText || '');
    const cc = /CC(4[2-9]|50)\b/.exec(prj) || /\b39(4[2-9]|50)\b/.exec(prj);
    if (cc) return system('cc', Number(cc[1]));
    if (/Lambert[_ -]?93|2154/i.test(prj)) return L93;
    if (Math.abs(x) <= 180 && Math.abs(y) <= 90) return system('wgs84');
    if (x > 1400000 && x < 2100000 && y > 1000000 && y < 9500000) return cc(zoneFor(Math.round((y - 200000) / 1e6) + 41));
    return L93;
  }

  /** Écart local Est / Nord (m) de a vers b, sur l'ellipsoïde (exact au millimètre sur quelques kilomètres). */
  function enu(a, b) {
    const phi = ((a.lat + b.lat) / 2) * RAD;
    const w = 1 - (E * Math.sin(phi)) ** 2;
    const N = A / Math.sqrt(w), M = A * (1 - E * E) / w ** 1.5;
    return { dE: (b.lon - a.lon) * RAD * N * Math.cos(phi), dN: (b.lat - a.lat) * RAD * M };
  }
  const dist2d = (a, b) => { const d = enu(a, b); return Math.hypot(d.dE, d.dN); };
  /** Longueur d'une suite de points {lat, lon}, et aire (m²) si fermée, sur un plan local. */
  function measureLine(pts, closed) {
    let length = 0;
    for (let i = 1; i < pts.length; i++) length += dist2d(pts[i - 1], pts[i]);
    if (!closed || pts.length < 3) return { length, area: null, perimeter: null };
    const o = pts[0];
    const xy = pts.map(p => enu(o, p));
    let s = 0;
    for (let i = 0; i < xy.length; i++) {
      const j = (i + 1) % xy.length;
      s += xy[i].dE * xy[j].dN - xy[j].dE * xy[i].dN;
    }
    return { length, area: Math.abs(s) / 2, perimeter: length + dist2d(pts[pts.length - 1], pts[0]) };
  }

  global.Projection = { system, project, unproject, guess, wkt, zoneFor, enu, dist2d, measureLine };
})(window);
