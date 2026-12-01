/* Lecture des phrases NMEA 0183 (GGA, GST, GSA, RMC) + générateur de démonstration. */
(function (global) {
  'use strict';

  const CONSTELLATIONS = { GP: 'GPS', GL: 'GLONASS', GA: 'Galileo', GB: 'BeiDou', BD: 'BeiDou', GQ: 'QZSS', GI: 'NavIC', GN: 'Multi' };

  function checksumOf(body) {
    let x = 0;
    for (let i = 0; i < body.length; i++) x ^= body.charCodeAt(i);
    return x.toString(16).toUpperCase().padStart(2, '0');
  }

  /** Retourne les champs d'une phrase valide (somme de contrôle vérifiée si présente), sinon null. */
  function fields(line) {
    const s = line.trim();
    if (s[0] !== '$') return null;
    const star = s.indexOf('*');
    const body = star >= 0 ? s.slice(1, star) : s.slice(1);
    if (star >= 0 && s.slice(star + 1, star + 3).toUpperCase() !== checksumOf(body)) return null;
    return body.split(',');
  }

  /** ddmm.mmmm (degDigits = 2) ou dddmm.mmmm (3) vers degrés décimaux. */
  function degrees(v, hemi, degDigits) {
    if (!v) return null;
    const d = parseInt(v.slice(0, degDigits), 10);
    const m = parseFloat(v.slice(degDigits));
    if (Number.isNaN(d) || Number.isNaN(m)) return null;
    const val = d + m / 60;
    return hemi === 'S' || hemi === 'W' ? -val : val;
  }

  const num = v => (v === undefined || v === '' ? null : parseFloat(v));
  const utc = v => (v && v.length >= 6 ? `${v.slice(0, 2)}:${v.slice(2, 4)}:${v.slice(4)}` : null);

  const FIX = { 0: 'Non fixé', 1: 'GPS', 2: 'DGPS', 4: 'RTK fixe', 5: 'RTK flottant', 6: 'Estimé' };

  /** Analyse une ligne. Retourne un objet typé, ou null si la phrase n'est pas gérée. */
  function parse(line) {
    const f = fields(line);
    if (!f) return null;
    switch (f[0].slice(-3)) {
      case 'GGA': {
        const fixQ = parseInt(f[6], 10) || 0;
        return {
          type: 'GGA', utc: utc(f[1]),
          lat: degrees(f[2], f[3], 2), lon: degrees(f[4], f[5], 3),
          fixQ, fix: FIX[fixQ] || `Code ${fixQ}`,
          sats: num(f[7]), hdop: num(f[8]), alt: num(f[9]), geoid: num(f[11]),
          ageDiff: num(f[13]), station: f[14] || null
        };
      }
      case 'GST':
        // Écarts-types 1 sigma en mètres : latitude, longitude, altitude
        return { type: 'GST', stdLat: num(f[6]), stdLon: num(f[7]), stdH: num(f[8]) };
      case 'GSA': {
        // Numéros des satellites utilisés dans la solution (champs 3 à 14)
        // Clé « constellation-numéro » : un même numéro peut exister dans deux constellations
        const sysId = parseInt(f[18], 10);
        const SYS = { 1: 'GPS', 2: 'GLONASS', 3: 'Galileo', 4: 'BeiDou', 5: 'QZSS' };
        const name = SYS[sysId] || CONSTELLATIONS[f[0].slice(0, 2)] || f[0].slice(0, 2);
        const used = f.slice(3, 15).filter(x => x).map(x => `${name}-${parseInt(x, 10)}`);
        return { type: 'GSA', system: name, pdop: num(f[15]), hdop: num(f[16]), vdop: num(f[17]), used };
      }
      case 'GSV': {
        // Satellites en vue : groupes de 4 (numéro, élévation, azimut, C/N0) à partir du champ 4
        const sats = [];
        for (let i = 4; i + 3 < f.length; i += 4) {
          const prn = parseInt(f[i], 10);
          if (Number.isNaN(prn)) continue;
          sats.push({ prn, elev: num(f[i + 1]), az: num(f[i + 2]), snr: num(f[i + 3]) });
        }
        return { type: 'GSV', talker: f[0].slice(0, 2), numMsg: parseInt(f[1], 10), msgNum: parseInt(f[2], 10), sats };
      }
      case 'RMC':
        return { type: 'RMC', valid: f[2] === 'A', speed: num(f[7]) * 0.514444 /* nœuds -> m/s */, course: num(f[8]) };
      default:
        return null;
    }
  }

  function sentence(body) {
    return `$${body}*${checksumOf(body)}`;
  }

  function nmeaCoord(v, positive, pos, neg) {
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = (a - d) * 60;
    const str = `${String(d).padStart(pos.length, '0')}${m.toFixed(7).padStart(10, '0')}`;
    return { str, hemi: v >= 0 ? positive : neg };
  }

  /** Démonstration : une série de phrases 1 Hz autour de (lat0, lon0). Retourne l'identifiant d'intervalle. */
  function startDemo(lat0, lon0, emit) {
    return setInterval(() => {
      const now = new Date();
      const t = `${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}${String(now.getUTCSeconds()).padStart(2, '0')}.00`;
      const lat = lat0 + (Math.random() - 0.5) * 6e-8;
      const lon = lon0 + (Math.random() - 0.5) * 6e-8;
      const la = nmeaCoord(lat, 'N', '00', 'S');
      const lo = nmeaCoord(lon, 'E', '000', 'W');
      const dd = `${String(now.getUTCDate()).padStart(2, '0')}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCFullYear()).slice(2)}`;
      emit(sentence(`GNGGA,${t},${la.str},${la.hemi},${lo.str},${lo.hemi},4,14,0.7,215.300,M,48.120,M,1.0,0000`));
      emit(sentence(`GNGST,${t},0.012,0.010,0.008,12.0,0.009,0.011,0.021`));
      emit(sentence(`GNGSA,A,3,01,02,03,04,05,06,07,08,09,10,11,12,1.0,0.7,0.8`));
      emit(sentence('GPGSV,1,1,04,03,45,111,40,04,15,270,25,06,60,010,38,13,30,292,33'));
      emit(sentence('GAGSV,1,1,03,11,50,80,41,19,20,200,30,24,35,45,36'));
      emit(sentence(`GNRMC,${t},A,${la.str},${la.hemi},${lo.str},${lo.hemi},0.5,0.0,${dd},,,A`));
    }, 1000);
  }

  global.NMEA = { parse, sentence, checksumOf, startDemo, FIX, CONSTELLATIONS };
})(window);
