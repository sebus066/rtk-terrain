/* RTK Terrain : interface commune Mac (Electron), Android (WebView) et iPhone (WKWebView).
 * Contrat natif :
 *   JS -> natif : window.native.connect(json), disconnect(), listPorts(), saveFile(json), sendRaw(texte)
 *   natif -> JS : window.postMessage({__native:true, type, payload}, '*')
 *       type 'nmea'   payload = ligne NMEA
 *       type 'status' payload = {connected:boolean, text:string}
 *       type 'ports'  payload = [{id, name}]
 *       type 'ntrip'  payload = {state:'off'|'connecting'|'streaming'|'retry'|'error', rtcmBytes:number, text?:string}
 *       type 'toast'  payload = texte
 * Sans natif (navigateur), la source « Démonstration » est utilisée.
 */
(function () {
  'use strict';

  const STORE_KEY = 'centipedemap.v1';
  const CFG_KEY = 'centipedemap.cfg';
  const STALE_MS = 3000;          // au-delà, les données sont considérées figées
  const $ = id => document.getElementById(id);
  const native = window.native || null;
  // iPhone et iPad : ni USB série ni Bluetooth classique (limites d'iOS) ; restent le Bluetooth BLE et le Wi-Fi (TCP)
  const isIOS = !!(native && native.platform === 'ios');
  const fmt = (v, d) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toFixed(d));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  // Points d'extension utilisés par tools.js (outils de terrain)
  const hooks = { tick: [], gga: [], pointSaved: [], pointRow: [], pointsRendered: [], captureMeta: [], projectChanged: [], dataChanged: [], nextName: [], pointClicked: [] };
  const fire = (name, ...args) => hooks[name].forEach(fn => {
    try { fn(...args); } catch (e) { console.error(`hook ${name}`, e); }
  });

  // ---------- Stockage des projets ----------
  let db = load();
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE_KEY));
      if (d && Array.isArray(d.projects)) return d;
    } catch (e) { /* stockage absent ou corrompu : on repart à zéro */ }
    return { projects: [], activeId: null };
  }
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(db));
      fire('dataChanged');
    } catch (e) {
      // Quota dépassé : les points déjà enregistrés restent disponibles
      toast('Stockage du navigateur plein : exporte tes projets');
    }
  }
  const active = () => db.projects.find(p => p.id === db.activeId) || null;
  // Nombre de mesures ponctuelles (les anciennes positions de suivi ne sont pas comptées ici)
  const pointCount = p => p.points.filter(q => q.kind !== 'track').length;

  // ---------- Configuration (persistée, saisie dans le panneau ⚙) ----------
  const APP_NAME = 'RTK Terrain';
  const CFG_DEFAULTS = {
    source: isIOS ? 'bt' : native ? 'usb' : 'demo', receiver: 'unicore', baseLayer: 'plan', onboarded: false, usbPort: '', baud: '115200', tcpHost: '192.168.4.1', tcpPort: '9001',
    autoConnect: true, autoConfigure: true, ntripOn: true, ntripHost: 'crtk.net', ntripPort: '2101', ntripMount: 'NEAR',
    ntripUser: 'centipede', ntripPass: 'centipede', exportCrs: 'l93', antHeight: '0.000', btDevice: '', phoneGps: true, coordFmt: 'dd'
  };
  const CFG_FIELDS = ['receiver', 'source', 'usbPort', 'btDevice', 'baud', 'tcpHost', 'tcpPort', 'autoConnect', 'autoConfigure', 'ntripOn', 'ntripHost', 'ntripPort', 'ntripMount', 'ntripUser', 'ntripPass', 'exportCrs', 'antHeight', 'phoneGps', 'coordFmt'];
  let cfg = loadCfg();
  function loadCfg() {
    try { return { ...CFG_DEFAULTS, ...JSON.parse(localStorage.getItem(CFG_KEY) || '{}') }; } catch (e) { return { ...CFG_DEFAULTS }; }
  }
  /** Position affichée dans le format choisi (Outils › Position en direct). */
  const coordText = (lat, lon) => window.Coords.format(lat, lon, cfg.coordFmt);
  function applyCfgToForm() {
    CFG_FIELDS.forEach(k => {
      const el = $(k);
      if (!el || k === 'usbPort' || k === 'btDevice') return;   // listes des ports et modules remplies plus tard
      if (el.type === 'checkbox') el.checked = !!cfg[k];
      else el.value = cfg[k];
    });
    toggleSourceBoxes();
  }
  function readFormToCfg() {
    CFG_FIELDS.forEach(k => {
      const el = $(k);
      if (!el) return;
      if (k === 'usbPort') { cfg.usbPort = el.value; return; }
      if (k === 'btDevice') { if (el.value) cfg.btDevice = el.value; return; }
      cfg[k] = el.type === 'checkbox' ? el.checked : el.value;
    });
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  }
  function toggleSourceBoxes() {
    const v = $('source').value;
    $('usbBox').classList.toggle('hidden', v !== 'usb');
    $('tcpBox').classList.toggle('hidden', v !== 'tcp');
    $('btBox').classList.toggle('hidden', v !== 'bt');
    $('unicoreBox').classList.toggle('hidden', $('receiver').value !== 'unicore');
    ['zenithBox', 'btnZenithBt', 'btnCorrZenith'].forEach(id => $(id).classList.toggle('hidden', $('receiver').value !== 'zenith60'));
  }

  // ---------- Carte ----------
  // Zoom jusqu'au niveau 22 : au-delà du niveau natif des tuiles, celles-ci sont agrandies
  const map = L.map('map', { maxZoom: 22 }).setView([46.6, 2.5], 6);

  // Tuiles gardées dans le stockage de l'application : la carte déjà vue reste affichée sans réseau.
  // « bulk » : couche que l'on peut enregistrer d'avance pour le hors connexion (IGN, licence ouverte).
  const TILE_CACHE_MAX = 30000;
  let tilePuts = 0, tileCacheFull = false;
  const tileKey = url => url.replace(/^https:\/\/[abc]\./, 'https://');
  const CachedLayer = L.TileLayer.extend({
    createTile(coords, done) {
      const img = document.createElement('img');
      img.alt = '';
      img.setAttribute('role', 'presentation');
      const url = this.getTileUrl(coords);
      const show = blob => {
        const u = URL.createObjectURL(blob);
        img.onload = () => { URL.revokeObjectURL(u); done(null, img); };
        img.onerror = e => { URL.revokeObjectURL(u); done(e, img); };
        img.src = u;
      };
      const direct = () => { img.onload = () => done(null, img); img.onerror = e => done(e, img); img.src = url; };
      Store.get('tiles', tileKey(url)).then(blob => {
        if (blob) { show(blob); return; }
        fetch(url, { mode: 'cors' }).then(r => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.blob();
        }).then(b => {
          show(b);
          if (!tileCacheFull) {
            Store.put('tiles', tileKey(url), b).catch(() => { tileCacheFull = true; });
            if (++tilePuts % 200 === 0) Store.count('tiles').then(n => { tileCacheFull = n > TILE_CACHE_MAX; });
          }
        }).catch(direct);
      }).catch(direct);
      return img;
    }
  });
  const tiles = (url, opts) => new CachedLayer(url, opts);
  // WMS découpé en tuiles par Leaflet, gardées dans le même cache que les autres
  // Adresse calculée sans la carte (grille Web Mercator), pour pouvoir aussi l'enregistrer d'avance
  const MERC = 20037508.342789244;
  const CachedWms = L.TileLayer.WMS.extend({
    createTile: CachedLayer.prototype.createTile,
    getTileUrl(c) { return this.tileUrlAt(c.x, c.y, c.z); },
    tileUrlAt(x, y, z) {
      const size = 2 * MERC / 2 ** z, minx = -MERC + x * size, maxy = MERC - y * size;
      const p = { ...this.wmsParams, width: 256, height: 256 };
      delete p.crs; delete p.srs;
      p[parseFloat(this.wmsParams.version) >= 1.3 ? 'crs' : 'srs'] = 'EPSG:3857';
      const up = this.options.uppercase;
      return this._url + L.Util.getParamString(p, this._url, up) + (up ? '&BBOX=' : '&bbox=') + [minx, maxy - size, minx + size, maxy].join(',');
    }
  });

  const osm = tiles('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 22, maxNativeZoom: 19, attribution: '&copy; OpenStreetMap'
  });
  const topo = tiles('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 22, maxNativeZoom: 17, subdomains: 'abc', attribution: '&copy; OpenTopoMap (CC-BY-SA)'
  });

  // Couches IGN (Géoplateforme) : plan, orthophotos et cadastre, chacune dans son panneau pour gérer l'ordre
  map.createPane('orthoPane').style.zIndex = 210;
  map.createPane('cadastrePane').style.zIndex = 220;
  const IGN_WMTS = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&TILEMATRIXSET=PM';
  const ign = (layer, format, opts) => tiles(`${IGN_WMTS}&LAYER=${layer}&STYLE=normal&FORMAT=${format}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`,
    { maxZoom: 22, maxNativeZoom: 19, attribution: '&copy; IGN', bulk: true, ...opts });
  const plan = ign('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png', { maxNativeZoom: 19, label: 'Plan IGN' });
  const ortho = ign('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg', { pane: 'orthoPane', label: 'Photo aérienne IGN' });
  const cadastre = ign('CADASTRALPARCELS.PARCELLAIRE_EXPRESS', 'image/png', { pane: 'cadastrePane', label: 'Cadastre IGN' });
  const baseLayers = { osm, topo, plan };
  const overlays = { ortho, cadastre };

  // Couches ajoutées par l'utilisateur : WMS, WMTS (grille Web Mercator) ou XYZ, en superposition
  map.createPane('customPane').style.zIndex = 230;
  const CUSTOM_KEY = 'rtkterrain.customLayers';
  let customDefs = [], customRead = true;
  try { customDefs = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]'); } catch (e) { customDefs = []; customRead = false; }
  const customLive = new Map();     // id -> couche Leaflet
  const saveCustom = () => localStorage.setItem(CUSTOM_KEY, JSON.stringify(customDefs));
  const sep = url => (url.includes('?') ? (/[?&]$/.test(url) ? '' : '&') : '?');
  function buildCustom(d) {
    const opts = { pane: 'customPane', maxZoom: 22, maxNativeZoom: Number(d.maxZoom) || 19, opacity: (d.opacity ?? 80) / 100, attribution: d.name };
    if (d.kind === 'mbtiles') {
      // En dessous du premier niveau du fichier, les tuiles sont réduites sur 2 niveaux au plus (au-delà, il en faudrait trop)
      return window.Mbtiles.layer(d.id, { ...opts, attribution: esc(d.attribution || d.name), minZoom: Math.max(0, d.minZoom - 2), minNativeZoom: d.minZoom,
        ...(d.format === 'pbf' ? { schema: d.schema || 'libre', dataMin: d.minZoom, dataMax: d.maxZoom, maxNativeZoom: undefined } : {}) });
    }
    if (d.kind === 'wms') {
      return new CachedWms(d.url, {
        ...opts, layers: d.layers, styles: d.style || '', format: d.format || 'image/png', transparent: d.format !== 'image/jpeg',
        version: d.version || '1.3.0', uppercase: true
      });
    }
    if (d.kind === 'wmts') {
      const url = `${d.url}${sep(d.url)}SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${encodeURIComponent(d.layers)}` +
        `&STYLE=${encodeURIComponent(d.style || 'normal')}&FORMAT=${encodeURIComponent(d.format || 'image/png')}` +
        `&TILEMATRIXSET=${encodeURIComponent(d.matrixSet || 'PM')}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
      return tiles(url, opts);
    }
    // XYZ : {z}/{x}/{y}, {s} pour les sous-domaines ; {TileMatrix}/{TileCol}/{TileRow} acceptés (gabarit WMTS REST)
    const url = d.url.replace(/\{TileMatrix\}/gi, '{z}').replace(/\{TileCol\}/gi, '{x}').replace(/\{TileRow\}/gi, '{y}');
    return tiles(url, { ...opts, subdomains: 'abc' });
  }
  function customLayer(d) {
    if (!customLive.has(d.id)) customLive.set(d.id, buildCustom(d));
    return customLive.get(d.id);
  }
  function showCustom(d, on) {
    d.on = !!on;
    saveCustom();
    if (on) customLayer(d).addTo(map);
    else if (customLive.has(d.id)) map.removeLayer(customLive.get(d.id));
  }
  const customListeners = [];
  const customChanged = () => customListeners.forEach(fn => fn());
  const customApi = {
    list: () => customDefs.slice(),
    add(d) { const def = { id: uid(), opacity: 80, on: true, ...d }; customDefs.push(def); showCustom(def, true); customChanged(); return def; },
    remove(id) {
      const i = customDefs.findIndex(d => d.id === id);
      if (i < 0) return;
      const d = customDefs[i];
      if (customLive.has(id)) { map.removeLayer(customLive.get(id)); customLive.delete(id); }
      customDefs.splice(i, 1);
      saveCustom();
      customChanged();
      if (d.kind === 'mbtiles') window.Mbtiles.remove(id).catch(() => {});
    },
    /** Couche Leaflet d'essai (non enregistrée), pour la carte hors connexion et l'aperçu. */
    build: buildCustom,
    get: id => customLive.get(id),
    onChange: fn => customListeners.push(fn)
  };
  // Fond par défaut : Plan IGN (service public gratuit, prévu pour les applications)
  let currentBase = baseLayers[cfg.baseLayer] || plan;
  currentBase.addTo(map);
  customDefs.filter(d => d.on).forEach(d => customLayer(d).addTo(map));
  // Copies restées d'un import interrompu (seulement si la liste des couches a bien été relue)
  if (customRead && window.indexedDB) setTimeout(() => window.Mbtiles.prune(customDefs.filter(d => d.kind === 'mbtiles').map(d => d.id)).catch(() => {}), 3000);

  // Panneau « Couches » : fond de carte + superpositions avec curseur de fondu
  function saveOverlay(name, change) {
    const all = cfg.overlays || {};
    cfg.overlays = { ...all, [name]: { ...all[name], ...change } };
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  }
  const LayerPanel = L.Control.extend({
    options: { position: 'topright' },
    onAdd() {
      const div = L.DomUtil.create('div', 'layer-panel');
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      div.innerHTML = `
        <button type="button" class="layer-toggle">Couches</button>
        <div class="layer-body">
        <strong>Fond de carte</strong>
        <label><input type="radio" name="base" value="plan"> Plan IGN</label>
        <label><input type="radio" name="base" value="osm"> OpenStreetMap</label>
        <label><input type="radio" name="base" value="topo"> OpenTopoMap</label>
        <strong>Superpositions</strong>
        <label><input type="checkbox" data-ov="ortho"> Photo aérienne IGN (très précise)</label>
        <input type="range" min="0" max="100" value="70" data-fade="ortho" disabled title="Fondu">
        <label><input type="checkbox" data-ov="cadastre"> Cadastre IGN</label>
        <input type="range" min="0" max="100" value="80" data-fade="cadastre" disabled title="Fondu">
        <div class="custom-ov"></div>
        </div>`;
      const box = div.querySelector('.custom-ov');
      const renderCustom = () => {
        box.innerHTML = customDefs.length ? '<strong>Mes couches</strong>' : '';
        customDefs.forEach(d => {
          const lab = document.createElement('label');
          lab.innerHTML = `<input type="checkbox"${d.on ? ' checked' : ''}> ${esc(d.name)} <small>${esc(d.kind.toUpperCase())}</small>`;
          const sl = document.createElement('input');
          Object.assign(sl, { type: 'range', min: 0, max: 100, value: d.opacity ?? 80, title: 'Fondu', disabled: !d.on });
          lab.querySelector('input').addEventListener('change', e => { showCustom(d, e.target.checked); sl.disabled = !e.target.checked; });
          sl.addEventListener('input', () => { d.opacity = Number(sl.value); saveCustom(); if (customLive.has(d.id)) customLive.get(d.id).setOpacity(d.opacity / 100); });
          box.append(lab, sl);
        });
      };
      renderCustom();
      customListeners.push(renderCustom);
      div.querySelector('.layer-toggle').addEventListener('click', () => div.classList.toggle('open'));
      div.querySelectorAll('input[name="base"]').forEach(r => {
        r.checked = baseLayers[r.value] === currentBase;
      });
      div.querySelectorAll('input[name="base"]').forEach(r => r.addEventListener('change', () => {
        map.removeLayer(currentBase);
        currentBase = baseLayers[r.value];
        cfg.baseLayer = r.value;
        localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
        currentBase.addTo(map);
        currentBase.bringToBack();
      }));
      div.querySelectorAll('input[data-ov]').forEach(cb => cb.addEventListener('change', () => {
        const name = cb.dataset.ov;
        const slider = div.querySelector(`input[data-fade="${name}"]`);
        slider.disabled = !cb.checked;
        if (cb.checked) overlays[name].addTo(map);
        else map.removeLayer(overlays[name]);
        saveOverlay(name, { on: cb.checked });
      }));
      div.querySelectorAll('input[data-fade]').forEach(sl => sl.addEventListener('input', () => {
        overlays[sl.dataset.fade].setOpacity(sl.value / 100);
        saveOverlay(sl.dataset.fade, { opacity: Number(sl.value) });
      }));
      // Superpositions retrouvées à la réouverture, avec leur fondu
      Object.keys(overlays).forEach(name => {
        const saved = (cfg.overlays || {})[name] || {};
        const cb = div.querySelector(`input[data-ov="${name}"]`), sl = div.querySelector(`input[data-fade="${name}"]`);
        if (Number.isFinite(saved.opacity)) sl.value = saved.opacity;
        overlays[name].setOpacity(sl.value / 100);
        cb.checked = !!saved.on;
        sl.disabled = !cb.checked;
        if (cb.checked) overlays[name].addTo(map);
      });
      return div;
    }
  });
  map.addControl(new LayerPanel());
  const pointsLayer = L.layerGroup().addTo(map);
  const trackLayer = L.layerGroup().addTo(map);
  const liveMarker = L.circleMarker([0, 0], { radius: 7, color: '#fff', weight: 2, fillColor: '#e53935', fillOpacity: 1 });
  const accCircle = L.circle([0, 0], { radius: 0, color: '#e53935', weight: 1, fillOpacity: 0.08 });
  let firstFix = true;

  // ---------- Etat du module et de la correction ----------
  const live = { gga: null, gst: null, gsa: null, rmc: null, ggaLine: null, gstLine: null, connected: false };
  const sys = {
    source: 'demo',                                  // demo | usb | tcp
    module: 'off',                                   // off | connecting | on
    count: 0, hz: 0,                                 // trames NMEA reçues dans la seconde
    lastNmeaAt: 0,
    lastGgaAt: 0,                                    // dernière position (phrase GGA)
    phoneAt: 0,                                      // dernière position du GPS du téléphone (relais, Android)
    ntrip: { state: 'off', bytes: 0, kbps: 0 },
    prevBytes: 0
  };
  let capture = null;
  let demoTimer = null;

  // ---------- Utilitaires ----------
  let toastTimer = null;
  function toast(text, ms) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 3000);
  }

  /** Bouton à double clic : le premier clic arme, le second exécute l'action. */
  function confirmButton(btn, action) {
    const label = btn.textContent;
    const wasDanger = btn.classList.contains('danger');
    let timer = null;
    // Le bouton armé passe en rouge et garde sa largeur, pour que le second appui tombe dessus
    const disarm = () => {
      btn.dataset.armed = '';
      btn.textContent = label;
      btn.style.minWidth = '';
      if (!wasDanger) btn.classList.remove('danger');
    };
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (btn.dataset.armed !== '1') {
        btn.style.minWidth = btn.offsetWidth + 'px';
        btn.dataset.armed = '1';
        btn.textContent = 'Confirmer ?';
        btn.classList.add('danger');
        timer = setTimeout(disarm, 8000);
        return;
      }
      clearTimeout(timer);
      disarm();
      action();
    });
  }

  // ---------- Hauteur de canne ----------
  /** « 1,8 » ou « 1.8 » vers un nombre entre 0 et 20 m ; null si la saisie n'est pas valable. */
  function parseHeight(text) {
    const t = String(text ?? '').trim().replace(',', '.');
    const v = t === '' ? NaN : Number(t);
    return Number.isFinite(v) && v >= 0 && v <= 20 ? v : null;
  }

  function renderHeight() {
    const h = parseHeight(cfg.antHeight);
    // Orange tant qu'aucune hauteur n'est saisie : l'altitude serait celle de l'antenne posée au sol
    $('antHeight').classList.toggle('zero', !h);
  }

  function setHeight(value) {
    cfg.antHeight = value.toFixed(3);
    $('antHeight').value = cfg.antHeight;
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    renderHeight();
  }

  let heightDone = null;
  function openHeight(title, value, done) {
    heightDone = done;
    $('heightTitle').textContent = title;
    $('heightValue').value = value === null || value === undefined ? '' : Number(value).toFixed(3);
    $('dlgHeight').returnValue = '';   // sinon « Retour » rejouerait la validation précédente
    $('dlgHeight').showModal();
    $('heightValue').select();
  }
  $('dlgHeight').addEventListener('close', () => {
    if ($('dlgHeight').returnValue !== 'ok') return;
    const v = parseHeight($('heightValue').value);
    if (v === null) { toast('Hauteur non valable (0 à 20 m)'); return; }
    if (heightDone) heightDone(v);
  });
  $('antHeight').addEventListener('change', () => {
    const v = parseHeight($('antHeight').value);
    if (v === null) { toast('Hauteur non valable (0 à 20 m)'); $('antHeight').value = cfg.antHeight; return; }
    setHeight(v);
  });

  // ---------- Types de points ----------
  const TYPES_KEY = 'centipedemap.types';
  const typeStore = loadTypes();
  function loadTypes() {
    const base = { current: PointTypes.DEFAULT, favorites: [], recent: [], custom: [] };
    try { return { ...base, ...JSON.parse(localStorage.getItem(TYPES_KEY) || '{}') }; } catch (e) { return base; }
  }
  const saveTypes = () => localStorage.setItem(TYPES_KEY, JSON.stringify(typeStore));
  const allTypes = () => [...PointTypes.BUILTIN, ...typeStore.custom];
  const typeByCode = code => allTypes().find(t => t.code === code) || PointTypes.BUILTIN[0];
  const groupOf = id => PointTypes.GROUPS.find(g => g.id === id) || PointTypes.GROUPS[PointTypes.GROUPS.length - 1];
  const currentType = () => typeByCode(typeStore.current);
  /** Pastille du type : pictogramme de la catégorie ou du type, sinon son abréviation. */
  const symbol = t => {
    const icon = window.PointIcons && PointIcons.iconSvg(t.code, t.group);
    return `<span class="pt-sym ${esc(t.shape || 'round')}" style="--c:${esc(t.color || '#64748b')}">${icon || esc(t.prefix || 'P')}</span>`;
  };
  /** Attributs de type enregistrés avec chaque point (ils restent même si le catalogue change). */
  const typeFields = t => ({
    type_code: t.code, type: t.label, categorie: groupOf(t.group).label, reseau: t.reseau || '',
    nature_pcrs: t.nature || '', color: t.color, shape: t.shape, prefix: t.prefix
  });
  /** Type d'un point enregistré (les anciens points sans type sont des points topographiques). */
  const typeOfPoint = pt => {
    if (!pt.type_code) return PointTypes.BUILTIN[0];
    const known = allTypes().find(t => t.code === pt.type_code);
    return { code: pt.type_code, group: known ? known.group : null, label: pt.type, color: pt.color, shape: pt.shape, prefix: pt.prefix };
  };

  function renderTypeButtons() {
    const t = currentType();
    ['btnType', 'dockType', 'ctType'].forEach(id => {
      $(id).innerHTML = `${symbol(t)}<span class="type-name">${esc(t.label)}</span><span class="type-change">Changer</span>`;
    });
  }

  let nameIsAuto = true;
  let pickerDone = null;
  const plain = text => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function renderPicker() {
    const query = plain($('typeSearch').value.trim());
    const types = allTypes();
    const item = t => `<div class="type-item"><button type="button" class="type-pick" data-code="${esc(t.code)}">${symbol(t)}<span>${esc(t.label)}</span></button>` +
      `<button type="button" class="type-star${typeStore.favorites.includes(t.code) ? ' on' : ''}" data-star="${esc(t.code)}" aria-label="Favori">★</button></div>`;
    const section = (title, list) => (list.length ? `<h4>${esc(title)}</h4><div class="type-grid">${list.map(item).join('')}</div>` : '');
    let html;
    if (query) {
      const found = types.filter(t => plain(`${t.label} ${groupOf(t.group).label} ${t.prefix}`).includes(query));
      html = section('Résultats', found) || '<p class="muted">Aucun type trouvé. Tu peux l’ajouter ci-dessous.</p>';
    } else {
      const pick = codes => codes.map(c => types.find(t => t.code === c)).filter(Boolean);
      // Catégories repliables : seule celle du type en cours est ouverte la première fois, puis l'état est retenu
      const open = typeStore.openGroups || [currentType().group];
      const fold = (g, list) => (list.length
        ? `<details class="type-group" data-group="${esc(g.id)}"${open.includes(g.id) ? ' open' : ''}>` +
          `<summary>${symbol({ group: g.id, color: g.color, shape: 'round' })}<span class="tg-name">${esc(g.label)}</span>` +
          `<span class="tg-count">${list.length}</span></summary><div class="type-grid">${list.map(item).join('')}</div></details>`
        : '');
      html = section('Favoris', pick(typeStore.favorites)) + section('Récents', pick(typeStore.recent)) +
        `<div class="type-groups-head"><h4>Catégories</h4><button type="button" class="small" data-fold="1">Tout replier</button></div>` +
        PointTypes.GROUPS.map(g => fold(g, types.filter(t => t.group === g.id))).join('');
    }
    $('typeList').innerHTML = html;
  }
  // Ouvrir ou fermer une catégorie est retenu pour la prochaine fois
  $('typeList').addEventListener('toggle', e => {
    if (!e.target.matches || !e.target.matches('details.type-group')) return;
    typeStore.openGroups = [...$('typeList').querySelectorAll('details.type-group[open]')].map(d => d.dataset.group);
    saveTypes();
  }, true);

  function openPicker(done) {
    pickerDone = done;
    $('typeSearch').value = '';
    renderPicker();
    $('dlgType').showModal();
    $('typeList').scrollTop = 0;
    $('btnCloseType').focus();     // évite d'ouvrir le clavier du téléphone
  }

  function chooseCurrentType(code) {
    if (multi && multi.typeCode !== code) abortMulti('Type changé : mesure en plusieurs points abandonnée.');
    typeStore.current = code;
    saveTypes();
    renderTypeButtons();
    $('ptMulti').checked = true;
    applyTypeEpochs();
    updateMultiUi();
    const p = active();
    if (p && nameIsAuto) $('ptName').value = nextName(p);
  }

  ['btnType', 'dockType', 'ctType'].forEach(id => $(id).addEventListener('click', () => openPicker(chooseCurrentType)));
  $('typeSearch').addEventListener('input', renderPicker);
  $('btnCloseType').addEventListener('click', () => $('dlgType').close());
  $('typeList').addEventListener('click', e => {
    if (e.target.closest('[data-fold]')) {
      $('typeList').querySelectorAll('details.type-group[open]').forEach(d => { d.open = false; });
      typeStore.openGroups = [];
      saveTypes();
      return;
    }
    const star = e.target.closest('[data-star]');
    if (star) {
      const code = star.dataset.star;
      const i = typeStore.favorites.indexOf(code);
      if (i >= 0) typeStore.favorites.splice(i, 1);
      else typeStore.favorites.push(code);
      saveTypes();
      renderPicker();
      return;
    }
    const pick = e.target.closest('[data-code]');
    if (!pick) return;
    $('dlgType').close();
    if (pickerDone) pickerDone(pick.dataset.code);
  });
  PointTypes.GROUPS.forEach(g => $('customGroup').add(new Option(g.label, g.id)));
  $('customGroup').value = 'DIV';
  $('btnAddType').addEventListener('click', () => {
    const label = $('customName').value.trim();
    if (!label) { toast('Donne un nom au type'); return; }
    const group = groupOf($('customGroup').value);
    const prefix = plain(label).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map(w => w[0]).join('').slice(0, 3).toUpperCase() || 'X';
    const type = { code: `PERSO_${uid().toUpperCase()}`, label, group: group.id, prefix, reseau: '', nature: '', shape: 'round', color: group.color };
    typeStore.custom.push(type);
    saveTypes();
    $('customName').value = '';
    $('dlgType').close();
    if (pickerDone) pickerDone(type.code);
  });
  $('ptName').addEventListener('input', () => { nameIsAuto = !$('ptName').value.trim(); });

  // ---------- Projets et points ----------
  function renderProjects() {
    const sel = $('projectSelect');
    sel.innerHTML = '';
    if (!db.projects.length) sel.add(new Option('Aucun projet : crée-en un', ''));
    db.projects.forEach(p => sel.add(new Option(`${p.name} (${pointCount(p)})`, p.id)));
    sel.value = db.activeId || '';
  }

  function fitProject() {
    const p = active();
    const pts = p ? p.points.filter(q => q.kind !== 'track') : [];
    if (!pts.length) return;
    map.fitBounds(L.latLngBounds(pts.map(q => [q.lat, q.lon])).pad(0.3), { maxZoom: 19 });
  }

  /** Trace enregistrée par une ancienne version (le suivi en temps réel a été retiré) : toujours affichée. */
  function drawTrack(p) {
    trackLayer.clearLayers();
    const pts = p ? p.points.filter(q => q.kind === 'track') : [];
    if (!p) fire('pointsRendered', null);
    if (pts.length) L.polyline(pts.map(q => [q.lat, q.lon]), { color: '#e53935', weight: 3, opacity: 0.85 }).addTo(trackLayer);
  }

  /** Altitude affichée : au sol si la hauteur de canne est connue ; IGN69 si calculable, sinon celle du module. */
  function altitudeText(pt) {
    const known = typeof pt.h_antenne === 'number';
    const pole = known ? pt.h_antenne : 0;
    const z = Geoid.ign69(pt.lat, pt.lon, pt.h_ellips);
    const where = known ? 'sol' : 'antenne';
    if (z !== null) return `IGN69 ${where} ${(z - pole).toFixed(3)} m`;
    return pt.alt_msl === null || pt.alt_msl === undefined ? 'Alt. —' : `Alt. module ${where} ${(pt.alt_msl - pole).toFixed(3)} m`;
  }

  const FIX_TONE = { 4: 'green', 5: 'orange', 2: 'yellow', 1: 'yellow', 6: 'yellow', 0: 'red' };

  function renderPoints() {
    pointsLayer.clearLayers();
    const list = $('pointRows');
    list.innerHTML = '';
    const p = active();
    drawTrack(p);
    const count = p ? pointCount(p) : 0;
    $('ptCount').textContent = count;
    $('pointsEmpty').classList.toggle('hidden', count > 0);
    if (!p) { $('ptName').value = ''; return; }
    // Le plus récent en haut
    p.points.filter(q => q.kind !== 'track').slice().reverse().forEach(pt => {
      const type = typeOfPoint(pt);
      // Arbre : houppier dessiné à sa taille réelle, comme sur les plans de géomètre
      const crown = Number(String((pt.attrs || {}).houppier ?? '').replace(',', '.'));
      if (crown > 0 && crown < 60) {
        L.circle([pt.lat, pt.lon], { radius: crown / 2, color: type.color || '#4d7c0f', weight: 1.5, fillOpacity: 0.15, interactive: false }).addTo(pointsLayer);
      }
      L.marker([pt.lat, pt.lon], { icon: L.divIcon({ className: 'pt-icon', html: symbol(type), iconSize: [22, 22], iconAnchor: [11, 11] }) })
        .bindTooltip(`${esc(pt.name)} · ${esc(type.label)}`)
        .on('click', () => fire('pointClicked', pt))
        .addTo(pointsLayer);

      const li = document.createElement('li');
      li.className = 'point';
      li.innerHTML = `
        <div class="point-head"><b>${esc(pt.name)}</b><span class="badge" data-tone="${FIX_TONE[pt.fix_q] || 'grey'}">${esc(pt.fix)}</span></div>
        <button type="button" class="point-type" title="Changer le type">${symbol(type)}<span>${esc(type.label)}</span></button>
        ${pt.notes ? `<div class="point-note">${esc(pt.notes)}</div>` : ''}
        <div class="point-coords">${esc(coordText(pt.lat, pt.lon))}</div>
        <button type="button" class="point-height" title="Changer la hauteur de canne">Canne ${typeof pt.h_antenne === 'number' ? `${pt.h_antenne.toFixed(3)} m` : 'non renseignée'}</button>
        <div class="point-meta">${altitudeText(pt)} · ${pt.saisi ? 'coordonnées saisies, non mesuré' : `Précision ${fmt(pt.h_acc, 3)} m · ${fmt(pt.sats, 0)} sat. · ${pt.epochs || 1} époques`}</div>`;
      const btn = document.createElement('button');
      btn.className = 'small';
      btn.textContent = 'Supprimer';
      confirmButton(btn, () => removePoint(pt.id));
      li.querySelector('.point-head').appendChild(btn);
      li.querySelector('.point-height').addEventListener('click', e => {
        e.stopPropagation();
        openHeight(`Hauteur de canne de ${pt.name}`, pt.h_antenne ?? parseHeight(cfg.antHeight), v => {
          pt.h_antenne = v;
          save();
          renderPoints();
          toast(`${pt.name} : canne ${v.toFixed(3)} m`);
        });
      });
      li.querySelector('.point-type').addEventListener('click', e => {
        e.stopPropagation();
        openPicker(code => {
          Object.assign(pt, typeFields(typeByCode(code)));
          save();
          renderPoints();
          toast(`${pt.name} : ${pt.type}`);
        });
      });
      fire('pointRow', li, pt, p);
      li.addEventListener('click', e => {
        if (e.target.closest('button, a, input, select, img')) return;
        closeMenu();
        $('follow').checked = false;
        $('btnCenter').classList.add('off');
        map.setView([pt.lat, pt.lon], Math.max(map.getZoom(), 19));
      });
      list.appendChild(li);
    });
    if (nameIsAuto) $('ptName').value = nextName(p);
    fire('pointsRendered', p);
  }

  /** Nom suivant : abréviation du type choisi et numéro (ex. CT3 pour la troisième chambre télécom). */
  function nextName(p) {
    // Nom imposé par un module (ex. cimetière : carré-rang-numéro)
    for (const fn of hooks.nextName) { const n = fn(p); if (n) return n; }
    const prefix = currentType().prefix || 'P';
    const pattern = new RegExp(`^${prefix}(\\d+)$`);
    const last = p.points.reduce((max, q) => {
      const m = q.kind !== 'track' && pattern.exec(q.name);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    return `${prefix}${last + 1}`;
  }

  function removePoint(id) {
    const p = active();
    if (!p) return;
    p.points = p.points.filter(x => x.id !== id);
    save();
    renderProjects();
    renderPoints();
    toast('Point supprimé');
  }

  function renderAll() {
    renderProjects();
    renderPoints();
  }

  $('projectSelect').addEventListener('change', e => {
    db.activeId = e.target.value || null;
    save();
    renderPoints();
    fitProject();
    fire('projectChanged', active());
  });

  $('btnNewProject').addEventListener('click', () => {
    $('projName').value = '';
    $('dlgProject').returnValue = '';
    $('dlgProject').showModal();
    $('projName').focus();
  });

  $('dlgProject').addEventListener('close', () => {
    if ($('dlgProject').returnValue !== 'ok') return;
    const name = $('projName').value.trim();
    if (!name) return;
    const p = { id: uid(), name, created: new Date().toISOString(), points: [] };
    db.projects.push(p);
    db.activeId = p.id;
    save();
    renderAll();
    fire('projectChanged', p);
    toast(`Projet « ${name} » créé`);
  });

  confirmButton($('btnDeleteProject'), () => {
    const p = active();
    if (!p) return;
    db.projects = db.projects.filter(x => x.id !== p.id);
    db.activeId = db.projects.length ? db.projects[0].id : null;
    save();
    renderAll();
    fire('projectChanged', active(), p);
    toast('Projet supprimé');
  });

  // ---------- Position en direct, voyants et rafraîchissement 1 Hz ----------
  function renderLive(now) {
    const g = live.gga;
    const s = live.gst;
    const ell = g && g.alt !== null && g.geoid !== null ? g.alt + g.geoid : null;
    const zAnt = g && g.lat !== null ? Geoid.ign69(g.lat, g.lon, ell) : null;
    const age = sys.lastGgaAt ? (now - sys.lastGgaAt) / 1000 : null;
    const stale = age !== null && age * 1000 > STALE_MS;
    const rows = [
      ['Fix', g ? g.fix : '—', ''],
      ['Latitude', g && g.lat !== null ? g.lat.toFixed(9) : '—', ''],
      ['Longitude', g && g.lon !== null ? g.lon.toFixed(9) : '—', ''],
      ['Position', g && g.lat !== null ? coordText(g.lat, g.lon) : '—', ''],
      ['Altitude ellipsoïdale (m)', fmt(ell, 3), ''],
      ['Altitude IGN69 antenne (m)', fmt(zAnt, 3), ''],
      ['Altitude IGN69 au sol (m)', fmt(zAnt === null ? null : zAnt - (parseHeight(cfg.antHeight) || 0), 3), ''],
      ['Altitude du module (m)', fmt(g && g.alt, 3), ''],
      ['Ondulation du géoïde (m)', fmt(g && g.geoid, 3), ''],
      ['Satellites', fmt(g && g.sats, 0), ''],
      ['HDOP / PDOP / VDOP', `${fmt(live.gsa ? live.gsa.hdop : g && g.hdop, 2)} / ${fmt(live.gsa && live.gsa.pdop, 2)} / ${fmt(live.gsa && live.gsa.vdop, 2)}`, ''],
      ['Précision H (m, 1σ)', s ? fmt(Math.hypot(s.stdLat, s.stdLon), 3) : '—', ''],
      ['Précision V (m, 1σ)', s ? fmt(s.stdH, 3) : '—', ''],
      ['Âge de la correction (s)', fmt(g && g.ageDiff, 1), ''],
      ['Station de référence', (g && g.station) || '—', ''],
      ['Heure UTC', (g && g.utc) || '—', ''],
      ['Vitesse (km/h)', live.rmc ? fmt(live.rmc.speed * 3.6, 1) : '—', ''],
      ['Dernière position', age === null ? '—' : `il y a ${age.toFixed(1)} s`, stale ? 'stale' : '']
    ];
    $('live').innerHTML = rows.map(([k, v, cls]) => `<dt>${k}</dt><dd class="${cls}">${esc(v)}</dd>`).join('');
  }

  const LED_FIX = { 4: 'green', 5: 'orange', 2: 'yellow', 1: 'yellow', 6: 'yellow', 0: 'red' };
  const LED_NTRIP = { streaming: 'green', connecting: 'orange', retry: 'orange', error: 'red', off: 'grey' };
  const LED_NTRIP_TXT = { streaming: 'reçue', connecting: 'connexion…', retry: 'reconnexion…', error: 'erreur', off: 'désactivée' };

  function led(color, label, value) {
    return `<li><span class="led ${color}"></span><span>${esc(label)}</span><b>${esc(value)}</b></li>`;
  }

  /** Voyants : module, trames, solution RTK, satellites, précision, correction, flux, âge. */
  function renderLeds(now) {
    const g = live.gga;
    const s = live.gst;
    const fresh = sys.lastNmeaAt && now - sys.lastNmeaAt < STALE_MS;
    const nt = sys.ntrip;
    const rows = [];

    if (sys.source === 'demo') rows.push(led('grey', 'Source', 'Démonstration'));
    else if (sys.module === 'on') rows.push(led('green', 'Module GNSS', 'connecté'));
    else if (sys.module === 'connecting') rows.push(led('orange', 'Module GNSS', 'connexion…'));
    else rows.push(led('grey', 'Module GNSS', 'déconnecté'));

    if (sys.module === 'off') rows.push(led('grey', 'Phrases NMEA', '—'));
    else if (fresh) rows.push(led('green', 'Phrases NMEA', `${sys.hz} /s`));
    else rows.push(led('red', 'Phrases NMEA', 'figées'));

    rows.push(led(g ? (LED_FIX[g.fixQ] || 'grey') : 'grey', 'Solution', g ? g.fix : '—'));

    const sats = g ? g.sats : null;
    rows.push(led(sats === null ? 'grey' : sats >= 10 ? 'green' : sats >= 6 ? 'orange' : 'red', 'Satellites', sats === null ? '—' : String(sats)));

    const h = s ? Math.hypot(s.stdLat, s.stdLon) : null;
    rows.push(led(h === null ? 'grey' : h < 0.03 ? 'green' : h < 0.5 ? 'orange' : 'red', 'Précision H', h === null ? '—' : `${h.toFixed(3)} m`));

    rows.push(led(LED_NTRIP[nt.state] || 'grey', 'Correction NTRIP', LED_NTRIP_TXT[nt.state] || '—'));
    rows.push(led(nt.state === 'streaming' ? (nt.kbps > 0 ? 'green' : 'orange') : 'grey', 'Flux RTCM', nt.state === 'streaming' ? `${nt.kbps.toFixed(1)} ko/s` : '—'));

    const age = g ? g.ageDiff : null;
    rows.push(led(age === null ? 'grey' : age < 2 ? 'green' : age < 5 ? 'orange' : 'red', 'Âge correction', age === null ? '—' : `${age.toFixed(0)} s`));

    const ggaAge = sys.lastGgaAt ? now - sys.lastGgaAt : null;
    rows.splice(2, 0, led(ggaAge === null ? 'grey' : ggaAge < STALE_MS ? 'green' : 'red', 'Positions (GGA)',
      ggaAge === null ? '—' : ggaAge < STALE_MS ? 'reçues' : 'arrêtées'));
    $('leds').innerHTML = rows.join('');
  }

  // ---------- Barre d'état ----------
  function setStat(id, tone, value, sub) {
    const el = $(id);
    el.dataset.tone = tone;
    el.querySelector('b').textContent = value;
    el.querySelector('small').textContent = sub;
  }
  const length = m => (m === null || Number.isNaN(m) ? '—' : m < 1 ? `${(m * 100).toFixed(1)} cm` : `${m.toFixed(2)} m`);

  function renderStatus(now) {
    const g = live.gga;
    const age = sys.lastGgaAt ? (now - sys.lastGgaAt) / 1000 : null;
    const fresh = age !== null && age * 1000 < STALE_MS;
    const moduleText = sys.source === 'demo' && sys.module === 'on' ? 'Démonstration (position simulée)'
      : sys.module === 'on' ? 'Module connecté' : sys.module === 'connecting' ? 'Connexion…' : phoneActive() ? 'GPS du téléphone (relais)' : 'Module déconnecté';
    if (!live.connected && sys.module === 'off') $('connState').textContent = phoneActive() ? 'GPS du téléphone' : 'Non connecté';

    if (!g) setStat('statFix', 'grey', '—', moduleText);
    else if (!fresh) setStat('statFix', 'red', 'Position figée', `Dernière solution : ${g.fix}`);
    // Bandeau étroit sur téléphone : « Téléphone » (le point garde « GPS du téléphone »)
    else setStat('statFix', FIX_TONE[g.fixQ] || 'grey', g.fix === 'GPS du téléphone' ? 'Téléphone' : g.fix, moduleText);

    const h = fresh && live.gst ? Math.hypot(live.gst.stdLat, live.gst.stdLon) : null;
    setStat('statH', h === null ? 'grey' : h < 0.03 ? 'green' : h < 0.5 ? 'orange' : 'red', length(h),
      `Verticale ${length(fresh && live.gst ? live.gst.stdH : null)}`);

    const sats = fresh && g ? g.sats : null;
    setStat('statSats', sats === null ? 'grey' : sats >= 10 ? 'green' : sats >= 6 ? 'orange' : 'red',
      sats === null ? '—' : String(sats), `HDOP ${fmt(fresh && g ? g.hdop : null, 1)}`);

    const nt = sys.ntrip;
    const corrAge = fresh && g ? g.ageDiff : null;
    const old = corrAge !== null && corrAge > 10;
    setStat('statCorr', old ? 'red' : LED_NTRIP[nt.state] || 'grey',
      nt.state === 'streaming' ? (old ? 'Trop ancienne' : 'Reçue') : { off: 'Inactive', connecting: 'Connexion…', retry: 'Reconnexion…', error: 'Erreur' }[nt.state] || '—',
      `${nt.state === 'streaming' ? `${nt.kbps.toFixed(1)} ko/s · ` : ''}âge ${corrAge === null ? '—' : `${corrAge.toFixed(0)} s`}`);

    setStat('statAge', age === null ? 'grey' : fresh ? 'green' : 'red', age === null ? '—' : `${age.toFixed(1)} s`,
      sys.module === 'off' ? '—' : `${sys.hz} phrases/s`);

    $('coordbar').textContent = g && g.lat !== null
      ? `${coordText(g.lat, g.lon)}${h === null ? '' : `  ±${length(h)}`}${fresh ? '' : '  (figée)'}`
      : 'En attente d’une position';
  }

  /** Position sur la carte : mise à jour à chaque seconde, grisée si les données sont figées. */
  function updateMarker(g, fresh) {
    const ll = [g.lat, g.lon];
    const color = fresh ? '#e53935' : '#9e9e9e';
    liveMarker.setLatLng(ll).setStyle({ fillColor: color, color: '#fff' });
    if (!map.hasLayer(liveMarker)) liveMarker.addTo(map);
    const acc = live.gst ? Math.hypot(live.gst.stdLat, live.gst.stdLon) : 0;
    accCircle.setLatLng(ll).setRadius(acc).setStyle({ color, fillColor: color });
    if (!map.hasLayer(accCircle)) accCircle.addTo(map);
    if (firstFix) {
      map.setView(ll, 18);
      firstFix = false;
    } else if ($('follow').checked && fresh) {
      map.panTo(ll, { animate: false });
    }
  }

  // Correction reçue mais jamais appliquée : le récepteur reste en GPS simple, sans âge de correction
  const CORR_UNUSED_S = 60;
  let corrUnusedTicks = 0;
  function checkCorrUse(fresh) {
    const g = live.gga;
    const flowing = sys.module === 'on' && sys.source !== 'demo' && sys.ntrip.state === 'streaming' && rtcmStats.valid > 0;
    if (!flowing || (fresh && g && (g.fixQ > 1 || g.ageDiff))) corrUnusedTicks = 0;
    else if (fresh && g && g.fixQ === 1) corrUnusedTicks++;
    const on = corrUnusedTicks >= CORR_UNUSED_S;
    $('corrUnused').classList.toggle('hidden', !on);
    if (!on) return;
    $('corrUnusedText').textContent = cfg.receiver === 'zenith60'
      ? 'Dans les réglages de l’antenne, RTK Data Source doit être sur Bluetooth et Working Mode sur RTK Rover.'
      : 'Vérifie que le récepteur est en mode rover, que son entrée RTCM 3 est active sur cette liaison, que le ciel est dégagé et que la base n’est pas trop loin.';
    if (corrUnusedTicks === CORR_UNUSED_S) toast('Correction reçue mais non utilisée : voir Position › Voyants');
  }

  function tick() {
    const now = Date.now();
    sys.hz = sys.count;
    sys.count = 0;
    sys.ntrip.kbps = Math.max(0, (sys.ntrip.bytes - sys.prevBytes) / 1000);
    sys.prevBytes = sys.ntrip.bytes;
    const fresh = sys.lastGgaAt && now - sys.lastGgaAt < STALE_MS;
    if (live.gga && live.gga.lat !== null && live.gga.lon !== null && live.gga.fixQ > 0) {
      updateMarker(live.gga, fresh);
    }
    renderLive(now);
    renderLeds(now);
    checkCorrUse(fresh);
    renderStatus(now);
    if (capture && capture.samples.length === 0 && now - capture.startedAt > 10000) {
      const why = !sys.lastNmeaAt || now - sys.lastNmeaAt > STALE_MS
        ? 'aucune donnée reçue du module'
        : !sys.lastGgaAt || now - sys.lastGgaAt > STALE_MS
          ? 'le module n’envoie plus de position (phrase GGA)'
          : live.gga && !live.gga.fixQ
            ? 'le module n’a pas de fix'
            : capture.fixOnly && live.gga.fixQ !== 4
              ? `le fix est « ${live.gga.fix} » ; il faut « RTK fixe » (ou décoche « RTK fixe seulement »)`
              : 'aucune position exploitable';
      setCaptureText(`Mesure bloquée depuis ${Math.round((now - capture.startedAt) / 1000)} s : ${why}.`);
    }
    if ($('dlgSettings').open) renderDiag(now);
    fire('tick', now, fresh);
  }

  // GPS du téléphone (Android) : relais quand aucun module n'est connecté
  let phoneFeed = false;
  const phoneActive = () => !live.connected && Date.now() - sys.phoneAt < STALE_MS;
  function syncPhoneGps() {
    if (native && native.phoneGps) native.phoneGps(!!cfg.phoneGps && !(sys.source === 'demo' && live.connected));
  }

  // Phrases de position habituelles : jamais prises pour la réponse à une commande
  const STD_NMEA = /^\$(G[PLABNQI]|BD)(GGA|RMC|GSA|GSV|GST|GLL|VTG|ZDA|GNS|DTM|GBS|GRS|HDT|THS)\b/;
  let rawSentAt = 0;

  function handleLine(line) {
    // Réponse du récepteur à une commande : fenêtre « Réponse » sous la commande manuelle
    if (line[0] === '#' || line.startsWith('$command')) { logNmea(line); appendReply(line); return; }
    // Juste après une commande manuelle, une phrase hors position (« $PDTINFO… », « $GPTXT… », « $OK… ») est sa réponse
    if (Date.now() - rawSentAt < 8000 && !STD_NMEA.test(line)) appendReply(line);
    sys.count++;
    sys.lastNmeaAt = Date.now();
    logNmea(line);
    const s = NMEA.parse(line);
    if (!s) return;
    if (s.type === 'GGA') {
      if (phoneFeed) s.fix = 'GPS du téléphone';
      live.gga = s;
      live.ggaLine = line.trim();
      sys.lastGgaAt = Date.now();
      feedCapture(s);
      fire('gga', s);
    } else if (s.type === 'GST') {
      live.gst = s;
      live.gstLine = line.trim();
    } else if (s.type === 'GSA') {
      live.gsa = s;
      usedBySystem.set(s.system, { used: s.used, seen: Date.now() });
    } else if (s.type === 'RMC') {
      live.rmc = s;
    } else if (s.type === 'GSV') {
      handleGsv(s);
    }
  }

  // ---------- Mesure et enregistrement d'un point ----------
  let dockTimer = null;
  function setCaptureText(t) {
    $('captureState').textContent = t;
    // Même message au-dessus du bouton du téléphone, effacé après la mesure
    const msg = $('dockMsg');
    msg.textContent = t;
    msg.classList.toggle('hidden', !t);
    clearTimeout(dockTimer);
    if (t && !capture) dockTimer = setTimeout(() => msg.classList.add('hidden'), 6000);
  }

  /** opts (outils) : {name, epochs, fixOnly, label, onDone(point)} ; onDone reçoit le point au lieu de l'ajouter au projet. */
  function startCapture(opts) {
    opts = opts || {};
    const p = active();
    if (!p) { setCaptureText('Crée d’abord un projet (bouton « Nouveau projet », en haut).'); return false; }
    if (!live.gga || !live.gga.fixQ || live.gga.lat === null) {
      setCaptureText(`Pas de position valide (fix actuel : ${live.gga ? live.gga.fix : 'aucune phrase GGA reçue'}).`);
      return false;
    }
    if (Date.now() - sys.lastGgaAt > STALE_MS) {
      setCaptureText(`Position trop ancienne (${Math.round((Date.now() - sys.lastGgaAt) / 1000)} s) : vérifie la connexion du module.`);
      return false;
    }
    // GPS du téléphone : l'altitude est celle du téléphone, pas de canne à déduire
    const pole = phoneActive() ? 0 : parseHeight(cfg.antHeight);
    if (pole === null) { setCaptureText('Saisis la hauteur de canne (0 à 20 m) dans Configuration ⚙ › Récepteur.'); return false; }
    const epochs = Math.min(600, Math.max(1, opts.epochs || parseInt($('ptEpochs').value, 10) || 1));
    const meta = opts.onDone ? {} : Object.assign({}, ...hooks.captureMeta.map(fn => fn() || {}));
    capture = {
      startedAt: Date.now(),
      projectId: p.id,
      name: opts.name || $('ptName').value.trim() || nextName(p),
      typeCode: typeStore.current,
      antHeight: pole,
      note: opts.onDone ? '' : $('ptNote').value.trim(),
      epochs,
      // GPS du téléphone (aucun module branché) : jamais de RTK fixe, la mesure se fait quand même
      fixOnly: phoneActive() ? false : (opts.fixOnly ?? $('ptFixOnly').checked),
      onDone: opts.onDone || null,
      label: opts.label || 'Mesure',
      meta,
      samples: []
    };
    $('btnCapture').textContent = 'Annuler la mesure';
    $('btnCapture').classList.add('danger');
    showProgress(0);
    setCaptureText(`${capture.label} en cours : 0 / ${epochs} époques`);
    return true;
  }

  function showProgress(ratio) {
    ['capProgress', 'dockProgress'].forEach(id => {
      const bar = $(id);
      bar.classList.toggle('hidden', ratio === null);
      if (ratio !== null) bar.firstElementChild.style.width = `${Math.round(ratio * 100)}%`;
    });
    $('btnDock').textContent = ratio === null ? 'Créer un point' : 'Annuler la mesure';
    $('btnDock').classList.toggle('danger', ratio !== null);
  }

  function cancelCapture(msg) {
    capture = null;
    $('btnCapture').textContent = 'Mesurer et enregistrer';
    $('btnCapture').classList.remove('danger');
    showProgress(null);
    setCaptureText(msg || '');
    updateMultiUi();
  }

  function feedCapture(g) {
    // Une position suffit ; altitude et ondulation peuvent être vides dans la phrase GGA
    if (!capture || !g.fixQ || g.lat === null || g.lon === null) return;
    if (capture.fixOnly && g.fixQ !== 4) {
      setCaptureText(`En attente du RTK fixe (fix actuel : ${g.fix}). ${capture.samples.length} / ${capture.epochs} époques.`);
      return;
    }
    const h = g.alt !== null && g.geoid !== null ? g.alt + g.geoid : null;
    capture.samples.push({ lat: g.lat, lon: g.lon, alt: g.alt, geoid: g.geoid, h, g });
    setCaptureText(`${capture.label} en cours : ${capture.samples.length} / ${capture.epochs} époques`);
    showProgress(capture.samples.length / capture.epochs);
    if (capture.samples.length >= capture.epochs) finishCapture();
  }

  function finishCapture() {
    const c = capture;
    const p = db.projects.find(x => x.id === c.projectId);
    const n = c.samples.length;
    // Moyenne et écart-type ignorent les valeurs absentes
    const vals = k => c.samples.map(s => s[k]).filter(v => v !== null && v !== undefined);
    const mean = k => (vals(k).length ? vals(k).reduce((a, b) => a + b, 0) / vals(k).length : null);
    const sd = k => {
      const v = vals(k);
      if (v.length < 2) return null;
      const m = mean(k);
      return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
    };
    const lat = mean('lat');
    const lon = mean('lon');
    const last = c.samples[n - 1].g;
    const sdLat = sd('lat');
    const sdLon = sd('lon');
    const point = {
      id: uid(),
      name: c.name,
      lat,
      lon,
      h_ellips: mean('h'),
      alt_msl: mean('alt'),
      geoid_sep: mean('geoid'),
      fix: last.fix,
      fix_q: last.fixQ,
      sats: last.sats,
      hdop: last.hdop,
      pdop: live.gsa ? live.gsa.pdop : null,
      vdop: live.gsa ? live.gsa.vdop : null,
      h_acc: live.gst ? Math.hypot(live.gst.stdLat, live.gst.stdLon) : null,
      v_acc: live.gst ? live.gst.stdH : null,
      std_lat: sdLat === null ? null : sdLat * 111320,
      std_lon: sdLon === null ? null : sdLon * 111320 * Math.cos(lat * Math.PI / 180),
      std_h: sd('h'),
      age_diff: last.ageDiff,
      station: last.station,
      utc: last.utc,
      epochs: n,
      created: new Date().toISOString(),
      notes: c.note,
      h_antenne: c.antHeight,
      ...typeFields(typeByCode(c.typeCode)),
      ...c.meta,
      raw_gga: live.ggaLine,
      raw_gst: live.gstLine
    };
    delete point._cim_ruban;
    delete point._cim_gab_l;
    if (!p) { cancelCapture('Projet introuvable.'); return; }
    if (c.onDone) {
      cancelCapture('');
      c.onDone(point, p);
      return;
    }
    p.points.push(point);
    save();
    typeStore.recent = [point.type_code, ...typeStore.recent.filter(x => x !== point.type_code)].slice(0, 6);
    saveTypes();
    nameIsAuto = true;
    $('ptNote').value = '';
    cancelCapture(`${point.type} « ${point.name} » enregistré (${n} époques, ${point.fix}, canne ${point.h_antenne.toFixed(3)} m).`);
    renderProjects();
    renderPoints();
    toast(`Point ${point.name} enregistré`);
    fire('pointSaved', point, p);
  }

  // ---------- Mesure en plusieurs points : centre d'un poteau, angles d'une chambre, axe d'un seuil ----------
  let multi = null;          // {method, typeCode, projectId, name, note, meta, parts: [points mesurés]}
  let userEpochs = null;     // époques choisies par l'utilisateur, rétablies après un type à durée imposée
  const methodOf = t => (t && t.method && PointTypes.METHODS[t.method]) || null;

  function applyTypeEpochs() {
    const t = currentType();
    const el = $('ptEpochs');
    if (t.epochs) {
      if (userEpochs === null) userEpochs = el.value;
      el.value = Math.max(t.epochs, parseInt(userEpochs, 10) || 1);
    } else if (userEpochs !== null) {
      el.value = userEpochs;
      userEpochs = null;
    }
  }
  $('ptEpochs').addEventListener('change', () => { if (currentType().epochs) userEpochs = null; });

  /** Libellés de l'étape suivante : [texte complet, texte court du bouton du téléphone]. */
  function partLabels(m) {
    const k = m.parts.length;
    if (m.method === 'center2') return k === 0 ? ['point A, au pied contre le fût', 'Mesurer A'] : ['point B, à l’opposé du point A', 'Mesurer B'];
    if (m.method === 'tomb') {
      return [['angle avant gauche, face à la tombe', 'Avant gauche'], ['angle avant droit', 'Avant droit'],
        ['angle arrière droit', 'Arrière droit'], ['angle arrière gauche', 'Arrière gauche']][Math.min(k, 3)];
    }
    if (m.method === 'axis2') return k === 0 ? ['point A, au seuil contre un côté de l’ouverture', 'Mesurer A'] : ['point B, au seuil contre l’autre côté', 'Mesurer B'];
    const hint = k < 2 ? ', sur le grand côté' : k === 2 ? ', à côté de l’angle 2' : '';
    return [`angle ${k + 1}${hint}`, `Mesurer l’angle ${k + 1}`];
  }

  function updateMultiUi() {
    const t = currentType();
    const M = methodOf(t);
    $('ptMultiWrap').classList.toggle('hidden', !M || !!multi);
    if (M) $('ptMultiLabel').textContent = M.label;
    ['multiBar', 'dockMulti'].forEach(id => $(id).classList.toggle('hidden', !multi));
    document.body.classList.toggle('multi-on', !!multi);   // pas de photo du point précédent pendant la mesure
    if (!multi) {
      if (!capture) { $('btnCapture').textContent = 'Mesurer et enregistrer'; $('btnDock').textContent = 'Créer un point'; }
      return;
    }
    const MM = PointTypes.METHODS[multi.method];
    const n = multi.parts.length;
    const canFinish = n >= MM.min && n < MM.max;
    ['btnMultiFinish', 'dockMultiFinish'].forEach(id => $(id).classList.toggle('hidden', !canFinish));
    const [long, short] = partLabels(multi);
    $('multiMsg').textContent = `${multi.name} : ${n} point${n > 1 ? 's' : ''} sur ${MM.min === MM.max ? MM.min : `${MM.min} à ${MM.max}`}. Suivant : ${long}.`;
    if (!capture) {
      $('btnCapture').textContent = `Mesurer : ${long.split(',')[0]}`;
      $('btnDock').textContent = short;
    }
  }

  function startMulti() {
    const p = active();
    const t = currentType();
    multi = {
      method: t.method, typeCode: t.code, projectId: p.id,
      name: $('ptName').value.trim() || nextName(p), note: $('ptNote').value.trim(),
      meta: Object.assign({}, ...hooks.captureMeta.map(fn => fn() || {})), parts: []
    };
    if (!measurePart()) multi = null;
    updateMultiUi();
  }

  function measurePart() {
    const m = multi;
    const [long] = partLabels(m);
    return startCapture({
      name: m.name,
      label: `${m.name}, ${long}`,
      onDone: pt => {
        if (multi !== m) return;
        m.parts.push(pt);
        const MM = PointTypes.METHODS[m.method];
        if (m.parts.length >= MM.max) { finishMulti(); return; }
        updateMultiUi();
        const [next] = partLabels(m);
        setCaptureText(`Point ${m.parts.length} enregistré. Pose la canne : ${next}` +
          (m.parts.length >= MM.min ? ', ou appuie sur « Terminer ».' : '.'));
        fire('dataChanged');
      }
    });
  }

  function abortMulti(msg) {
    multi = null;
    if (capture) cancelCapture(msg);
    else { updateMultiUi(); setCaptureText(msg); }
  }

  /** Coordonnées locales (m, est et nord) autour du premier point, sur l'ellipsoïde GRS80. */
  function localXY(pts) {
    const a = 6378137, e2 = 0.00669438002290;
    const lat0 = pts[0].lat * Math.PI / 180;
    const w = 1 - e2 * Math.sin(lat0) ** 2;
    const M = a * (1 - e2) / w ** 1.5, N = a / Math.sqrt(w);
    return {
      xy: pts.map(q => [(q.lon - pts[0].lon) * Math.PI / 180 * N * Math.cos(lat0), (q.lat - pts[0].lat) * Math.PI / 180 * M]),
      back: ([x, y]) => ({ lat: pts[0].lat + y / M * 180 / Math.PI, lon: pts[0].lon + x / (N * Math.cos(lat0)) * 180 / Math.PI })
    };
  }

  function finishMulti() {
    const m = multi;
    multi = null;
    const p = db.projects.find(x => x.id === m.projectId);
    if (!p || m.parts.length < 2) { updateMultiUi(); return; }
    const t = typeByCode(m.typeCode);
    const parts = m.parts;
    const { xy, back } = localXY(parts);
    const dist = (i, j) => Math.hypot(xy[i][0] - xy[j][0], xy[i][1] - xy[j][1]);
    const avg = list => [list.reduce((s, q) => s + q[0], 0) / list.length, list.reduce((s, q) => s + q[1], 0) / list.length];
    const attrs = { ...((m.meta && m.meta.attrs) || {}) };
    const keys = PointTypes.attrsFor(t.group).map(x => x.key);
    let center, longueur = null, largeur = null, orient = null, methode, warn = '', poly = null;
    if (m.method === 'tomb') {
      // A avant gauche, B avant droit (face à la tombe) ; C arrière droit ; D arrière gauche.
      const A = xy[0], B = xy[1];
      const w = dist(0, 1);
      const u = w > 0 ? [(B[0] - A[0]) / w, (B[1] - A[1]) / w] : [1, 0];
      let nrm = [-u[1], u[0]];     // vers l'avant (la tombe est devant soi)
      let depth;
      if (parts.length === 2) {
        // Ruban saisi pendant la mesure (après les 2 angles avant) : relu au moment de terminer
        const now = Object.assign({}, ...hooks.captureMeta.map(fn => fn() || {}));
        const ruban = Number(now._cim_ruban ?? (m.meta && m.meta._cim_ruban));
        const gab = Number(m.meta && m.meta._cim_gab_l);
        if (ruban > 0) { depth = ruban; methode = 'tombe : 2 angles avant + profondeur au ruban'; }
        else { depth = gab > 0 ? gab : 2; methode = 'tombe : 2 angles avant, profondeur du gabarit (estimée)'; warn = ` Profondeur estimée à ${depth.toFixed(2)} m (gabarit) : saisis-la au ruban si possible.`; }
      } else {
        const C = xy[2];
        let d = (C[0] - B[0]) * nrm[0] + (C[1] - B[1]) * nrm[1];
        if (d < 0) { nrm = [-nrm[0], -nrm[1]]; d = -d; }
        depth = parts.length === 4 ? (dist(1, 2) + dist(0, 3)) / 2 : d;
        methode = parts.length === 4 ? 'tombe : 4 angles' : 'tombe : 3 angles';
      }
      poly = parts.length === 4 ? xy.slice(0, 4)
        : [A, B, [B[0] + nrm[0] * depth, B[1] + nrm[1] * depth], [A[0] + nrm[0] * depth, A[1] + nrm[1] * depth]];
      if (parts.length === 4) {
        const diag = Math.abs(dist(0, 2) - dist(1, 3));
        if (diag > 0.08) warn = ` Attention : diagonales différentes de ${(diag * 100).toFixed(0)} cm, vérifie l’ordre des angles.`;
      }
      center = avg(poly);
      largeur = w;
      longueur = depth;
      orient = ((Math.atan2(nrm[0], nrm[1]) * 180 / Math.PI) + 360) % 360;
      if (w < 0.3 || w > 6) warn += ` Attention : ${w.toFixed(2)} m entre les deux angles avant.`;
    } else if (m.method === 'center2' || m.method === 'axis2') {
      center = avg(xy);
      const d = dist(0, 1);
      if (m.method === 'center2') {
        methode = 'centre par 2 points opposés';
        if (d < 0.03) { /* points confondus : pas de diamètre */ }
        else if (keys.includes('diametre') && attrs.diametre === undefined) attrs.diametre = Math.round(d * 1000);
        else if (keys.includes('dimension') && attrs.dimension === undefined) attrs.dimension = `Ø ${Math.round(d * 100)} cm`;
        if (d > 2.5) warn = ` Attention : ${d.toFixed(2)} m entre A et B, vérifie les deux points.`;
        if (d < 0.03) warn = ' Attention : A et B sont presque au même endroit, le diamètre n’est pas mesuré.';
      } else {
        methode = 'axe par 2 points';
        largeur = d;
        if (attrs.dimension === undefined && keys.includes('dimension')) attrs.dimension = `ouverture ${d.toFixed(2)} m`;
      }
    } else {
      const n = parts.length;
      longueur = n === 4 ? (dist(0, 1) + dist(2, 3)) / 2 : dist(0, 1);
      if (n === 2) { center = avg(xy); methode = 'milieu du côté levé (2 angles)'; }
      else if (n === 3) { center = avg([xy[0], xy[2]]); largeur = dist(1, 2); methode = 'centre par 3 angles'; }
      else {
        center = avg(xy); largeur = (dist(1, 2) + dist(3, 0)) / 2; methode = 'centre par 4 angles';
        const diag = Math.abs(dist(0, 2) - dist(1, 3));
        if (diag > 0.05) warn = ` Attention : diagonales différentes de ${(diag * 100).toFixed(0)} cm, vérifie l’ordre des angles.`;
      }
      orient = ((Math.atan2(xy[1][0] - xy[0][0], xy[1][1] - xy[0][1]) * 180 / Math.PI) + 360) % 180;
      if (attrs.dimension === undefined && keys.includes('dimension')) {
        attrs.dimension = largeur === null ? `${longueur.toFixed(2)} m` : `${longueur.toFixed(2)} × ${largeur.toFixed(2)} m`;
      }
    }
    const pos = back(center);
    const mean = k => { const v = parts.map(q => q[k]).filter(x => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const max = k => { const v = parts.map(q => q[k]).filter(x => typeof x === 'number'); return v.length ? Math.max(...v) : null; };
    const last = parts[parts.length - 1];
    const point = {
      ...last,
      id: uid(), name: m.name, lat: pos.lat, lon: pos.lon,
      h_ellips: mean('h_ellips'), alt_msl: mean('alt_msl'), geoid_sep: mean('geoid_sep'),
      h_acc: max('h_acc'), v_acc: max('v_acc'), std_lat: null, std_lon: null, std_h: null,
      epochs: parts.reduce((s, q) => s + (q.epochs || 1), 0),
      created: new Date().toISOString(), notes: m.note,
      ...typeFields(t), ...m.meta,
      attrs: Object.keys(attrs).length ? attrs : undefined,
      methode, longueur_m: longueur, largeur_m: largeur, orientation_deg: orient,
      ...(poly ? { cim_poly: poly.map(q => { const b = back(q); return [b.lat, b.lon]; }) } : {}),
      construction: parts.map(q => ({ lat: q.lat, lon: q.lon, h_ellips: q.h_ellips, h_acc: q.h_acc, fix: q.fix, epochs: q.epochs }))
    };
    if (!point.attrs) delete point.attrs;
    delete point._cim_ruban;
    delete point._cim_gab_l;
    p.points.push(point);
    save();
    typeStore.recent = [point.type_code, ...typeStore.recent.filter(x => x !== point.type_code)].slice(0, 6);
    saveTypes();
    nameIsAuto = true;
    $('ptNote').value = '';
    const size = m.method === 'tomb' ? ` · ${largeur.toFixed(2)} × ${longueur.toFixed(2)} m` : m.method === 'center2' ? ` · Ø ${(dist(0, 1) * 100).toFixed(0)} cm` :
      longueur !== null ? ` · ${longueur.toFixed(2)}${largeur !== null ? ` × ${largeur.toFixed(2)}` : ''} m` : largeur !== null ? ` · ${largeur.toFixed(2)} m` : '';
    updateMultiUi();
    setCaptureText(`${point.type} « ${point.name} » enregistré : ${methode}${size}.${warn}`);
    renderProjects();
    renderPoints();
    toast(`Point ${point.name} enregistré (${methode})`);
    fire('pointSaved', point, p);
  }

  /** Bouton de mesure (panneau et téléphone). */
  function measureClick() {
    if (capture) { cancelCapture(multi ? 'Point annulé : mesure-le de nouveau.' : 'Mesure annulée.'); return; }
    if (multi) { measurePart(); updateMultiUi(); return; }
    if (methodOf(currentType()) && $('ptMulti').checked && active()) startMulti();
    else startCapture();
  }
  $('btnCapture').addEventListener('click', measureClick);
  ['btnMultiFinish', 'dockMultiFinish'].forEach(id => $(id).addEventListener('click', () => { if (!capture && multi) finishMulti(); }));
  ['btnMultiAbort', 'dockMultiAbort'].forEach(id => $(id).addEventListener('click', () => abortMulti('Mesure en plusieurs points abandonnée.')));
  $('ptMulti').addEventListener('change', updateMultiUi);

  // ---------- Connexion ----------
  function setConn(connected, text, moduleState) {
    live.connected = connected;
    sys.module = moduleState || (connected ? 'on' : 'off');
    $('connState').textContent = connected ? 'Connecté' : sys.module === 'connecting' ? 'Connexion…' : 'Non connecté';
    $('connState').classList.toggle('ok', connected);
    $('connState').classList.toggle('busy', !connected && sys.module === 'connecting');
    $('btnConnect').textContent = connected ? 'Déconnecter' : 'Connecter';
    $('btnConnect').classList.toggle('danger', connected);
    $('status').textContent = text || '';
    syncPhoneGps();
  }

  function stopDemo() {
    if (demoTimer) clearInterval(demoTimer);
    demoTimer = null;
  }

  function disconnect() {
    stopDemo();
    if (native) native.disconnect();
    sys.ntrip = { state: 'off', bytes: 0, kbps: 0 };
    sys.prevBytes = 0;
    setConn(false, 'Déconnecté.', 'off');
  }

  function connect() {
    disconnect();
    readFormToCfg();
    sys.source = cfg.source;
    if (cfg.source === 'demo') {
      demoTimer = NMEA.startDemo(46.5, 3.2, handleLine);
      setConn(true, 'Démonstration : position simulée autour de 46.5 N, 3.2 E.', 'on');
      return;
    }
    if (!native) {
      setConn(false, 'Pas de module natif dans le navigateur : choisis « Démonstration ».', 'off');
      return;
    }
    setConn(false, 'Connexion en cours…', 'connecting');
    native.connect(JSON.stringify({
      source: cfg.source,
      port: cfg.usbPort,
      btDevice: cfg.btDevice,
      baud: parseInt(cfg.baud, 10),
      tcpHost: cfg.tcpHost.trim(),
      tcpPort: parseInt(cfg.tcpPort, 10),
      ntrip: {
        enabled: !!cfg.ntripOn,
        host: cfg.ntripHost.trim(),
        port: parseInt(cfg.ntripPort, 10),
        mount: cfg.ntripMount.trim(),
        user: cfg.ntripUser.trim(),
        pass: cfg.ntripPass
      }
    }));
  }

  // L'utilisateur a coupé la connexion : pas de reconnexion automatique tant qu'il ne relance pas
  let userDisconnected = false;
  let lastAutoAt = 0;
  $('btnConnect').addEventListener('click', () => {
    if (live.connected) { userDisconnected = true; disconnect(); }
    else { userDisconnected = false; connect(); }
  });

  /** Port d'un module USB : « usbserial / usbmodem » sur Mac, « appareil:port » sur Android (pas les ports système). */
  const isModulePort = p => /usb|ttyACM|^\d+:\d+$/i.test(p.id);

  /** Connexion automatique dès qu'un module USB est présent (ou le module mémorisé). */
  function maybeAutoConnect(list) {
    if (!cfg.autoConnect || cfg.source !== 'usb' || !native || live.connected || sys.module !== 'off' || userDisconnected) return;
    if (Date.now() - lastAutoAt < 10000) return;
    const modules = list.filter(isModulePort);
    const target = modules.find(p => p.id === cfg.usbPort) || (modules.length === 1 ? modules[0] : null);
    if (!target) return;
    lastAutoAt = Date.now();
    $('usbPort').value = target.id;
    readFormToCfg();
    toast('Module détecté : connexion automatique');
    connect();
  }

  // Surveillance des ports USB (le module peut être branché à tout moment)
  setInterval(() => {
    if (native && cfg.source === 'usb' && cfg.autoConnect && !live.connected && sys.module === 'off' && !userDisconnected) {
      native.listPorts();
    }
  }, 3000);
  $('source').addEventListener('change', toggleSourceBoxes);
  $('receiver').addEventListener('change', toggleSourceBoxes);

  function fillPorts(list) {
    const sel = $('usbPort');
    sel.innerHTML = '';
    if (!list.length) sel.add(new Option('Aucun module détecté', ''));
    list.forEach(p => sel.add(new Option(p.name, p.id)));
    const preferred = list.find(p => p.id === cfg.usbPort) || list.find(isModulePort);
    if (preferred) sel.value = preferred.id;
    maybeAutoConnect(list);
  }

  $('btnRefreshPorts').addEventListener('click', () => { if (native) native.listPorts(); });

  // ---------- Bluetooth (application Android) ----------
  const hasBt = !!(native && native.listBluetooth);
  if (isIOS) {
    if (cfg.source === 'usb') cfg.source = 'bt';
    document.querySelectorAll('#source option[value="usb"], #wzSource option[value="usb"]').forEach(o => o.remove());
    $('autoConnect').closest('label').classList.add('hidden');
    $('btnBtSettings').classList.add('hidden');
    $('btHint').textContent = 'L’iPhone se connecte aux modules Bluetooth BLE : allume le module, puis appuie sur « Rechercher ». Le Bluetooth classique et l’USB ne sont pas accessibles aux applications iPhone ; si ton récepteur a un Wi-Fi, choisis « TCP (réseau) ».';
    $('wzIntro').textContent = 'Levé GNSS au centimètre avec un récepteur RTK en Bluetooth BLE ou en Wi-Fi, et une correction NTRIP. Quatre réglages pour commencer ; tout reste modifiable dans les réglages.';
    // Zenith60 : Bluetooth classique seulement
    document.querySelectorAll('#receiver option[value="zenith60"], #wzReceiver option[value="zenith60"]').forEach(o => o.remove());
    if (cfg.receiver === 'zenith60') cfg.receiver = 'nmea';
    $('sendHintPhone').textContent = 'Envoie le projet ouvert (points, tombes, carrés, photos) vers l’ordinateur : par AirDrop, courriel ou Fichiers. Sur l’ordinateur, RTK Terrain l’ouvre avec « Importer un relevé du téléphone ».';
    // iOS grise les extensions qu'il ne connaît pas (.shp, .dbf…), et « capture » cache la photothèque
    $('importFile').removeAttribute('accept');
    $('photoInput').removeAttribute('capture');
  }
  if (!hasBt) { $('optBt').remove(); $('wzOptBt').remove(); if (cfg.source === 'bt') cfg.source = native ? 'usb' : 'demo'; }
  function fillBt(payload) {
    const sel = $('btDevice');
    const list = payload.devices || [];
    sel.innerHTML = '';
    if (!list.length) sel.add(new Option('Aucun module', ''));
    list.forEach(d => sel.add(new Option(d.name, d.id)));
    if (list.some(d => d.id === cfg.btDevice)) sel.value = cfg.btDevice;
    else if (cfg.btDevice) { sel.add(new Option('Module mémorisé', cfg.btDevice)); sel.value = cfg.btDevice; }
    // Premier choix : une Zenith60 visible passe devant les autres appareils appairés
    if (!cfg.btDevice) { const z = list.find(d => ZENITH60.test(d.name)); if (z) sel.value = z.id; }
    $('btMsg').textContent = payload.text || '';
    detectReceiver();
  }
  // Nom Bluetooth de l'antenne GeoMax : son numéro de série (Z60…) ou son modèle
  const ZENITH60 = /^\s*(z60|(geomax\s*)?zenith[\s_-]*60)/i;
  /** Choisit le profil Zenith60 d'après le nom Bluetooth, une seule fois par antenne (le choix manuel reste prioritaire). */
  function detectReceiver() {
    const sel = $('btDevice'), o = sel.selectedOptions[0];
    if ($('source').value !== 'bt' || !o || !ZENITH60.test(o.textContent) || cfg.rxDetected === sel.value) return;
    cfg.rxDetected = sel.value;
    const changed = $('receiver').value !== 'zenith60';
    $('receiver').value = 'zenith60';
    toggleSourceBoxes();
    readFormToCfg();
    if (changed) toast('Antenne GeoMax Zenith60 reconnue');
  }
  document.querySelectorAll('.zenith-help').forEach(b => b.addEventListener('click', () => $('dlgZenith').showModal()));
  $('btnZenithWifi').classList.toggle('hidden', !(native && native.openWifiSettings));
  $('btnZenithWifi').addEventListener('click', () => native.openWifiSettings());
  $('btnZenithPage').addEventListener('click', () => {
    if (native && native.openAntennaPage) native.openAntennaPage();
    else if (native && native.openExternal) native.openExternal('http://192.168.10.1/');
    else window.open('http://192.168.10.1/', '_blank');
  });
  if (hasBt) {
    $('btDevice').addEventListener('change', () => { cfg.btDevice = $('btDevice').value; readFormToCfg(); detectReceiver(); });
    $('btnBtSearch').addEventListener('click', () => native.listBluetooth(true));
    $('btnBtSettings').addEventListener('click', () => native.openBluetoothSettings());
    $('source').addEventListener('change', () => { if ($('source').value === 'bt') native.listBluetooth(false); });
    if (cfg.source === 'bt') native.listBluetooth(false);
  }

  // Messages venant du natif (Electron ou WebView)
  window.addEventListener('message', e => {
    const m = e.data;
    if (!m || !m.__native) return;
    switch (m.type) {
      case 'reply':
        // Texte simple du module après une commande (modules qui ne répondent pas en phrases NMEA)
        logNmea(m.payload);
        appendReply(m.payload);
        break;
      case 'nmea':
        try {
          handleLine(m.payload);
        } catch (err) {
          setCaptureText(`Erreur interne : ${err.message}`);
          toast(`Erreur interne : ${err.message}`);
        }
        break;
      case 'status': {
        // En démonstration, l'état vient de la simulation (une déconnexion native tardive ne doit pas l'écraser)
        if (sys.source === 'demo') break;
        const wasConnected = live.connected;
        setConn(!!m.payload.connected, m.payload.text);
        if (m.payload.stopAuto) userDisconnected = true;
        // Première connexion USB : configuration automatique du UM980 (une fois par connexion)
        if (!wasConnected && live.connected && (cfg.source === 'usb' || cfg.source === 'bt') && cfg.autoConfigure && cfg.receiver === 'unicore') {
          setTimeout(() => sendUm980Config(true), 1500);
        }
        break;
      }
      case 'phonenmea':
        // Ignoré dès qu'un module (ou la démonstration) fournit la position
        if (live.connected || sys.module === 'connecting') break;
        sys.phoneAt = Date.now();
        phoneFeed = true;
        try { handleLine(m.payload); } finally { phoneFeed = false; }
        break;
      case 'phonegps': {
        const msg = {
          on: 'GPS du téléphone en relais : précision de quelques mètres, sans correction RTK.',
          disabled: 'Active la localisation du téléphone pour que son GPS prenne le relais.',
          denied: 'Localisation refusée : le GPS du téléphone ne peut pas prendre le relais.'
        }[m.payload.state];
        if (msg && !live.connected) $('status').textContent = msg;
        break;
      }
      case 'ports': fillPorts(m.payload); break;
      case 'btdevices': fillBt(m.payload); break;
      case 'toast': toast(m.payload); break;
      case 'sourcetable':
        if (m.payload.ok) {
          stations = parseSourceTable(m.payload.text);
          $('stationMsg').textContent = `${stations.length} sources reçues du caster.`;
          renderStations();
        } else {
          $('stationMsg').textContent = `Erreur : ${explainNtrip(m.payload.text)}`;
        }
        break;
      case 'ntrip':
        sys.ntrip.state = m.payload.state;
        sys.ntrip.bytes = m.payload.rtcmBytes || 0;
        if (m.payload.rtcm) rtcmStats = m.payload.rtcm;
        if (m.payload.text) {
          m.payload.text = explainNtrip(m.payload.text);
          $('ntripMsg').textContent = m.payload.text;
          if (m.payload.text !== lastNtripText) {
            lastNtripText = m.payload.text;
            ntripLog.unshift({ at: new Date(), text: m.payload.text, state: m.payload.state });
            if (ntripLog.length > 100) ntripLog.length = 100;
          }
        }
        break;
    }
  });

  // ---------- Configuration du récepteur UM980 ----------
  // Profil rover (guide Unicore / ArduSimple) : GGA, RMC, GST, GSA à 1 Hz, toutes bandes, mode rover, sauvegarde.
  const UM980_ROVER_CONFIG = [
    'config signalgroup 2',
    'config pvtalg multi',
    'mode rover',
    'gngga 1',
    'gnrmc 1',
    'gpgst 1',
    'gngsa 1',
    'gngsv 1',
    'saveconfig'
  ];

  // Envoyé à chaque connexion : active seulement les phrases, sans changer de mode ni écrire dans le module
  const UM980_OUTPUTS = ['gngga 1', 'gnrmc 1', 'gpgst 1', 'gngsa 1', 'gngsv 1'];

  /** Envoie la configuration au module : complète (bouton) ou phrases seules (automatique). */
  function sendUm980Config(auto) {
    if (!native) { toast('Configuration disponible avec le module USB, dans l’application'); return; }
    if (!live.connected || (cfg.source !== 'usb' && cfg.source !== 'bt')) { toast('Connecte d’abord le module (USB ou Bluetooth)'); return; }
    if (cfg.receiver !== 'unicore') { toast('Configuration réservée aux récepteurs Unicore'); return; }
    const reply = $('rawReply');
    reply.dataset.started = '';
    reply.textContent = auto ? 'Activation des phrases du module…' : 'Configuration complète du récepteur Unicore…';
    reply.dataset.started = '1';
    (auto ? UM980_OUTPUTS : UM980_ROVER_CONFIG).forEach((cmd, i) => setTimeout(() => native.sendRaw(cmd), i * 400));
    toast(auto ? 'Module connecté : phrases activées' : 'Configuration envoyée au récepteur');
  }

  $('btnConfigure').addEventListener('click', () => sendUm980Config(false));

  $('btnRawClear').addEventListener('click', () => {
    const reply = $('rawReply');
    reply.dataset.started = '';
    reply.textContent = 'En attente d’une commande.';
  });

  $('btnRaw').addEventListener('click', () => {
    const cmd = $('rawCmd').value.trim();
    if (!cmd) return;
    rawSentAt = Date.now();
    if (!native || !live.connected) { toast('Connecte d’abord le module USB'); return; }
    const reply = $('rawReply');
    reply.dataset.started = '';
    reply.textContent = `> ${cmd}\n(en attente de la réponse…)`;
    reply.dataset.started = '1';
    native.sendRaw(cmd);
  });

  // ---------- Panneau de configuration ----------
  $('btnSettings').addEventListener('click', () => $('dlgSettings').showModal());
  $('btnCloseSettings').addEventListener('click', () => $('dlgSettings').close());
  document.querySelectorAll('#dlgSettings input, #dlgSettings select').forEach(el => {
    if (el.id === 'rawCmd') return;
    el.addEventListener('change', readFormToCfg);
  });

  // ---------- Diagnostic : satellites, phrases NMEA, correction RTCM ----------
  const satMap = new Map();          // « talker-prn » -> satellite vu (GSV)
  const usedBySystem = new Map();    // constellation -> satellites utilisés (GSA)
  const logLines = [];               // dernières phrases brutes
  const logCounts = {};              // nombre de phrases par type
  let logPaused = false;
  let ntripLog = [];                 // journal des événements NTRIP
  let lastNtripText = '';
  let rtcmStats = { valid: 0, bad: 0, msgs: {} };

  const CONST_TAG = { GP: 'GPS', GL: 'GLONASS', GA: 'Galileo', GB: 'BeiDou', BD: 'BeiDou', GQ: 'QZSS', GI: 'NavIC' };
  const CONST_COLORS = { GPS: '#2563eb', GLONASS: '#f97316', Galileo: '#16a34a', BeiDou: '#dc2626', QZSS: '#9333ea', NavIC: '#0d9488' };
  const RTCM_NAMES = {
    1004: 'Observations GPS (ancien format)', 1005: 'Position de la station de base', 1006: 'Position + hauteur de la station',
    1007: 'Description de l’antenne', 1008: 'Description de la station', 1012: 'Observations GLONASS (ancien format)',
    1013: 'Paramètres du système', 1019: 'Éphémérides GPS', 1020: 'Éphémérides GLONASS', 1033: 'Description récepteur / antenne',
    1042: 'Éphémérides BeiDou', 1044: 'Éphémérides QZSS', 1045: 'Éphémérides Galileo (F/NAV)', 1046: 'Éphémérides Galileo (I/NAV)',
    1074: 'Observations GPS (MSM4)', 1075: 'Observations GPS (MSM5)', 1077: 'Observations GPS (MSM7)',
    1084: 'Observations GLONASS (MSM4)', 1085: 'Observations GLONASS (MSM5)', 1087: 'Observations GLONASS (MSM7)',
    1094: 'Observations Galileo (MSM4)', 1095: 'Observations Galileo (MSM5)', 1097: 'Observations Galileo (MSM7)',
    1104: 'Observations SBAS (MSM4)', 1107: 'Observations SBAS (MSM7)',
    1114: 'Observations QZSS (MSM4)', 1117: 'Observations QZSS (MSM7)',
    1124: 'Observations BeiDou (MSM4)', 1125: 'Observations BeiDou (MSM5)', 1127: 'Observations BeiDou (MSM7)', 1230: 'Biais GLONASS'
  };
  // Indispensables au RTK : la position de la station et les observations d'au moins une constellation.
  // Les autres constellations ajoutent des satellites mais ne conditionnent pas le RTK fixe.
  const RTCM_POSITION = [1005, 1006];
  const RTCM_OBS = [
    ['GPS', [1004, 1074, 1075, 1077]],
    ['Galileo', [1094, 1095, 1097]],
    ['GLONASS', [1012, 1084, 1085, 1087]],
    ['BeiDou', [1124, 1125, 1127]]
  ];

  function appendReply(line) {
    const el = $('rawReply');
    const lines = (el.dataset.started ? el.textContent.split('\n') : []).concat(line);
    el.dataset.started = '1';
    el.textContent = lines.slice(-40).join('\n');
    el.scrollTop = el.scrollHeight;
  }

  function logNmea(line) {
    const type = line[0] === '#' ? 'Réponse' : line.slice(3, 6);
    if (line.length > 6) logCounts[type] = (logCounts[type] || 0) + 1;
    if (!logPaused) {
      logLines.push(line);
      if (logLines.length > 400) logLines.splice(0, logLines.length - 400);
    }
  }

  function handleGsv(s) {
    const tag = s.talker;
    const now = Date.now();
    s.sats.forEach(q => {
      const key = `${tag}-${q.prn}`;
      const old = satMap.get(key);
      // Même époque, autre signal : on garde le meilleur C/N0
      const snr = old && now - old.seen < 600 && (old.snr ?? -1) > (q.snr ?? -1) ? old.snr : q.snr;
      satMap.set(key, { talker: tag, prn: q.prn, elev: q.elev, az: q.az, snr, seen: now });
    });
  }

  function renderSky(sats, used) {
    const R = 130, C = 150;
    let svg = `<circle cx="${C}" cy="${C}" r="${R}" fill="#f8fafc" stroke="#cbd5e1"/>`;
    [30, 60].forEach(el => {
      svg += `<circle cx="${C}" cy="${C}" r="${R * (90 - el) / 90}" fill="none" stroke="#e2e8f0"/>`;
    });
    svg += `<line x1="${C}" y1="${C - R}" x2="${C}" y2="${C + R}" stroke="#e2e8f0"/><line x1="${C - R}" y1="${C}" x2="${C + R}" y2="${C}" stroke="#e2e8f0"/>`;
    svg += `<text x="${C}" y="${C - R - 6}" text-anchor="middle" font-size="12">N</text>`;
    svg += `<text x="${C + R + 10}" y="${C + 4}" text-anchor="middle" font-size="12">E</text>`;
    svg += `<text x="${C}" y="${C + R + 16}" text-anchor="middle" font-size="12">S</text>`;
    svg += `<text x="${C - R - 10}" y="${C + 4}" text-anchor="middle" font-size="12">O</text>`;
    sats.forEach(q => {
      const r = R * (90 - (q.elev ?? 0)) / 90;
      const a = (q.az ?? 0) * Math.PI / 180;
      const x = C + r * Math.sin(a);
      const y = C - r * Math.cos(a);
      const col = CONST_COLORS[q.const] || '#64748b';
      const isUsed = used.has(`${q.const}-${q.prn}`);
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="${isUsed ? col : '#fff'}" stroke="${col}" stroke-width="2"/>`;
      svg += `<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" font-size="8" text-anchor="middle" fill="${isUsed ? '#fff' : col}">${q.prn}</text>`;
    });
    $('sky').innerHTML = svg;
  }

  function renderSatellites(now) {
    for (const [k, q] of satMap) if (now - q.seen > 5000) satMap.delete(k);
    const used = new Set([...usedBySystem.values()].filter(u => now - u.seen < 5000).flatMap(u => u.used));
    const sats = [...satMap.values()].map(q => ({ ...q, const: CONST_TAG[q.talker] || q.talker }));
    renderSky(sats, used);

    const byConst = {};
    sats.forEach(q => {
      const c = byConst[q.const] || (byConst[q.const] = { n: 0, used: 0, snr: [] });
      c.n++;
      if (used.has(`${q.const}-${q.prn}`)) c.used++;
      if (q.snr !== null) c.snr.push(q.snr);
    });
    const summaryRows = Object.entries(byConst).map(([name, c]) => {
      const mean = c.snr.length ? (c.snr.reduce((a, b) => a + b, 0) / c.snr.length).toFixed(0) : '—';
      return `<tr><td><span class="led" style="background:${CONST_COLORS[name] || '#64748b'};box-shadow:none;display:inline-block"></span> ${esc(name)}</td>` +
        `<td class="num">${c.n}</td><td class="num">${c.used}</td><td class="num">${mean} dB-Hz</td></tr>`;
    });
    const hasGsv = sats.length > 0;
    $('satHint').textContent = hasGsv ? '' :
      (cfg.receiver === 'unicore'
        ? 'Aucune phrase GSV reçue : le module n’envoie pas la liste des satellites. Lance la configuration complète (onglet Récepteur), ou envoie « gngsv 1 » puis « saveconfig ».'
        : 'Aucune phrase GSV reçue : active la sortie NMEA GSV (et GST pour la précision) dans le logiciel de configuration de ton récepteur.');
    $('satSummary').innerHTML = sats.length
      ? `<tr><th>Constellation</th><th>Vus</th><th>Utilisés</th><th>C/N0 moyen</th></tr>${summaryRows.join('')}`
      : '<tr><td>Aucun satellite reçu (phrases GSV absentes).</td></tr>';

    const order = ['GPS', 'Galileo', 'GLONASS', 'BeiDou', 'QZSS', 'NavIC'];
    const list = sats.sort((a, b) => (order.indexOf(a.const) - order.indexOf(b.const)) || (a.prn - b.prn));
    $('satList').innerHTML = list.length
      ? `<tr><th>Const.</th><th>PRN</th><th>Élév.</th><th>Azim.</th><th>C/N0 (dB-Hz)</th><th>Solution</th></tr>` +
        list.map(q => `<tr><td>${esc(q.const)}</td><td class="num">${q.prn}</td><td class="num">${fmt(q.elev, 0)}°</td>` +
          `<td class="num">${fmt(q.az, 0)}°</td>` +
          `<td><span class="bar" style="width:${Math.min(q.snr ?? 0, 60) * 2}px"></span> ${q.snr ?? '—'}</td>` +
          `<td>${used.has(`${q.const}-${q.prn}`) ? '<span class="ok-txt">utilisé</span>' : 'visible'}</td></tr>`).join('')
      : '';
  }

  function renderNmea() {
    const f = $('nmeaFilter').value;
    const known = ['GGA', 'GST', 'GSA', 'GSV', 'RMC'];
    const kind = l => (l[0] === '#' ? 'cmd' : l.slice(3, 6));
    const lines = logLines
      .filter(l => !f || (f === 'other' ? (kind(l) !== 'cmd' && !known.includes(kind(l))) : f === 'cmd' ? kind(l) === 'cmd' : kind(l) === f))
      .slice(-200);
    const pre = $('nmeaLog');
    pre.textContent = lines.join('\n');
    pre.scrollTop = pre.scrollHeight;
    $('nmeaCount').textContent = Object.keys(logCounts).length
      ? Object.entries(logCounts).map(([k, v]) => `${k} : ${v}`).join('   ')
      : 'Aucune phrase reçue pour l’instant.';
    $('btnNmeaPause').textContent = logPaused ? 'Reprendre' : 'Pause';
  }

  function renderRtcm(now) {
    const nt = sys.ntrip;
    const has = arr => arr.some(m => (rtcmStats.msgs[m] || 0) > 0);
    $('rtcmSummary').innerHTML = [
      led(LED_NTRIP[nt.state] || 'grey', 'Correction NTRIP', LED_NTRIP_TXT[nt.state] || '—'),
      led(rtcmStats.valid > 0 ? 'green' : 'grey', 'Trames RTCM valides', String(rtcmStats.valid)),
      led(rtcmStats.bad > 0 ? 'red' : 'green', 'Trames en erreur (CRC)', String(rtcmStats.bad)),
      led(nt.kbps > 0 ? 'green' : 'grey', 'Débit', `${nt.kbps.toFixed(1)} ko/s`)
    ].join('');

    const msgRows = Object.keys(rtcmStats.msgs).map(Number).sort((a, b) => a - b)
      .map(m => `<tr><td class="num">${m}</td><td>${esc(RTCM_NAMES[m] || 'autre message')}</td><td class="num">${rtcmStats.msgs[m]}</td></tr>`);
    $('rtcmMsgs').innerHTML = msgRows.length
      ? `<tr><th>N°</th><th>Contenu</th><th>Reçus</th></tr>${msgRows.join('')}`
      : '<tr><td>Aucun message RTCM reçu.</td></tr>';

    const present = RTCM_OBS.filter(([, arr]) => has(arr)).map(([name]) => name);
    const absent = RTCM_OBS.filter(([, arr]) => !has(arr)).map(([name]) => name);
    const noPos = !has(RTCM_POSITION);
    $('rtcmHint').textContent = !nt.state || nt.state === 'off'
      ? 'Correction désactivée.'
      : rtcmStats.valid === 0
        ? 'Aucun message RTCM reçu pour l’instant.'
        : noPos || !present.length
          ? `Messages manquants : ${[noPos ? 'position de la station (1005/1006)' : '', !present.length ? 'observations des satellites (MSM 1074 à 1127)' : ''].filter(Boolean).join(' ; ')}. Sans eux, le RTK fixe est impossible.`
          : `Corrections complètes pour le RTK : ${present.join(', ')}.` +
            (absent.length ? ` La station ne diffuse pas ${absent.join(', ')} : le RTK fonctionne quand même, avec un peu moins de satellites.` : '');

    $('ntripLog').innerHTML = ntripLog.length
      ? ntripLog.map(e => `<li><time>${e.at.toLocaleTimeString(I18N.locale)}</time>${esc(e.text)}</li>`).join('')
      : '<li>Aucun événement pour l’instant.</li>';
  }

  function renderDiag(now) {
    const active = document.querySelector('.tab.active');
    const tab = active ? active.dataset.tab : 'conn';
    if (tab === 'sat') renderSatellites(now);
    if (tab === 'nmea') renderNmea();
    if (tab === 'rtcm') renderRtcm(now);
    if (tab === 'conn') renderStations();
  }

  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.dataset.panel === btn.dataset.tab));
      renderDiag(Date.now());
    });
  });
  $('nmeaFilter').addEventListener('change', renderNmea);
  $('btnNmeaPause').addEventListener('click', () => { logPaused = !logPaused; renderNmea(); });
  $('btnNmeaClear').addEventListener('click', () => { logLines.length = 0; renderNmea(); });
  $('btnSettings').addEventListener('click', () => renderDiag(Date.now()));

  /** Réponses de refus du caster traduites en consigne. */
  function explainNtrip(text) {
    const mount = (cfg.ntripMount || '').trim();
    if (/\b404\b/.test(text)) return `${text} : le point de montage « ${mount} » n’existe pas sur ce caster. Les majuscules comptent (NEAR, pas near) : choisis-le dans « Lister les stations du caster ».`;
    if (/\b401\b/.test(text)) return `${text} : identifiant ou mot de passe refusé (Centipède : centipede / centipede).`;
    if (/\b400\b/.test(text)) return `${text} : requête refusée, vérifie qu’il n’y a ni espace ni accent dans le point de montage « ${mount} ».`;
    return text;
  }

  // ---------- Liste des stations du caster ----------
  let stations = [];

  /** Lignes « STR » de la table des sources : point de montage, nom, format, pays, latitude, longitude, NMEA. */
  function parseSourceTable(text) {
    const sep = text.indexOf('\r\n\r\n');
    if (sep > 0 && /transfer-encoding:\s*chunked/i.test(text.slice(0, sep))) {
      // NTRIP 2 en blocs : « taille en hexadécimal », données, …, « 0 »
      let body = '', i = sep + 4;
      while (i < text.length) {
        const eol = text.indexOf('\r\n', i);
        if (eol < 0) break;
        const n = parseInt(text.slice(i, eol), 16);
        if (!(n > 0)) break;
        body += text.substr(eol + 2, n);
        i = eol + 2 + n + 2;
      }
      text = body;
    }
    return text.split(/\r?\n/).filter(l => l.startsWith('STR;')).map(l => {
      const f = l.split(';');
      return { mount: f[1], name: f[2] || '', format: f[3] || '', country: f[8] || '',
        lat: parseFloat(f[9]), lon: parseFloat(f[10]), nmea: f[11] === '1' };
    }).filter(s => s.mount);
  }

  /** Distance en mètres entre deux points (formule de Haversine). */
  function distanceM(a, b) {
    const R = 6371000, toRad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toRad;
    const dLon = (b.lon - a.lon) * toRad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  const fmtDist = m => (m < 1000 ? `${m.toFixed(0)} m` : `${(m / 1000).toFixed(1)} km`);

  function renderStations() {
    const here = live.gga && live.gga.lat !== null && live.gga.lon !== null ? { lat: live.gga.lat, lon: live.gga.lon } : null;
    const filter = $('stationFilter').value.trim().toLowerCase();
    const rows = stations
      .map(s => ({ ...s, dist: here && Number.isFinite(s.lat) && Number.isFinite(s.lon) ? distanceM(here, s) : null }))
      .filter(s => !filter || `${s.mount} ${s.name} ${s.country}`.toLowerCase().includes(filter))
      .sort((a, b) => (a.dist ?? 1e12) - (b.dist ?? 1e12));
    const table = $('stationList');
    table.innerHTML = rows.length
      ? '<tr><th>Point de montage</th><th>Nom</th><th>Pays</th><th>Distance</th><th>Format</th><th>NMEA</th><th></th></tr>' +
        rows.map(s => `<tr><td>${esc(s.mount)}</td><td>${esc(s.name)}</td><td>${esc(s.country)}</td>` +
          `<td class="num">${s.dist === null ? '—' : fmtDist(s.dist)}</td><td>${esc(s.format)}</td>` +
          `<td>${s.nmea ? 'oui' : 'non'}</td><td><button class="small" data-mount="${esc(s.mount)}">Utiliser</button></td></tr>`).join('')
      : '<tr><td>Aucune station à afficher. Lance « Lister les stations du caster ».</td></tr>';
    table.querySelectorAll('button[data-mount]').forEach(b => b.addEventListener('click', () => chooseStation(b.dataset.mount)));
  }

  function chooseStation(mount) {
    $('ntripMount').value = mount;
    readFormToCfg();
    toast(`Point de montage : ${mount}. Reconnecte-toi pour l’utiliser.`);
  }

  $('btnStations').addEventListener('click', () => {
    if (!native) { toast('Liste disponible dans l’application (module natif)'); return; }
    readFormToCfg();
    $('stationMsg').textContent = 'Interrogation du caster…';
    native.sourceTable(JSON.stringify({
      host: cfg.ntripHost.trim(),
      port: parseInt(cfg.ntripPort, 10),
      user: cfg.ntripUser.trim(),
      pass: cfg.ntripPass
    }));
  });
  $('stationFilter').addEventListener('input', renderStations);

  // ---------- Panneau latéral et outils de carte ----------
  document.querySelectorAll('.sidetab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sidetab').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.sidepane').forEach(p => p.classList.toggle('active', p.dataset.side === btn.dataset.side));
    });
  });
  $('btnCenter').addEventListener('click', () => {
    const g = live.gga;
    if (!g || g.lat === null) { toast('Aucune position à afficher'); return; }
    map.setView([g.lat, g.lon], Math.max(map.getZoom(), 19));
    firstFix = false;
    $('follow').checked = true;
    $('btnCenter').classList.remove('off');
  });
  // Déplacer la carte au doigt arrête le suivi ; « Recentrer » le relance
  map.on('dragstart', () => {
    $('follow').checked = false;
    $('btnCenter').classList.add('off');
  });
  $('follow').addEventListener('change', () => $('btnCenter').classList.toggle('off', !$('follow').checked));

  // ---------- Téléphone : bouton principal et menu ----------
  // Configuration : chaque carte est un menu dépliant ; un seul ouvert par onglet, le dernier ouvert est retenu
  const FOLD_KEY = 'rtkterrain.cfgFolds';
  const foldState = (() => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || '{}'); } catch (e) { return {}; } })();
  document.querySelectorAll('#dlgSettings .panel').forEach(panel => {
    const name = panel.dataset.panel;
    const folds = [...panel.querySelectorAll('.cfg-fold')];
    const saved = foldState[name];
    const first = saved === '' ? null : folds.find(f => (f.id || f.querySelector('summary').textContent) === saved) || folds[0];
    if (first) first.open = true;
    folds.forEach(f => f.addEventListener('toggle', () => {
      if (f.open) {
        folds.forEach(o => { if (o !== f) o.open = false; });
        foldState[name] = f.id || f.querySelector('summary').textContent;
      } else if (!folds.some(o => o.open)) foldState[name] = '';
      localStorage.setItem(FOLD_KEY, JSON.stringify(foldState));
    }));
  });

  function closeMenu() {
    if (!document.body.classList.contains('menu-open')) return;
    document.body.classList.remove('menu-open');
    map.invalidateSize();
  }
  $('btnMenu').addEventListener('click', () => document.body.classList.add('menu-open'));
  $('btnBack').addEventListener('click', closeMenu);
  $('btnDock').addEventListener('click', () => {
    if (capture || multi) measureClick();
    else if (!active()) $('btnNewProject').click();     // premier point : on crée d'abord le projet
    else measureClick();
  });
  [['statFix', 'conn'], ['statCorr', 'conn']].forEach(([id, tab]) => $(id).addEventListener('click', () => {
    document.querySelector(`.tab[data-tab="${tab}"]`).click();
    $('dlgSettings').showModal();
    // La correction est dans l'onglet Connexion, sous le module : on y descend directement
    if (id === 'statCorr') { $('ntripCard').open = true; $('ntripCard').scrollIntoView({ block: 'start' }); }
  }));
  /** Touche « Retour » d'Android : ferme la fenêtre ou le menu ouvert. */
  function goBack() {
    const dialog = document.querySelector('dialog[open]');
    if (dialog) { dialog.close(); return true; }
    if (document.body.classList.contains('menu-open')) { closeMenu(); return true; }
    return false;
  }
  $('connState').addEventListener('click', () => {
    document.querySelector('.tab[data-tab="conn"]').click();
    $('dlgSettings').showModal();
  });

  // ---------- Export ----------
  /** Enregistre un fichier texte ou binaire (Uint8Array, transmis en base64 au natif). */
  function saveFile(name, mime, content) {
    if (native) {
      const binary = content instanceof Uint8Array;
      let data = content;
      if (binary) {
        let raw = '';
        for (let i = 0; i < content.length; i += 0x8000) raw += String.fromCharCode(...content.subarray(i, i + 0x8000));
        data = btoa(raw);
      }
      native.saveFile(JSON.stringify({ name, mime, content: data, base64: binary }));
      return;
    }
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $('exportCrs').addEventListener('change', readFormToCfg);
  $('coordFmt').addEventListener('change', () => { readFormToCfg(); renderPoints(); });
  document.querySelectorAll('[data-export]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = active();
      if (!p) { toast('Aucun projet à exporter'); return; }
      if (!p.points.length) { toast('Le projet ne contient aucun point'); return; }
      const format = Exporters.FORMATS[btn.dataset.export];
      let suffix = '';
      if (format.projected) {
        const crs = format.metric && cfg.exportCrs !== 'cc' ? 'l93' : cfg.exportCrs;
        const sys = Exporters.systemFor(p, crs);
        suffix = sys.epsg === 2154 ? '_L93' : sys.geographic ? '_WGS84' : `_CC${sys.epsg - 3900}`;
      }
      const slug = p.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '') || 'projet';
      if (btn.dataset.export === 'osm') {
        const r = Exporters.osmBuild(p, { crs: cfg.exportCrs });
        const st = r.stats;
        if (!st.nodes && !st.ways) { toast('Aucun point ni tracé de ce projet n’a d’équivalent OpenStreetMap'); return; }
        saveFile(`${slug}.osm`, format.mime, r.text);
        const skipped = st.skippedPoints + st.skippedShapes;
        toast(`OpenStreetMap : ${st.nodes} objets, ${st.ways} lignes ou surfaces` +
          (skipped ? ` · ${skipped} sans équivalent OSM laissés de côté` : '') + ' · à ouvrir dans JOSM et vérifier avant l’envoi', 7000);
        return;
      }
      if (btn.dataset.export === 'isoxml') {
        const st = Exporters.isoxmlBuild(p, { crs: cfg.exportCrs }).stats;
        saveFile(`${slug}_ISOXML.zip`, format.mime, format.build(p, { crs: cfg.exportCrs }));
        toast(`ISOXML : ${st.points} points, ${st.polygons} surfaces, ${st.lines} lignes · décompresser le dossier TASKDATA à la racine de la clé USB du terminal`, 8000);
        return;
      }
      saveFile(`${slug}${suffix}.${format.ext}`, format.mime, format.build(p, { crs: cfg.exportCrs }));
      toast(`Export ${format.label} : ${p.points.length} points`);
    });
  });

  // ---------- Démarrage ----------
  applyCfgToForm();
  // GPS du téléphone en relais : réglage proposé seulement sur téléphone
  if (native && native.phoneGps) {
    $('phoneGpsRow').classList.remove('hidden');
    $('phoneGps').addEventListener('change', () => { readFormToCfg(); syncPhoneGps(); });
  }
  syncPhoneGps();
  renderHeight();
  renderTypeButtons();
  applyTypeEpochs();
  updateMultiUi();
  renderAll();
  fitProject();
  setInterval(tick, 1000);
  tick();
  if (native) native.listPorts();
  // Test sans natif : window.CentipedeMap.handleLine(phrase)
  window.CentipedeMap = { handleLine, back: goBack };
  // Interface interne pour tools.js (outils de terrain)
  window.CM = {
    map, hooks, live, sys, native, esc, fmt, uid, toast, confirmButton, saveFile, closeMenu,
    get db() { return db; },
    set db(v) { db = v; },
    get cfg() { return cfg; },
    get capture() { return capture; },
    get typeStore() { return typeStore; },
    coordText, active, save, renderAll, renderPoints, renderProjects, fitProject, parseHeight, altitudeText,
    typeByCode, currentType, chooseType: chooseCurrentType, typeFields, typeOfPoint, symbol, groupOf, openPicker, nextName, localXY,
    refreshName: () => { const p = active(); if (p && nameIsAuto) $('ptName').value = nextName(p); },
    resetName: () => { nameIsAuto = true; const p = active(); $('ptName').value = p ? nextName(p) : ''; },
    startCapture, cancelCapture, setCaptureText, layers: { plan, ortho, cadastre, osm, topo }, customLayers: customApi,
    slug: name => String(name).replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '') || 'projet',
    tileKey, STALE_MS, APP_NAME, readFormToCfg, applyCfgToForm, connect, setHeight,
    saveCfg: () => localStorage.setItem(CFG_KEY, JSON.stringify(cfg))
  };
  fire('projectChanged', active());
})();
