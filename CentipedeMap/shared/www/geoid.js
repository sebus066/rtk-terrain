/* Altitude NGF-IGN69 à partir de la hauteur ellipsoïdale (RGF93), par interpolation bilinéaire de la grille RAF20.
 * Valable en France continentale ; retourne null ailleurs (la Corse a sa propre grille, non incluse). */
(function (global) {
  'use strict';

  let values = null;
  function grid() {
    const g = global.RAF20_GRID;
    if (!values) {
      const bytes = Uint8Array.from(atob(g.data), c => c.charCodeAt(0));
      values = new Uint16Array(g.nx * g.ny);
      for (let i = 0; i < values.length; i++) values[i] = bytes[2 * i] | (bytes[2 * i + 1] << 8);
    }
    return g;
  }

  /** Écart ellipsoïde - IGN69 en mètres, ou null hors de la grille. */
  function separation(lat, lon) {
    const g = grid();
    const x = (lon - g.lon0) / g.dlon;
    const y = (g.lat0 - lat) / g.dlat;
    if (!(x >= 0 && y >= 0 && x <= g.nx - 1 && y <= g.ny - 1)) return null;
    const i = Math.min(Math.floor(x), g.nx - 2);
    const j = Math.min(Math.floor(y), g.ny - 2);
    const fx = x - i, fy = y - j;
    const at = (c, r) => values[r * g.nx + c] / 1000;
    return at(i, j) * (1 - fx) * (1 - fy) + at(i + 1, j) * fx * (1 - fy) +
      at(i, j + 1) * (1 - fx) * fy + at(i + 1, j + 1) * fx * fy;
  }

  /** Altitude NGF-IGN69 d'une position, ou null si elle ne peut pas être calculée. */
  function ign69(lat, lon, ellipsoidal) {
    if (typeof ellipsoidal !== 'number' || !Number.isFinite(ellipsoidal)) return null;
    const s = separation(lat, lon);
    return s === null ? null : ellipsoidal - s;
  }

  global.Geoid = { separation, ign69 };
})(window);
