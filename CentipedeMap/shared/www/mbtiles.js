/* Cartes MBTiles (fichier SQLite contenant des tuiles en images ou vectorielles), en lecture seule et sans bibliothèque.
 * Le dessin des tuiles vectorielles est dans vtiles.js.
 * Le fichier est copié par morceaux dans une base IndexedDB à part (les photos et les relevés n'y sont pas),
 * puis lu par blocs : une carte de plusieurs Go s'affiche sans être chargée en mémoire.
 * Format SQLite : https://www.sqlite.org/fileformat2.html · MBTiles : https://github.com/mapbox/mbtiles-spec */
(function (global) {
  'use strict';

  const BLOCK = 65536, MAX_BLOCKS = 256;        // 16 Mo de blocs gardés en mémoire au plus, par carte
  const CHUNK = 16 * 1024 * 1024;
  const fail = text => { throw new Error(text); };

  // ---------- Lecture d'un fichier SQLite ----------
  const utf8 = new TextDecoder('utf-8');

  /** Découpe « a, b(c, d), e » aux virgules de premier niveau. */
  function splitTop(text) {
    const out = [];
    let depth = 0, quote = '', cur = '';
    for (const ch of text) {
      if (quote) { if (ch === quote) quote = ''; }
      else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && !depth) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  const bare = s => s.trim().replace(/^["'`[]|["'`\]]$/g, '').toLowerCase();
  const inParens = s => s.slice(s.indexOf('(') + 1, s.lastIndexOf(')'));
  /** Colonnes d'un index ; null s'il est inutilisable ici (ordre décroissant, expression). */
  function keyCols(list) {
    const cols = splitTop(list).map(c => (/\sdesc\b/i.test(c) || c.includes('(') ? null : bare(c.split(/\s+/)[0])));
    return cols.includes(null) ? null : cols;
  }
  const noComments = sql => sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');

  /** Colonnes et clés uniques d'un CREATE TABLE. */
  function parseTable(sql) {
    const s = noComments(sql);
    const t = { cols: [], uniques: [], rowidCol: null, withoutRowid: /\)[^)]*without\s+rowid[^)]*$/i.test(s), pk: null };
    splitTop(inParens(s)).forEach(def => {
      const m = def.match(/^(?:constraint\s+\S+\s+)?(primary\s+key|unique|foreign\s+key|check)\s*\(/i);
      if (m) {
        const kind = m[1].toLowerCase();
        if (!/^(primary|unique)/.test(kind)) return;
        const body = def.slice(def.indexOf('(') + 1);
        const cols = keyCols(body.slice(0, body.lastIndexOf(')')));
        if (kind.startsWith('primary')) t.pk = cols;
        t.uniques.push(cols);
        return;
      }
      const raw = def.match(/^("[^"]*"|`[^`]*`|\[[^\]]*\]|'[^']*'|\S+)/)[0];
      const name = bare(raw), rest = def.slice(raw.length);
      t.cols.push(name);
      if (/primary\s+key/i.test(rest)) {
        t.pk = [name];
        if (/^\W*integer\s+primary\s+key/i.test(rest) && !t.withoutRowid) t.rowidCol = name;
        else t.uniques.push([name]);
      } else if (/\bunique\b/i.test(rest)) t.uniques.push([name]);
    });
    // Clé primaire entière déclarée à part : c'est aussi le numéro de ligne, sans index
    if (t.pk && t.pk.length === 1 && !t.rowidCol && !t.withoutRowid) {
      const def = splitTop(inParens(s)).find(d => bare(d.split(/\s+/)[0]) === t.pk[0]);
      if (def && /^\S+\s+integer\b/i.test(def)) { t.rowidCol = t.pk[0]; t.uniques = t.uniques.filter(u => !(u && u.length === 1 && u[0] === t.pk[0])); }
    }
    return t;
  }

  class Sqlite {
    constructor(blob) {
      this.blob = blob;
      this.blocks = new Map();
    }
    async open() {
      const head = await this.bytes(0, 100);
      if (head.length < 100 || utf8.decode(head.subarray(0, 15)) !== 'SQLite format 3') fail('ce n’est pas un fichier MBTiles');
      const ps = (head[16] << 8) | head[17];
      this.pageSize = ps === 1 ? 65536 : ps;
      this.usable = this.pageSize - head[20];
      this.text = new TextDecoder(head[59] === 2 ? 'utf-16le' : head[59] === 3 ? 'utf-16be' : 'utf-8');
      this.schema = [];
      await this.scan(1, true, async cell => {
        const [type, name, tbl, root, sql] = this.record(await this.payload(cell));
        this.schema.push({ type, name, tbl, root, sql: sql || '' });
      });
      return this;
    }
    /** Octets du fichier, par blocs de 64 ko gardés en mémoire (les plus anciens sont libérés). */
    async block(i) {
      let b = this.blocks.get(i);
      if (b) this.blocks.delete(i);
      else {
        b = this.blob.slice(i * BLOCK, (i + 1) * BLOCK).arrayBuffer().then(a => new Uint8Array(a));
        b.catch(() => this.blocks.delete(i));
      }
      this.blocks.set(i, b);
      if (this.blocks.size > MAX_BLOCKS) this.blocks.delete(this.blocks.keys().next().value);
      return b;
    }
    async bytes(off, len) {
      const first = Math.floor(off / BLOCK), last = Math.floor((off + len - 1) / BLOCK);
      if (first === last) return (await this.block(first)).subarray(off - first * BLOCK, off - first * BLOCK + len);
      const out = new Uint8Array(len);
      for (let i = first; i <= last; i++) {
        const b = await this.block(i), from = Math.max(off, i * BLOCK), to = Math.min(off + len, (i + 1) * BLOCK);
        out.set(b.subarray(from - i * BLOCK, to - i * BLOCK), from - off);
      }
      return out;
    }
    async page(n) {
      const d = await this.bytes((n - 1) * this.pageSize, this.pageSize);
      if (d.length < this.pageSize) fail('fichier incomplet');
      const h = n === 1 ? 100 : 0, type = d[h], inner = type === 2 || type === 5;
      if (![2, 5, 10, 13].includes(type)) fail('fichier abîmé');
      const count = (d[h + 3] << 8) | d[h + 4], cells = [], p0 = h + (inner ? 12 : 8);
      for (let i = 0; i < count; i++) cells.push((d[p0 + 2 * i] << 8) | d[p0 + 2 * i + 1]);
      return { d, type, inner, cells, right: inner ? u32(d, h + 8) : 0 };
    }
    cell(pg, i) {
      const c = { d: pg.d, child: 0, key: 0, size: 0, at: pg.cells[i], index: pg.type === 2 || pg.type === 10 };
      if (pg.inner) { c.child = u32(pg.d, c.at); c.at += 4; }
      if (pg.type === 5) { c.key = varint(pg.d, c.at)[0]; return c; }
      let v = varint(pg.d, c.at);
      c.size = v[0]; c.at = v[1];
      if (pg.type === 13) { v = varint(pg.d, c.at); c.key = v[0]; c.at = v[1]; }
      const U = this.usable, X = c.index ? Math.floor((U - 12) * 64 / 255) - 23 : U - 35, M = Math.floor((U - 12) * 32 / 255) - 23;
      c.local = c.size;
      if (c.size > X) { const K = M + ((c.size - M) % (U - 4)); c.local = K <= X ? K : M; }
      return c;
    }
    /** Contenu complet d'une cellule, pages de débordement comprises. */
    async payload(c) {
      const head = c.d.subarray(c.at, c.at + c.local);
      if (c.local === c.size) return head;
      const out = new Uint8Array(c.size);
      out.set(head);
      let pos = c.local, next = u32(c.d, c.at + c.local);
      while (pos < c.size) {
        if (!next) fail('fichier abîmé');
        const d = await this.bytes((next - 1) * this.pageSize, this.pageSize);
        const n = Math.min(c.size - pos, this.usable - 4);
        out.set(d.subarray(4, 4 + n), pos);
        pos += n;
        next = u32(d, 0);
      }
      return out;
    }
    /** Valeurs d'une ligne ; « max » limite le nombre de colonnes lues. */
    record(p, max) {
      let [hs, at] = varint(p, 0), body = hs;
      const out = [];
      while (at < hs && (max === undefined || out.length < max)) {
        let t;
        [t, at] = varint(p, at);
        if (t >= 12) {
          const n = (t - (t & 1 ? 13 : 12)) / 2, v = p.subarray(body, body + n);
          out.push(t & 1 ? this.text.decode(v) : v);
          body += n;
        } else if (t === 0) out.push(null);
        else if (t === 8 || t === 9) out.push(t - 8);
        else if (t === 7) { out.push(new DataView(p.buffer, p.byteOffset + body, 8).getFloat64(0)); body += 8; }
        else {
          const n = [0, 1, 2, 3, 4, 6, 8][t];
          let v = p[body] > 127 ? p[body] - 256 : p[body];
          for (let i = 1; i < n; i++) v = v * 256 + p[body + i];
          out.push(v);
          body += n;
        }
      }
      return out;
    }
    /** Parcourt toutes les lignes d'un arbre. */
    async scan(root, table, fn) {
      const pg = await this.page(root);
      for (let i = 0; i < pg.cells.length; i++) {
        const c = this.cell(pg, i);
        if (pg.inner) await this.scan(c.child, table, fn);
        if (!pg.inner || !table) if ((await fn(c)) === false) return false;
      }
      if (pg.inner) return this.scan(pg.right, table, fn);
      return true;
    }
    /** Ligne d'une table par son numéro. */
    async byRowid(root, id) {
      for (let n = root; ;) {
        const pg = await this.page(n);
        let lo = 0, hi = pg.cells.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (this.cell(pg, mid).key < id) lo = mid + 1; else hi = mid; }
        if (pg.inner) { n = lo < pg.cells.length ? this.cell(pg, lo).child : pg.right; continue; }
        if (lo >= pg.cells.length) return null;
        const c = this.cell(pg, lo);
        return c.key === id ? this.payload(c) : null;
      }
    }
    /** Première ligne d'un index dont les premières colonnes valent « key » (ou la suivante si « after »). */
    async seek(root, key, after) {
      let found = null;
      for (let n = root; ;) {
        const pg = await this.page(n);
        let lo = 0, hi = pg.cells.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1, row = this.record(await this.payload(this.cell(pg, mid)), key.length);
          if (compare(row, key) < 0) lo = mid + 1; else hi = mid;
        }
        if (lo < pg.cells.length) found = this.cell(pg, lo);
        if (!pg.inner) break;
        n = lo < pg.cells.length ? found.child : pg.right;
      }
      if (!found) return null;
      const p = await this.payload(found);
      return after || compare(this.record(p, key.length), key) === 0 ? p : null;
    }
  }
  const u32 = (d, i) => d[i] * 16777216 + ((d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]);
  function varint(d, i) {
    let v = 0;
    for (let n = 0; n < 8; n++) {
      const b = d[i++];
      v = v * 128 + (b & 127);
      if (b < 128) return [v, i];
    }
    return [v * 256 + d[i++], i];
  }
  const rank = v => (v === null || v === undefined ? 0 : typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : 3);
  function compare(row, key) {
    for (let i = 0; i < key.length; i++) {
      const a = row[i], b = key[i], ra = rank(a), rb = rank(b);
      if (ra !== rb) return ra - rb;
      if (ra === 1 || ra === 2) { if (a < b) return -1; if (a > b) return 1; }
      else if (ra === 3) {
        for (let k = 0; k < Math.min(a.length, b.length); k++) if (a[k] !== b[k]) return a[k] - b[k];
        if (a.length !== b.length) return a.length - b.length;
      }
    }
    return 0;
  }

  // ---------- Carte MBTiles ----------
  const ZXY = ['zoom_level', 'tile_column', 'tile_row'];
  const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
  /** Type d'image d'après les premiers octets : la métadonnée « format » est parfois fausse. */
  function sniff(d) {
    if (d[0] === 0x89 && d[1] === 0x50) return 'png';
    if (d[0] === 0xFF && d[1] === 0xD8) return 'jpg';
    if (d[0] === 0x52 && d[1] === 0x49 && d[8] === 0x57 && d[9] === 0x45) return 'webp';
    return null;
  }

  class Map_ {
    /** « rows » : table des tuiles calculée à l'import quand le fichier n'a pas d'index. */
    constructor(blob, rows) { this.db = new Sqlite(blob); this.rows = rows || null; }

    async open() {
      const db = await this.db.open();
      const meta = this.meta = {};
      const mt = db.schema.find(s => s.type === 'table' && s.name.toLowerCase() === 'metadata');
      if (mt) {
        const t = parseTable(mt.sql), n = t.cols.indexOf('name'), v = t.cols.indexOf('value');
        if (n >= 0 && v >= 0 && !t.withoutRowid) await db.scan(mt.root, true, async c => { const r = db.record(await db.payload(c)); meta[String(r[n]).toLowerCase()] = r[v]; });
      }

      const tables = db.schema.filter(s => s.type === 'table' && s.root && !/^\s*create\s+virtual/i.test(s.sql)).map(s => ({ ...s, ...parseTable(s.sql) }));
      const entry = db.schema.find(s => /^(table|view)$/.test(s.type) && s.name.toLowerCase() === 'tiles');
      if (!entry) fail('aucune tuile dans ce fichier');
      const hasZxy = t => ZXY.every(c => t.cols.includes(c));
      const tiles = tables.find(t => t.name === entry.name) || tables.find(t => hasZxy(t) && t.cols.includes('tile_data')) || tables.find(hasZxy);
      if (!tiles || !hasZxy(tiles)) fail('organisation des tuiles non reconnue');
      this.tiles = tiles;
      this.dataCol = 'tile_data';
      if (!tiles.cols.includes('tile_data')) {
        // Images partagées entre tuiles identiques : table « map » et table « images »
        const img = tables.find(t => t !== tiles && t.cols.includes('tile_data') && t.cols.some(c => !ZXY.includes(c) && c !== 'tile_data' && tiles.cols.includes(c)));
        if (!img) fail('organisation des tuiles non reconnue');
        this.images = img;
        this.link = img.cols.find(c => c !== 'tile_data' && tiles.cols.includes(c));
        this.imgKey = this.access(img, [this.link]);
        if (!this.imgKey) fail('index des images absent de ce fichier');
      }
      this.key = this.access(tiles, ZXY);
      if (tiles.withoutRowid && !this.key) fail('organisation des tuiles non reconnue');
      return this;
    }

    /** Façon la plus directe de retrouver une ligne : numéro de ligne, table triée ou index. */
    access(t, cols) {
      const db = this.db, starts = list => !!list && cols.every((_, i) => cols.includes(list[i]));
      if (t.withoutRowid) return starts(t.pk) ? { root: t.root, order: t.pk.slice(0, cols.length), whole: true } : null;
      if (cols.length === 1 && t.rowidCol === cols[0]) return { rowid: true };
      let auto = 0;
      for (const s of db.schema.filter(x => x.type === 'index' && x.tbl.toLowerCase() === t.name.toLowerCase())) {
        const list = s.sql ? (/\)\s*where\s/i.test(s.sql) ? null : keyCols(inParens(noComments(s.sql)))) : t.uniques[auto++];
        if (starts(list)) return { root: s.root, order: list.slice(0, cols.length) };
      }
      return null;
    }
    /** Ligne complète { colonne: valeur } ou null. */
    async find(t, key, want) {
      const db = this.db;
      let id;
      if (key.rowid) id = Object.values(want)[0];
      else {
        const p = await db.seek(key.root, key.order.map(c => want[c]));
        if (!p) return null;
        const r = db.record(p);
        if (key.whole) {
          const order = [...t.pk, ...t.cols.filter(c => !t.pk.includes(c))];
          return Object.fromEntries(order.map((c, i) => [c, r[i]]));
        }
        id = r[r.length - 1];
      }
      return this.row(t, id);
    }
    async row(t, id) {
      const p = await this.db.byRowid(t.root, id);
      if (!p) return null;
      const r = this.db.record(p);
      return Object.fromEntries(t.cols.map((c, i) => [c, c === t.rowidCol ? id : r[i]]));
    }
    /** Image d'une tuile (octets) ; y compté depuis le nord comme sur les cartes web, depuis le sud dans le fichier. */
    async tile(z, x, y) {
      const want = { zoom_level: z, tile_column: x, tile_row: 2 ** z - 1 - y };
      let r;
      if (this.key) r = await this.find(this.tiles, this.key, want);
      else {
        const id = this.rows && this.rows.get(`${z}/${x}/${want.tile_row}`);
        r = id === undefined || id === null ? null : await this.row(this.tiles, id);
      }
      if (r && this.images) r = await this.find(this.images, this.imgKey, { [this.link]: r[this.link] });
      return r && r.tile_data instanceof Uint8Array ? r.tile_data : null;
    }

    /** Vérifie le fichier et calcule ce qui manque dans ses métadonnées : zooms, emprise, format. */
    async inspect(onProgress) {
      const db = this.db, t = this.tiles, perZoom = new Map(), heads = [];   // heads : une tuile par niveau
      const note = (z, x, y) => {
        const b = perZoom.get(z);
        if (!b) { perZoom.set(z, [x, y, x, y]); heads.push([z, x, y]); }
        else { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
      };
      let first = null;
      if (this.key && this.key.order[0] === 'zoom_level') {
        // Premier enregistrement de chaque niveau, sans lire tout le fichier
        const ix = c => this.key.order.indexOf(c);
        for (let z = 0; z <= 30; z++) {
          const p = await db.seek(this.key.root, [z], true);
          if (!p) break;
          const r = db.record(p, 3);
          z = r[0];
          note(z, r[ix('tile_column')], r[ix('tile_row')]);
          if (!first) first = [z, r[ix('tile_column')], r[ix('tile_row')]];
        }
        // Emprise : toutes les tuiles du premier niveau (le moins chargé), dans l'ordre de l'index
        const z0 = first[0];
        for (let i = 0, key = [z0, -1, -1]; i < 5000; i++) {
          const p = await db.seek(this.key.root, key, true), r = p && db.record(p, 3);
          if (!r || r[0] !== z0) break;
          note(z0, r[ix('tile_column')], r[ix('tile_row')]);
          key = [z0, r[1], r[2] + 0.5];
        }
        this.partial = true;
      } else {
        const cols = ZXY.map(c => t.cols.indexOf(c)), upto = Math.max(...cols) + 1;
        const rows = this.key ? null : (this.rows = new Map());
        let n = 0;
        if (t.withoutRowid) {
          const o = ZXY.map(c => t.pk.indexOf(c));
          await db.scan(t.root, false, async c => { const r = db.record(await db.payload(c), 3); note(r[o[0]], r[o[1]], r[o[2]]); if (!first) first = o.map(i => r[i]); });
        } else await db.scan(t.root, true, async c => {
          // Les colonnes z/x/y sont avant l'image : le début de la ligne suffit (sinon, ligne entière)
          const early = upto <= t.cols.indexOf('tile_data') || !t.cols.includes('tile_data');
          const r = db.record(early ? c.d.subarray(c.at, c.at + c.local) : await db.payload(c), upto);
          const [z, x, y] = cols.map(i => r[i]);
          note(z, x, y);
          if (!first) first = [z, x, y];
          if (rows) rows.set(`${z}/${x}/${y}`, c.key);
          if (++n % 5000 === 0 && onProgress) onProgress(n);
        });
      }
      const zooms = [...perZoom.keys()].filter(z => Number.isInteger(z) && z >= 0).sort((a, b) => a - b);
      if (!zooms.length) fail('aucune tuile dans ce fichier');
      const img = await this.tile(first[0], first[1], 2 ** first[0] - 1 - first[2]);
      let format = img && sniff(img), schema;
      if (!format) {
        // Pas une image : tuile vectorielle, ou format inconnu
        const samples = [img];
        for (const [z, x, y] of heads.slice(1)) samples.push(await this.tile(z, x, 2 ** z - 1 - y));
        const names = await this.layerNames(samples);
        if (!names.length) fail('format des tuiles non reconnu');
        format = 'pbf';
        schema = global.VectorTiles.schemaOf(names);
      }
      const minZoom = zooms[0], maxZoom = zooms[zooms.length - 1];
      return { name: String(this.meta.name || '').trim(), attribution: String(this.meta.attribution || '').replace(/<[^>]*>/g, '').trim(), format, ...(schema ? { schema } : {}), minZoom, maxZoom, bounds: this.bounds(perZoom, minZoom, maxZoom) };
    }
    /** Couches d'une carte vectorielle : celles annoncées par le fichier et celles de quelques tuiles. */
    async layerNames(samples) {
      const names = new Set();
      try { (JSON.parse(this.meta.json).vector_layers || []).forEach(l => names.add(String(l.id))); } catch (e) { /* liste absente */ }
      for (const d of samples) {
        if (!d || !d.length) continue;
        try { (await global.VectorTiles.names(d)).forEach(n => names.add(n)); } catch (e) {
          if (/WebView/.test(e.message)) throw e;
          return [];
        }
      }
      return [...names];
    }
    /** Emprise [sud, ouest, nord, est] : métadonnée si elle est plausible, sinon d'après les tuiles lues. */
    bounds(perZoom, minZoom, maxZoom) {
      const b = String(this.meta.bounds || '').split(',').map(Number);
      if (b.length === 4 && b.every(Number.isFinite) && b[0] < b[2] && b[1] < b[3] && Math.abs(b[0]) <= 180.1 && Math.abs(b[3]) <= 90 && !(b[2] - b[0] > 359 && minZoom > 3)) return [b[1], b[0], b[3], b[2]];
      const z = this.partial ? minZoom : maxZoom, [x0, y0, x1, y1] = perZoom.get(z), n = 2 ** z;
      const lat = r => Math.atan(Math.sinh(Math.PI * (2 * r / n - 1))) * 180 / Math.PI;
      return [lat(y0), x0 / n * 360 - 180, lat(y1 + 1), (x1 + 1) / n * 360 - 180];
    }
  }

  // ---------- Stockage ----------
  // Base séparée : la base des photos garde sa version, une version plus ancienne de l'application la relit toujours.
  let dbp = null;
  function open() {
    dbp = dbp || new Promise((resolve, reject) => {
      const r = indexedDB.open('rtkterrain-mbtiles', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('chunks'); r.result.createObjectStore('info'); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { dbp = null; reject(r.error); };
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode), r = fn(t.objectStore(store));
      t.oncomplete = () => resolve(r ? r.result : undefined);
      t.onerror = t.onabort = () => reject(t.error || new Error('stockage refusé'));
    });
  }
  const range = id => IDBKeyRange.bound([id, 0], [id, Infinity]);
  const maps = new Map();

  const Mbtiles = {
    /** Copie un fichier dans l'application. onProgress(octets copiés, total) ; stop() => true pour annuler. */
    async add(id, file, onProgress, stop) {
      // Contrôle du fichier d'origine avant la copie : une erreur ne coûte pas une longue attente
      await new Map_(file).open();
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate().catch(() => null);
        if (e && e.quota && e.quota - e.usage < file.size * 1.05) fail('place insuffisante sur l’appareil');
      }
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      try {
        let n = 0;
        for (let off = 0; off < file.size; off += CHUNK) {
          if (stop && stop()) fail('import annulé');
          const data = new Blob([await file.slice(off, off + CHUNK).arrayBuffer()]);
          await tx('chunks', 'readwrite', s => s.put(data, [id, n]));
          n++;
          if (onProgress) onProgress(Math.min(off + CHUNK, file.size), file.size);
        }
        const map = await new Map_(await this.blob(id)).open();
        const info = await map.inspect();
        await tx('info', 'readwrite', s => s.put({ size: file.size, chunks: n, rows: map.rows }, id));
        maps.set(id, Promise.resolve(map));
        return { ...info, size: file.size };
      } catch (e) {
        await this.remove(id).catch(() => {});
        throw e && e.name === 'QuotaExceededError' ? new Error('place insuffisante sur l’appareil') : e;
      }
    },
    async blob(id) { return new Blob(await tx('chunks', 'readonly', s => s.getAll(range(id)))); },
    /** Carte prête à lire ; erreur si son fichier n'est pas sur cet appareil. */
    get(id) {
      if (!maps.has(id)) {
        const p = (async () => {
          const info = await tx('info', 'readonly', s => s.get(id));
          if (!info) fail('fichier absent de cet appareil');
          return new Map_(await this.blob(id), info.rows).open();
        })();
        p.catch(() => maps.delete(id));
        maps.set(id, p);
      }
      return maps.get(id);
    },
    async remove(id) {
      maps.delete(id);
      await tx('chunks', 'readwrite', s => s.delete(range(id)));
      await tx('info', 'readwrite', s => s.delete(id));
    },
    /** Efface les copies sans carte associée (import interrompu par une fermeture de l'application). */
    async prune(ids) {
      const keep = new Set(ids);
      const found = new Set((await tx('chunks', 'readonly', s => s.getAllKeys())).map(k => k[0]));
      for (const id of found) if (!keep.has(id)) await this.remove(id);
    },
    /** Couche Leaflet. */
    layer(id, opts) {
      if (opts.schema) return global.VectorTiles.layer(() => Mbtiles.get(id), opts);
      const layer = new (L.GridLayer.extend({
        createTile(c, done) {
          const img = document.createElement('img');
          img.alt = '';
          img.setAttribute('role', 'presentation');
          Mbtiles.get(id).then(m => m.tile(c.z, c.x, c.y)).then(d => {
            if (!d) { done(null, img); return; }
            const u = URL.createObjectURL(new Blob([d], { type: TYPES[sniff(d)] || 'image/png' }));
            img.onload = () => { URL.revokeObjectURL(u); done(null, img); };
            img.onerror = e => { URL.revokeObjectURL(u); done(e, img); };
            img.src = u;
          }).catch(e => done(e, img));
          return img;
        }
      }))(opts);
      return layer;
    },
    _Map: Map_
  };
  global.Mbtiles = Mbtiles;
})(window);
