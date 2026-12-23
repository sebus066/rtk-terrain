/* Outils de terrain : sauvegarde, carte hors connexion, alertes, import, implantation, photos,
 * lignes et surfaces, attributs, contrôle sur repère et rapport de levé.
 * S'appuie sur window.CM (exposé par app.js). Natif facultatif :
 *   native.autoBackup(json {name, content}) -> événement 'backup' {ok, text}
 *   native.printPdf(json {name, html})       -> PDF (Mac : enregistrement ; Android : impression « Enregistrer en PDF »)
 *   native.vibrate(json [ms…])               -> vibration (Android) */
(function () {
  'use strict';

  const CM = window.CM;
  if (!CM) return;
  const $ = id => document.getElementById(id);
  const { map, esc, fmt, toast, live, sys, native } = CM;
  const Proj = window.Projection;
  const TOOLS_KEY = 'centipedemap.tools';
  const opts = Object.assign({ sound: true, vibrate: true, autoBackup: true, stakeTol: '0.02' },
    JSON.parse(localStorage.getItem(TOOLS_KEY) || '{}'));
  const saveOpts = () => localStorage.setItem(TOOLS_KEY, JSON.stringify(opts));
  const num = v => { const s = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.'); return s === '' ? NaN : Number(s); };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const dist = d => (d < 1 ? `${(d * 100).toFixed(1)} cm` : d < 1000 ? `${d.toFixed(2)} m` : `${(d / 1000).toFixed(2)} km`);
  const signed = (v, d = 3) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d)}`;
  const pole = () => CM.parseHeight(CM.cfg.antHeight) || 0;
  const fresh = () => sys.lastGgaAt && Date.now() - sys.lastGgaAt < CM.STALE_MS;

  /** Position actuelle au sol : {lat, lon, z (IGN69 au sol ou null)}. */
  function here() {
    const g = live.gga;
    if (!g || g.lat === null || g.lon === null || !g.fixQ) return null;
    const ell = g.alt !== null && g.geoid !== null ? g.alt + g.geoid : null;
    const zAnt = window.Geoid.ign69(g.lat, g.lon, ell);
    return { lat: g.lat, lon: g.lon, z: zAnt === null ? null : zAnt - pole(), fixQ: g.fixQ, fix: g.fix };
  }
  /** Altitude IGN69 au sol d'un point du projet. */
  function groundZ(pt) {
    const z = window.Geoid.ign69(pt.lat, pt.lon, pt.h_ellips);
    return z === null ? null : z - (typeof pt.h_antenne === 'number' ? pt.h_antenne : 0);
  }

  // Listes de systèmes de coordonnées (saisie et import)
  document.querySelectorAll('.crs-select').forEach(sel => {
    if (sel.dataset.auto) sel.add(new Option('Automatique (d’après le fichier)', 'auto'));
    sel.add(new Option('Lambert 93 (EPSG:2154)', 'l93'));
    for (let z = 42; z <= 50; z++) sel.add(new Option(`Conique conforme CC${z}`, `cc${z}`));
    sel.add(new Option('WGS 84 (longitude, latitude)', 'wgs84'));
  });
  const sysOf = choice => (choice === 'wgs84' ? Proj.system('wgs84') : /^cc\d\d$/.test(choice) ? Proj.system('cc', Number(choice.slice(2))) : Proj.system('l93'));
  /** Coordonnées saisies (X/E/lon, Y/N/lat) vers latitude / longitude. */
  function typedToLatLon(choice, xText, yText) {
    const x = num(xText), y = num(yText);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      // Degrés minutes secondes saisis dans les deux cases
      const r = window.Coords.parse(`${xText} ${yText}`, choice === 'wgs84' ? 'wgs84' : choice);
      return r.error ? null : { lat: r.lat, lon: r.lon };
    }
    const ll = Proj.unproject(sysOf(choice), x, y);
    return Number.isFinite(ll.lat) && Math.abs(ll.lat) <= 90 ? ll : null;
  }

  // =====================================================================
  // Alertes : sons et vibrations
  // =====================================================================
  let audio = null;
  const unlockAudio = () => {
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
    } catch (e) { audio = null; }
  };
  document.addEventListener('pointerdown', unlockAudio, { capture: true });

  function tones(list) {
    if (!opts.sound) return;
    unlockAudio();
    if (!audio) return;
    let t = audio.currentTime + 0.02;
    list.forEach(([freq, dur, gap = 0.05]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = 'square';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(audio.destination);
      o.start(t);
      o.stop(t + dur + 0.02);
      t += dur + gap;
    });
  }
  function vibrate(pattern) {
    if (!opts.vibrate) return;
    if (native && native.vibrate) native.vibrate(JSON.stringify(pattern));
    else if (navigator.vibrate) navigator.vibrate(pattern);
  }
  const SOUNDS = {
    ok: () => { tones([[1200, 0.08], [1600, 0.12]]); vibrate([80]); },
    lost: () => { tones([[900, 0.25, 0.08], [600, 0.35]]); vibrate([300, 150, 300]); },
    back: () => { tones([[700, 0.1], [1000, 0.1], [1400, 0.15]]); vibrate([60, 60, 60]); },
    warn: () => { tones([[500, 0.4, 0.1], [500, 0.4]]); vibrate([500, 200, 500]); },
    near: () => tones([[1500, 0.05]]),
    onTarget: () => { tones([[2000, 0.08], [2000, 0.08]]); vibrate([40, 40, 40]); }
  };
  const alertMsg = (sound, text) => { SOUNDS[sound](); toast(text); };

  // Surveillance : RTK fixe, corrections, positions
  const watch = { fixed: false, notFixedTicks: 0, corr: null, corrBadTicks: 0, frozenWarned: false };
  CM.hooks.tick.push(now => {
    if (sys.module !== 'on' || sys.source === 'demo' && !window.__alertDemo) { watch.fixed = false; watch.corr = null; return; }
    const g = live.gga, ok = fresh();
    // Positions interrompues
    if (!ok && sys.lastGgaAt && now - sys.lastGgaAt > 5000) {
      if (!watch.frozenWarned) { watch.frozenWarned = true; alertMsg('warn', 'Alerte : le module n’envoie plus de position'); }
    } else if (ok) watch.frozenWarned = false;
    if (!g || !ok) return;
    // RTK fixe perdu / retrouvé (2 s de confirmation pour éviter les faux départs)
    if (g.fixQ === 4) {
      if (!watch.fixed && watch.notFixedTicks >= 2 && watch.hadFix) alertMsg('back', 'RTK fixe retrouvé');
      watch.fixed = true; watch.hadFix = true; watch.notFixedTicks = 0;
    } else {
      watch.notFixedTicks++;
      if (watch.fixed && watch.notFixedTicks === 2) { watch.fixed = false; alertMsg('lost', `Alerte : RTK fixe perdu (${g.fix})`); }
    }
    // Corrections : flux NTRIP coupé ou trop ancien
    if (CM.cfg.ntripOn && sys.source !== 'demo') {
      const bad = sys.ntrip.state !== 'streaming' || (g.ageDiff !== null && g.ageDiff > 10);
      watch.corrBadTicks = bad ? watch.corrBadTicks + 1 : 0;
      if (watch.corr === true && watch.corrBadTicks === 5) { watch.corr = false; alertMsg('lost', 'Alerte : corrections RTK perdues'); }
      if (!bad && watch.corr === false) alertMsg('back', 'Corrections RTK rétablies');
      if (!bad) watch.corr = true;
    }
  });
  CM.hooks.pointSaved.push(() => SOUNDS.ok());

  $('alertSound').checked = opts.sound;
  $('alertVibrate').checked = opts.vibrate;
  $('alertSound').addEventListener('change', e => { opts.sound = e.target.checked; saveOpts(); });
  $('alertVibrate').addEventListener('change', e => { opts.vibrate = e.target.checked; saveOpts(); });
  $('btnAlertTest').addEventListener('click', () => { SOUNDS.lost(); setTimeout(() => SOUNDS.ok(), 1200); });

  // =====================================================================
  // Attributs selon le type (mesure et modification)
  // =====================================================================
  const attrValues = {};
  let attrType = null;
  function attrInputs(container, defs, values, prefix) {
    container.innerHTML = defs.map(d => {
      const id = `${prefix}_${d.key}`;
      const v = values[d.key] ?? '';
      if (d.kind === 'select') {
        return `<label class="field">${esc(d.label)}<select id="${id}" data-attr="${d.key}"><option value=""></option>` +
          d.options.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('') + '</select></label>';
      }
      return `<label class="field">${esc(d.label)}<input id="${id}" data-attr="${d.key}" value="${esc(v)}"${d.kind === 'number' ? ' inputmode="decimal"' : ''} placeholder="${esc(d.placeholder || '')}"></label>`;
    }).join('');
  }
  const readAttrs = container => {
    const out = {};
    container.querySelectorAll('[data-attr]').forEach(el => {
      const v = el.value.trim();
      if (v !== '') out[el.dataset.attr] = el.tagName === 'INPUT' && el.inputMode === 'decimal' && Number.isFinite(num(v)) ? num(v) : v;
    });
    return out;
  };
  function renderAttrFields() {
    const t = CM.currentType();
    attrType = t.code;
    attrInputs($('attrFields'), window.PointTypes.attrsFor(t.group), attrValues, 'af');
  }
  $('attrFields').addEventListener('input', () => Object.assign(attrValues, readAttrs($('attrFields'))));
  $('attrFields').addEventListener('change', () => {
    $('attrFields').querySelectorAll('[data-attr]').forEach(el => { if (!el.value.trim()) delete attrValues[el.dataset.attr]; });
    Object.assign(attrValues, readAttrs($('attrFields')));
  });
  CM.hooks.tick.push(() => { if (CM.currentType().code !== attrType) renderAttrFields(); });
  // Accès pour les autres modules (cimetière : numéro suivant, rang suivant)
  CM.attrForm = {
    get: () => ({ ...attrValues, ...readAttrs($('attrFields')) }),
    set: values => {
      Object.entries(values).forEach(([k, v]) => { if (v === null || v === undefined || v === '') delete attrValues[k]; else attrValues[k] = v; });
      renderAttrFields();
    },
    clear: keep => { Object.keys(attrValues).forEach(k => { if (!(keep || []).includes(k)) delete attrValues[k]; }); renderAttrFields(); }
  };
  CM.hooks.captureMeta.push(() => {
    const a = readAttrs($('attrFields'));
    return Object.keys(a).length ? { attrs: a } : {};
  });

  let attrsPoint = null;
  function openAttrs(pt, p) {
    attrsPoint = { pt, p };
    const t = CM.typeByCode(pt.type_code);
    $('attrsTitle').textContent = `${pt.name} · ${pt.type || t.label}`;
    attrInputs($('attrsBody'), window.PointTypes.attrsFor(t.group), pt.attrs || {}, 'ae');
    $('attrsNote').value = pt.notes || '';
    $('dlgAttrs').returnValue = '';
    $('dlgAttrs').showModal();
  }
  $('dlgAttrs').addEventListener('close', () => {
    if ($('dlgAttrs').returnValue !== 'ok' || !attrsPoint) return;
    const { pt } = attrsPoint;
    pt.attrs = readAttrs($('attrsBody'));
    pt.notes = $('attrsNote').value.trim();
    CM.save();
    CM.renderPoints();
    renderShapes(CM.active());
    toast(`${pt.name} : attributs enregistrés`);
  });

  // =====================================================================
  // Photos des points
  // =====================================================================
  let photoTarget = null;          // {projectId, pointId}
  const photoKey = (projectId, pointId, id) => `${projectId}/${pointId}/${id}`;

  async function resizeImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('image illisible'));
        i.src = url;
      });
      const max = 1600;
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return await new Promise(resolve => c.toBlob(resolve, 'image/jpeg', 0.82));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function askPhoto(projectId, pointId) {
    photoTarget = { projectId, pointId };
    $('photoInput').value = '';
    $('photoInput').click();
  }
  $('photoInput').addEventListener('change', async () => {
    const file = $('photoInput').files[0];
    if (!file || !photoTarget) return;
    const p = CM.db.projects.find(x => x.id === photoTarget.projectId);
    const pt = p && p.points.find(x => x.id === photoTarget.pointId);
    if (!pt) return;
    toast('Enregistrement de la photo…');
    try {
      const blob = await resizeImage(file);
      pt.photos = pt.photos || [];
      const id = CM.uid();
      const n = pt.photos.length + 1;
      const file2 = `${CM.slug(pt.name)}_${n}.jpg`;
      await Store.put('photos', photoKey(p.id, pt.id, id), blob);
      pt.photos.push({ id, file: file2, created: new Date().toISOString() });
      CM.save();
      CM.renderPoints();
      toast(`Photo ajoutée à ${pt.name}`);
    } catch (e) {
      toast(`Photo non enregistrée : ${e.message}`);
    }
  });

  const thumbUrls = new Map();
  async function photoUrl(projectId, pointId, ph) {
    const key = photoKey(projectId, pointId, ph.id);
    if (thumbUrls.has(key)) return thumbUrls.get(key);
    const blob = await Store.get('photos', key);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    thumbUrls.set(key, url);
    return url;
  }
  let photoShown = null;
  async function showPhoto(p, pt, ph) {
    photoShown = { p, pt, ph };
    $('photoBig').src = (await photoUrl(p.id, pt.id, ph)) || '';
    $('dlgPhoto').showModal();
  }
  $('btnPhotoClose').addEventListener('click', () => $('dlgPhoto').close());
  CM.confirmButton($('btnPhotoDelete'), async () => {
    if (!photoShown) return;
    const { p, pt, ph } = photoShown;
    await Store.del('photos', photoKey(p.id, pt.id, ph.id));
    pt.photos = (pt.photos || []).filter(x => x.id !== ph.id);
    CM.save();
    $('dlgPhoto').close();
    CM.renderPoints();
    toast('Photo supprimée');
  });

  // Dernier point mesuré : bouton photo pendant 60 s
  let lastPoint = null, photoTimer = null;
  CM.hooks.pointSaved.push((pt, p) => {
    lastPoint = { projectId: p.id, pointId: pt.id };
    ['btnDockPhoto', 'btnPhotoLast'].forEach(id => $(id).classList.remove('hidden'));
    clearTimeout(photoTimer);
    photoTimer = setTimeout(() => ['btnDockPhoto', 'btnPhotoLast'].forEach(id => $(id).classList.add('hidden')), 60000);
  });
  ['btnDockPhoto', 'btnPhotoLast'].forEach(id => $(id).addEventListener('click', () => {
    if (lastPoint) askPhoto(lastPoint.projectId, lastPoint.pointId);
  }));

  // Pour le cimetière (fiche d'une tombe touchée sur la carte)
  CM.photos = { ask: askPhoto, show: showPhoto, url: photoUrl };

  /** Toutes les photos d'un projet : [[nom de fichier, octets]]. */
  async function projectPhotos(p) {
    const out = [];
    for (const pt of p.points) {
      for (const ph of pt.photos || []) {
        const blob = await Store.get('photos', photoKey(p.id, pt.id, ph.id));
        if (blob) out.push([ph.file, new Uint8Array(await blob.arrayBuffer())]);
      }
    }
    return out;
  }

  // Ligne de chaque point : attributs, photos, implantation
  CM.hooks.pointRow.push((li, pt, p) => {
    const a = pt.attrs || {};
    const attrText = window.PointTypes.attrsFor(CM.typeByCode(pt.type_code).group)
      .filter(d => has(a, d.key)).map(d => `${d.label.replace(/ \(.*\)/, '')} : ${a[d.key]}${d.key === 'diametre' ? ' mm' : d.key === 'profondeur' ? ' m' : ''}`);
    if (attrText.length) {
      const div = document.createElement('div');
      div.className = 'point-attrs';
      div.textContent = attrText.join(' · ');
      li.querySelector('.point-meta').before(div);
    }
    if (pt.stake) {
      const div = document.createElement('div');
      div.className = 'point-attrs';
      div.textContent = `Implantation de ${pt.stake.target} : écart ${dist(pt.stake.dH)}${pt.stake.dZ === null ? '' : `, ΔZ ${signed(pt.stake.dZ)} m`}`;
      li.querySelector('.point-meta').before(div);
    }
    const bar = document.createElement('div');
    bar.className = 'point-actions';
    bar.innerHTML = '<button type="button" class="small" data-act="attrs">Attributs</button><button type="button" class="small" data-act="photo">Photo</button><button type="button" class="small" data-act="stake">Implanter</button><button type="button" class="small" data-act="copy">Copier</button><button type="button" class="small" data-act="map">Itinéraire</button>' +
      (draw ? '<button type="button" class="small primary" data-act="vertex">Ajouter au tracé</button>' : '');
    bar.addEventListener('click', e => {
      const act = e.target.dataset.act;
      if (!act) return;
      e.stopPropagation();
      if (act === 'attrs') openAttrs(pt, p);
      if (act === 'photo') askPhoto(p.id, pt.id);
      if (act === 'stake') { CM.closeMenu(); startStake({ name: pt.name, lat: pt.lat, lon: pt.lon, z: groundZ(pt) }); }
      if (act === 'vertex') addVertex(pt);
      if (act === 'copy') copyCoords(pt);
      if (act === 'map') openInMaps(pt.lat, pt.lon);
    });
    li.appendChild(bar);
    if (pt.photos && pt.photos.length) {
      const strip = document.createElement('div');
      strip.className = 'thumbs';
      pt.photos.forEach(ph => {
        const img = document.createElement('img');
        img.alt = ph.file;
        photoUrl(p.id, pt.id, ph).then(u => { if (u) img.src = u; });
        img.addEventListener('click', e => { e.stopPropagation(); showPhoto(p, pt, ph); });
        strip.appendChild(img);
      });
      li.appendChild(strip);
    }
  });

  // =====================================================================
  // Lignes et surfaces
  // =====================================================================
  const shapesLayer = L.layerGroup().addTo(map);
  let draw = null;          // {kind, vertices: [ids], typeCode, carre} ; chemin en marchant : {walk, track: [positions], step, paused}
  const drawLine = L.polyline([], { color: '#f59e0b', weight: 4, dashArray: '8 6' });
  const drawFill = L.polygon([], { stroke: false, fillColor: '#7c3aed', fillOpacity: 0.22, interactive: false });

  function shapePoints(p, s) {
    if (Array.isArray(s.track) && s.track.length) return s.track;
    const byId = new Map(p.points.map(q => [q.id, q]));
    return s.vertices.map(id => byId.get(id)).filter(Boolean);
  }
  function shapeMeasure(p, s) {
    const pts = shapePoints(p, s);
    return Proj.measureLine(pts, s.kind === 'polygon');
  }
  const shapeText = (p, s) => {
    const m = shapeMeasure(p, s);
    return s.kind === 'polygon' ? `${m.area === null ? '—' : `${m.area.toFixed(2)} m²`} · périmètre ${m.perimeter === null ? '—' : `${m.perimeter.toFixed(2)} m`}` : `${m.length.toFixed(2)} m`;
  };

  /** Point de la surface le plus éloigné de ses bords : le nom du carré reste à l'intérieur, loin des angles, même en forme de L. */
  function centroid(pts) {
    const k = Math.cos(pts[0][0] * Math.PI / 180);
    const P = pts.map(([la, lo]) => [lo * k, la]);
    const xs = P.map(q => q[0]), ys = P.map(q => q[1]);
    const inside = (x, y) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
    const segD = (x, y, [ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0; return Math.hypot(x - ax - t * dx, y - ay - t * dy); };
    let best = null, bestD = -1;
    const N = 24, x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    for (let i = 1; i < N; i++) for (let j = 1; j < N; j++) {
      const x = x0 + (x1 - x0) * i / N, y = y0 + (y1 - y0) * j / N;
      if (!inside(x, y)) continue;
      const d = Math.min(...P.map((q, n) => segD(x, y, q, P[(n + 1) % P.length])));
      if (d > bestD) { bestD = d; best = [y, x / k]; }
    }
    return best ? L.latLng(best[0], best[1]) : L.latLngBounds(pts).getCenter();
  }
  function renderShapes(p) {
    shapesLayer.clearLayers();
    const shapes = (p && p.shapes) || [];
    $('shapeCard').classList.toggle('hidden', !shapes.length);
    $('shapeRows').innerHTML = '';
    shapes.forEach(s => {
      const pts = shapePoints(p, s).map(q => [q.lat, q.lon]);
      const style = { color: s.color || '#334155', weight: 4, opacity: 0.9, fillOpacity: 0.15 };
      if (pts.length >= 2) (s.kind === 'polygon' ? L.polygon(pts, style) : L.polyline(pts, style)).bindTooltip(`${esc(s.name)} · ${esc(s.type || '')} · ${esc(shapeText(p, s))}`).addTo(shapesLayer);
      // Carré : nom affiché en permanence au milieu
      if (s.type_code === 'CIM_CARRE' && s.kind === 'polygon' && pts.length >= 3) {
        L.marker(centroid(pts), { interactive: false, icon: L.divIcon({ className: 'carre-label', html: `<span>${esc(s.name)}</span>`, iconSize: null }) }).addTo(shapesLayer);
      }
      const li = document.createElement('li');
      const nom = s.attrs && s.attrs.voie_nom ? ` « ${esc(s.attrs.voie_nom)} »` : '';
      li.innerHTML = `<b>${esc(s.name)}</b>${nom} <span class="muted">${s.kind === 'polygon' ? 'Surface' : 'Ligne'} · ${esc(s.type || '')}</span><br>${esc(shapeText(p, s))} · ${pts.length} sommets${s.track ? ' · tracé en marchant' : ''}`;
      const edit = document.createElement('button');
      edit.className = 'small';
      edit.textContent = 'Attributs';
      edit.addEventListener('click', () => openAttrs(s, p));
      li.appendChild(edit);
      const del = document.createElement('button');
      del.className = 'small';
      del.textContent = 'Supprimer';
      CM.confirmButton(del, () => {
        p.shapes = p.shapes.filter(x => x.id !== s.id);
        CM.save();
        renderShapes(p);
      });
      li.appendChild(del);
      li.addEventListener('click', e => {
        if (e.target.closest('button') || pts.length < 2) return;
        CM.closeMenu();
        map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 20 });
      });
      $('shapeRows').appendChild(li);
    });
  }

  function drawStatus() {
    const p = CM.active();
    $('dockCarre').classList.toggle('hidden', !!draw || !p || CM.typeStore.current !== 'CIM_CARRE');
    $('btnDrawPause').classList.toggle('hidden', !(draw && draw.walk));
    $('btnDrawHere').classList.toggle('hidden', !(draw && draw.walk));
    if (!draw || !p) { $('drawBar').classList.add('hidden'); $('drawBar').classList.remove('carre'); map.removeLayer(drawLine); map.removeLayer(drawFill); $('btnDrawDone').textContent = 'Terminer'; return; }
    const s = { kind: draw.kind, vertices: draw.vertices, track: draw.walk ? draw.track : undefined };
    const pts = shapePoints(p, s);
    drawLine.setStyle({ color: draw.carre ? '#7c3aed' : '#f59e0b' });
    drawLine.setLatLngs(draw.kind === 'polygon' && pts.length > 2 ? [...pts, pts[0]].map(q => [q.lat, q.lon]) : pts.map(q => [q.lat, q.lon]));
    if (!map.hasLayer(drawLine)) drawLine.addTo(map);
    // Carré ou surface en marchant : surface remplie dès le 3e angle, pour voir le carré se dessiner
    const fill = draw.carre || (draw.walk && draw.kind === 'polygon');
    drawFill.setStyle({ fillColor: draw.carre ? '#7c3aed' : '#f59e0b' });
    drawFill.setLatLngs(fill && pts.length > 2 ? pts.map(q => [q.lat, q.lon]) : []);
    if (fill && !map.hasLayer(drawFill)) drawFill.addTo(map);
    $('drawBar').classList.remove('hidden');
    $('drawBar').classList.toggle('carre', !!draw.carre);
    $('btnDrawDone').textContent = draw.carre ? 'Valider le carré' : 'Terminer';
    $('btnDrawPause').textContent = draw.paused ? 'Reprendre' : 'Pause';
    if (draw.walk) {
      const g = CM.live.gga;
      const q = !g ? 'pas de position' : g.fixQ === 4 ? 'RTK fixe' : g.fixQ === 5 ? 'RTK flottant' : g.fix || 'position';
      $('drawText').textContent = `${draw.type} : ${pts.length} sommet${pts.length > 1 ? 's' : ''}` + (pts.length > 1 ? ` · ${shapeText(p, s)}` : '') +
        ` · ${q}` + (draw.paused ? ' — en pause' : ` — ${draw.kind === 'polygon' ? 'fais le tour de la surface' : 'marche le long du chemin'} (un sommet tous les ${String(draw.step).replace('.', ',')} ${draw.unit})`);
      return;
    }
    $('drawText').textContent = draw.carre
      ? `Carré : ${pts.length} angle${pts.length > 1 ? 's' : ''}` + (pts.length > 2 ? ` · ${shapeMeasure(p, s).area.toFixed(0)} m²` : '') +
        (pts.length < 3 ? ' — mesure les angles du carré, un par un' : ' — mesure l’angle suivant, ou valide quand le tour est fini')
      : `${draw.kind === 'polygon' ? 'Surface' : 'Ligne'} en cours : ${pts.length} sommet${pts.length > 1 ? 's' : ''}` +
        (pts.length > 1 ? ` · ${shapeText(p, s)}` : '') + ' — touche un point sur la carte ou mesure le suivant';
  }
  /** Tracé d'un carré du cimetière : chaque point « Limite de carré » mesuré devient un angle, sans limite de nombre. */
  function startCarre() {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    if (draw) endDraw(false);
    stopPick();
    stopRule();
    if (CM.typeStore.current !== 'CIM_CARRE') CM.chooseType('CIM_CARRE');
    draw = { kind: 'polygon', vertices: [], typeCode: 'CIM_CARRE', carre: true };
    CM.closeMenu();
    drawStatus();
    CM.renderPoints();
  }
  /** Lettre suivante pour un nouveau carré (A, B, C…, puis AA, AB…). */
  function nextCarreName(p) {
    const used = new Set((p.shapes || []).filter(s => s.type_code === 'CIM_CARRE').map(s => String((s.attrs && s.attrs.cim_carre) || '').toUpperCase()));
    for (let i = 0; i < 702; i++) {
      const n = i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
      if (!used.has(n)) return n;
    }
    return '';
  }
  function startDraw(kind) {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    stopPick();
    stopRule();
    draw = { kind, vertices: [], typeCode: CM.typeStore.current };
    CM.closeMenu();
    drawStatus();
    CM.renderPoints();
  }
  /** Écart entre sommets saisi : mètres (0,1 à 1000) ou secondes (1 à 3600). */
  function walkSetting() {
    const unit = $('walkUnit').value === 's' ? 's' : 'm', v = num($('walkStep').value);
    const ok = Number.isFinite(v) && (unit === 's' ? v >= 1 && v <= 3600 : v >= 0.1 && v <= 1000);
    return ok ? { step: v, unit } : null;
  }
  $('walkStep').value = opts.walkStep || '2';
  $('walkUnit').value = opts.walkUnit === 's' ? 's' : 'm';
  ['walkStep', 'walkUnit'].forEach(id => $(id).addEventListener('change', () => {
    if (!walkSetting()) return;
    opts.walkStep = $('walkStep').value.trim();
    opts.walkUnit = $('walkUnit').value;
    saveOpts();
  }));
  /** Chemin ou surface tracé en marchant : un sommet est posé automatiquement tous les « step » mètres ou secondes. */
  function startWalk(kind) {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    const w = walkSetting();
    if (!w) { toast('Écart entre sommets : de 0,1 à 1000 mètres, ou de 1 à 3600 secondes', 5000); return; }
    if (draw && draw.walk && draw.track.length > 1) { toast('Un tracé est déjà en cours : termine-le ou annule-le'); return; }
    stopPick();
    stopRule();
    const t = CM.currentType();
    draw = { kind, vertices: [], track: [], walk: true, paused: false, ...w, typeCode: t.code, type: t.label };
    CM.closeMenu();
    drawStatus();
    CM.renderPoints();
    if (kind === 'line' && !t.code.startsWith('OSM_')) toast('Astuce : choisis un type « chemins et voies » pour l’export OpenStreetMap', 6000);
  }
  /** Position actuelle au sol (canne retirée), au format d'un sommet de chemin. */
  function walkVertex(g) {
    if (!g || !g.fixQ || !Number.isFinite(g.lat) || !Number.isFinite(g.lon)) return null;
    const pole = CM.parseHeight(CM.cfg.antHeight) || 0;
    const gst = CM.live.gst;
    return {
      lat: g.lat, lon: g.lon, h_ellips: Number.isFinite(g.alt) && Number.isFinite(g.geoid) ? g.alt + g.geoid : null,
      alt_msl: Number.isFinite(g.alt) ? g.alt : null, h_antenne: pole, fix: g.fix, fix_q: g.fixQ,
      h_acc: gst ? Math.hypot(gst.stdLat, gst.stdLon) : null, t: Date.now()
    };
  }
  const metres = (a, b) => { const k = Math.cos(a.lat * Math.PI / 180); return Math.hypot((b.lat - a.lat) * 111320, (b.lon - a.lon) * 111320 * k); };
  function walkAdd(force) {
    if (!draw || !draw.walk || (draw.paused && !force)) return;
    const v = walkVertex(CM.live.gga);
    if (!v) { if (force) toast('Pas de position'); return; }
    const last = draw.track[draw.track.length - 1];
    // En secondes, rien n'est posé à l'arrêt : sinon les sommets s'empileraient au même endroit
    if (!force && last && (draw.unit === 's' ? v.t - last.t < draw.step * 1000 - 200 || metres(last, v) < 0.1 : metres(last, v) < draw.step)) return;
    if (force && last && metres(last, v) < 0.05) return;
    draw.track.push(v);
    if (force) tones([[1300, 0.05]]);
    drawStatus();
  }
  CM.hooks.gga.push(() => walkAdd(false));
  CM.hooks.tick.push(() => { if (draw && draw.walk) drawStatus(); });

  function addVertex(pt) {
    if (!draw) return;
    if (draw.walk) {
      // Point mesuré pendant le tracé (angle, croisement) : sommet précis à cet endroit
      draw.track.push({ lat: pt.lat, lon: pt.lon, h_ellips: pt.h_ellips, alt_msl: pt.alt_msl, h_antenne: pt.h_antenne, fix: pt.fix, fix_q: pt.fix_q, h_acc: pt.h_acc, t: Date.now(), point: pt.name });
      tones([[1300, 0.05]]);
      drawStatus();
      return;
    }
    if (draw.vertices[draw.vertices.length - 1] === pt.id) return;
    draw.vertices.push(pt.id);
    tones([[1300, 0.05]]);
    drawStatus();
  }
  function endDraw(keep) {
    const p = CM.active();
    if (keep && draw && p) {
      const min = draw.kind === 'polygon' ? 3 : 2;
      if ((draw.walk ? draw.track.length : draw.vertices.length) < min) { toast(`Il faut au moins ${min} points`); return; }
      if (draw.carre) { askCarreName(p); return; }
      const t = CM.typeByCode(draw.typeCode);
      p.shapes = p.shapes || [];
      const prefix = draw.kind === 'polygon' ? 'S' : 'L';
      const n = p.shapes.filter(s => s.name.startsWith(prefix)).length + 1;
      const shape = { id: CM.uid(), kind: draw.kind, name: `${prefix}${n}`, vertices: draw.vertices.slice(), created: new Date().toISOString(), notes: '', ...CM.typeFields(t) };
      if (draw.walk) shape.track = draw.track.slice();
      // Attributs remplis dans « Enregistrer un point » (nom du chemin, revêtement…), pour les clés de la catégorie
      const keys = window.PointTypes.attrsFor(t.group).map(a => a.key);
      const a = CM.attrForm ? CM.attrForm.get() : {};
      const attrs = Object.fromEntries(Object.entries(a).filter(([k, v]) => keys.includes(k) && v !== '' && v !== null && v !== undefined));
      if (Object.keys(attrs).length) shape.attrs = attrs;
      p.shapes.push(shape);
      CM.save();
      toast(`${draw.kind === 'polygon' ? 'Surface' : 'Ligne'} ${shape.name} : ${shapeText(p, shape)}`);
    }
    draw = null;
    drawStatus();
    CM.renderPoints();
  }
  /** Validation du carré : son nom (lettre proposée), puis enregistrement de la surface. */
  function askCarreName(p) {
    $('dcqName').value = nextCarreName(p);
    $('dcqInfo').textContent = `${draw.vertices.length} angles · ${shapeText(p, { kind: 'polygon', vertices: draw.vertices })}`;
    $('dlgCarre').returnValue = '';
    $('dlgCarre').showModal();
  }
  $('dlgCarre').addEventListener('close', () => {
    const p = CM.active();
    if ($('dlgCarre').returnValue !== 'ok' || !draw || !p) return;
    const nom = $('dcqName').value.trim() || nextCarreName(p);
    if ((p.shapes || []).some(s => s.type_code === 'CIM_CARRE' && String((s.attrs && s.attrs.cim_carre) || '').toUpperCase() === nom.toUpperCase())) {
      toast(`Le carré ${nom} existe déjà : choisis un autre nom`);
      setTimeout(() => askCarreName(p), 0);
      return;
    }
    const t = CM.typeByCode('CIM_CARRE');
    p.shapes = p.shapes || [];
    const shape = { id: CM.uid(), kind: 'polygon', name: `Carré ${nom}`, vertices: draw.vertices.slice(), created: new Date().toISOString(), notes: '', ...CM.typeFields(t), attrs: { cim_carre: nom } };
    p.shapes.push(shape);
    CM.save();
    toast(`Carré ${nom} enregistré : ${shapeText(p, shape)}`);
    draw = null;
    drawStatus();
    CM.renderPoints();
  });
  $('btnCimCarre').addEventListener('click', startCarre);
  $('dockCarre').addEventListener('click', startCarre);
  CM.hooks.tick.push(() => { if (!draw) $('dockCarre').classList.toggle('hidden', !CM.active() || CM.typeStore.current !== 'CIM_CARRE'); });
  // Type « chemins et voies » : bouton pour relier les points mesurés en une ligne (export OpenStreetMap)
  const isVoie = () => CM.currentType().group === 'OSM_VOIE';
  CM.hooks.tick.push(() => $('dockChemin').classList.toggle('hidden', !!draw || !CM.active() || !isVoie()));
  $('dockChemin').addEventListener('click', () => {
    startDraw('line');
    toast('Mesure les points du chemin un par un, ou touche des points déjà mesurés, puis « Terminer »', 6000);
  });

  $('btnNewLine').addEventListener('click', () => startDraw('line'));
  $('btnNewPolygon').addEventListener('click', () => startDraw('polygon'));
  $('btnDrawUndo').addEventListener('click', () => { if (draw) { (draw.walk ? draw.track : draw.vertices).pop(); drawStatus(); } });
  $('btnWalk').addEventListener('click', () => startWalk('line'));
  $('btnWalkArea').addEventListener('click', () => startWalk('polygon'));
  $('btnDrawPause').addEventListener('click', () => { if (draw && draw.walk) { draw.paused = !draw.paused; drawStatus(); } });
  $('btnDrawHere').addEventListener('click', () => walkAdd(true));
  $('btnDrawDone').addEventListener('click', () => endDraw(true));
  $('btnDrawCancel').addEventListener('click', () => endDraw(false));
  // Un point « Limite de carré » mesuré hors tracé commence un nouveau carré
  CM.hooks.pointSaved.push(pt => {
    if (!draw && pt.type_code === 'CIM_CARRE' && pt.kind !== 'track') startCarre();
    if (draw) addVertex(pt);
  });

  // =====================================================================
  // Règle : distance et surface entre des endroits touchés sur la carte (rien n'est enregistré)
  // =====================================================================
  let rule = null;          // { dots: [marqueurs déplaçables] }
  const ruleLayer = L.layerGroup();
  const ruleLine = L.polyline([], { color: '#db2777', weight: 3, interactive: false });
  const ruleClose = L.polyline([], { color: '#db2777', weight: 2, dashArray: '4 6', interactive: false });
  const ruleFill = L.polygon([], { stroke: false, fillColor: '#db2777', fillOpacity: 0.15, interactive: false });
  const longText = d => (d >= 10000 ? `${(d / 1000).toFixed(2)} km` : `${d.toFixed(2)} m`);
  const areaText = a => (a >= 10000 ? `${(a / 10000).toFixed(4)} ha` : `${a.toFixed(1)} m²`);

  function renderRule() {
    const ll = rule.dots.map(d => d.getLatLng());
    const pts = ll.map(q => ({ lat: q.lat, lon: q.lng }));
    ruleLine.setLatLngs(ll);
    ruleFill.setLatLngs(ll.length > 2 ? ll : []);
    ruleClose.setLatLngs(ll.length > 2 ? [ll[ll.length - 1], ll[0]] : []);
    $('btnRuleUndo').disabled = $('btnRuleClear').disabled = !ll.length;
    if (ll.length < 2) { $('ruleText').textContent = ll.length ? 'Touche l’endroit suivant' : 'Touche la carte au premier endroit'; return; }
    const line = Proj.measureLine(pts, false).length;
    const parts = [`Distance : ${longText(line)}`];
    if (ll.length > 2) {
      const m = Proj.measureLine(pts, true);
      parts.push(`Dernier tronçon : ${longText(Proj.dist2d(pts[pts.length - 2], pts[pts.length - 1]))}`, `Surface : ${areaText(m.area)}`, `Périmètre : ${longText(m.perimeter)}`);
    }
    // Un morceau par ligne : chacun est traduit séparément
    $('ruleText').replaceChildren(...parts.map(t => { const d = document.createElement('div'); d.textContent = t; return d; }));
  }
  function addRule(latlng) {
    const last = rule.dots[rule.dots.length - 1];
    if (last && map.latLngToContainerPoint(last.getLatLng()).distanceTo(map.latLngToContainerPoint(latlng)) < 4) return;   // double appui
    const dot = L.marker(latlng, { draggable: true, zIndexOffset: 1500, icon: L.divIcon({ className: 'rule-dot', html: '<span></span>', iconSize: [30, 30], iconAnchor: [15, 15] }) });
    dot.on('drag', renderRule);
    dot.addTo(ruleLayer);
    rule.dots.push(dot);
    renderRule();
  }
  function startRule() {
    if (rule) { stopRule(); return; }
    if (draw) { toast('Un tracé est déjà en cours : termine-le ou annule-le'); return; }
    if (stake) { toast('Arrête d’abord l’implantation'); return; }
    stopPick();
    rule = { dots: [] };
    // La carte ne doit pas revenir sur la position pendant la mesure
    if ($('follow').checked) { $('follow').checked = false; $('follow').dispatchEvent(new Event('change')); }
    CM.closeMenu();
    map.doubleClickZoom.disable();
    [ruleLayer, ruleFill, ruleLine, ruleClose].forEach(l => l.addTo(map));
    $('map').classList.add('picking');
    $('ruleBar').classList.remove('hidden');
    $('btnRule').classList.add('on');
    renderRule();
  }
  function stopRule() {
    if (!rule) return;
    rule = null;
    ruleLayer.clearLayers();
    [ruleLayer, ruleFill, ruleLine, ruleClose].forEach(l => map.removeLayer(l));
    map.doubleClickZoom.enable();
    $('map').classList.remove('picking');
    $('ruleBar').classList.add('hidden');
    $('btnRule').classList.remove('on');
  }
  $('btnRule').addEventListener('click', startRule);
  $('btnRuleTool').addEventListener('click', () => { if (rule) CM.closeMenu(); else startRule(); });
  $('btnRuleClose').addEventListener('click', stopRule);
  $('btnRuleUndo').addEventListener('click', () => { const d = rule && rule.dots.pop(); if (d) { ruleLayer.removeLayer(d); renderRule(); } });
  $('btnRuleClear').addEventListener('click', () => { if (rule) { rule.dots = []; ruleLayer.clearLayers(); renderRule(); } });

  /** Point du projet le plus proche d'un clic (à moins de 30 pixels). */
  function nearestPoint(latlng) {
    const p = CM.active();
    if (!p) return null;
    const c = map.latLngToContainerPoint(latlng);
    let best = null, bestD = 30;
    p.points.forEach(q => {
      if (q.kind === 'track') return;
      const d = map.latLngToContainerPoint([q.lat, q.lon]).distanceTo(c);
      if (d < bestD) { bestD = d; best = q; }
    });
    return best;
  }

  // =====================================================================
  // Fichiers importés (couches)
  // =====================================================================
  const importLayer = L.layerGroup().addTo(map);
  let layers = [];               // couches du projet actif
  const LAYER_COLORS = ['#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#0f766e'];
  const layerKey = (projectId, id) => `${projectId}/${id}`;

  async function loadLayers(p) {
    layers = [];
    if (p) {
      const entries = await Store.entries('layers', `${p.id}/`);
      layers = entries.map(([, v]) => v).sort((a, b) => (a.created < b.created ? -1 : 1));
    }
    renderLayers();
    fillStakeSelect();
  }
  const storeLayer = (p, l) => Store.put('layers', layerKey(p.id, l.id), l);

  function featurePopup(l, f, i) {
    const props = Object.entries(f.props || {}).filter(([k, v]) => v !== '' && v !== null && k !== 'label').slice(0, 12)
      .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
    const c = f.coords[0];
    return `<b>${esc(f.name || l.name)}</b><table class="mini">${props}</table>` +
      (f.geom === 'Point' && c.z !== null ? `<div>Z ${c.z.toFixed(3)} m</div>` : '') +
      `<button type="button" class="small primary" data-stake-layer="${esc(l.id)}" data-stake-feature="${i}">Implanter${f.geom === 'Point' ? '' : ' le sommet le plus proche'}</button>`;
  }

  function renderLayers() {
    importLayer.clearLayers();
    $('layerRows').innerHTML = '';
    layers.forEach(l => {
      if (l.visible) {
        l.features.forEach((f, i) => {
          const ll = f.coords.map(c => [c.lat, c.lon]);
          let m;
          if (f.geom === 'Point') {
            m = f.props && f.props.label
              ? L.marker(ll[0], { icon: L.divIcon({ className: 'import-label', html: esc(f.name), iconSize: null }) })
              : L.circleMarker(ll[0], { radius: 5, color: l.color, weight: 2, fillColor: '#fff', fillOpacity: 1 });
          } else if (f.geom === 'Line') m = L.polyline(ll, { color: l.color, weight: 2 });
          else m = L.polygon(ll, { color: l.color, weight: 2, fillOpacity: 0.08 });
          if (f.name) m.bindTooltip(esc(f.name));
          m.bindPopup(() => featurePopup(l, f, i));
          m.addTo(importLayer);
        });
      }
      const li = document.createElement('li');
      const nPts = l.features.filter(f => f.geom === 'Point').length;
      li.innerHTML = `<label class="check"><input type="checkbox"${l.visible ? ' checked' : ''}> <span class="swatch" style="background:${esc(l.color)}"></span> <b>${esc(l.name)}</b></label>` +
        `<div class="muted">${l.features.length} objets (${nPts} points) · ${esc(l.crs || '')}</div>`;
      li.querySelector('input').addEventListener('change', e => {
        l.visible = e.target.checked;
        storeLayer(CM.active(), l);
        renderLayers();
      });
      const zoom = document.createElement('button');
      zoom.className = 'small';
      zoom.textContent = 'Voir';
      zoom.addEventListener('click', () => {
        const all = l.features.flatMap(f => f.coords.map(c => [c.lat, c.lon]));
        if (all.length) { CM.closeMenu(); map.fitBounds(L.latLngBounds(all).pad(0.2), { maxZoom: 19 }); }
      });
      const del = document.createElement('button');
      del.className = 'small';
      del.textContent = 'Retirer';
      CM.confirmButton(del, async () => {
        await Store.del('layers', layerKey(CM.active().id, l.id));
        layers = layers.filter(x => x !== l);
        renderLayers();
        fillStakeSelect();
      });
      const row = document.createElement('div');
      row.className = 'row';
      row.append(zoom, del);
      li.appendChild(row);
      $('layerRows').appendChild(li);
    });
  }

  map.on('popupopen', e => {
    const btn = e.popup.getElement().querySelector('[data-stake-layer]');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const l = layers.find(x => x.id === btn.dataset.stakeLayer);
      const f = l && l.features[Number(btn.dataset.stakeFeature)];
      if (!f) return;
      let c = f.coords[0];
      if (f.geom !== 'Point') {
        const ref = here() || e.popup.getLatLng();
        c = f.coords.reduce((best, q) => (Proj.dist2d(ref, q) < Proj.dist2d(ref, best) ? q : best), f.coords[0]);
      }
      map.closePopup();
      startStake({ name: f.name || l.name, lat: c.lat, lon: c.lon, z: c.z });
    });
  });

  $('importFile').addEventListener('change', async e => {
    const files = [...e.target.files];
    e.target.value = '';
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    if (!files.length) return;
    $('importMsg').textContent = 'Lecture du fichier…';
    try {
      const res = await window.Importers.read(files, $('importCrs').value);
      if (!res.features.length) throw new Error('aucun objet trouvé');
      const main = files.find(f => /\.(zip|shp)$/i.test(f.name)) || files[0];
      const l = {
        id: CM.uid(), name: main.name.replace(/\.[^.]+$/, ''), crs: res.crs, visible: true,
        color: LAYER_COLORS[layers.length % LAYER_COLORS.length], created: new Date().toISOString(), features: res.features
      };
      await storeLayer(p, l);
      layers.push(l);
      renderLayers();
      fillStakeSelect();
      const all = l.features.flatMap(f => f.coords.map(c => [c.lat, c.lon]));
      CM.closeMenu();
      map.fitBounds(L.latLngBounds(all).pad(0.2), { maxZoom: 19 });
      $('importMsg').textContent = `${l.name} : ${l.features.length} objets importés (${res.crs}).`;
      toast(`${l.features.length} objets importés`);
    } catch (err) {
      $('importMsg').textContent = `Import impossible : ${err.message}`;
    }
  });

  // =====================================================================
  // Outils regroupés par fonction : un seul groupe ouvert à la fois, le dernier ouvert est retenu
  // =====================================================================
  const groups = [...document.querySelectorAll('.tool-group')];
  groups.forEach(g => {
    if (g.dataset.group === opts.toolGroup) g.open = true;
    g.addEventListener('toggle', () => {
      if (g.open) {
        groups.forEach(o => { if (o !== g) o.open = false; });
        opts.toolGroup = g.dataset.group;
        // En-tête du groupe ouvert en haut du volet (après la fermeture des autres, qui change la mise en page)
        requestAnimationFrame(() => {
          const pane = g.closest('.sidepane');
          if (pane) pane.scrollTop += g.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8;
        });
      } else if (opts.toolGroup === g.dataset.group && !groups.some(o => o.open)) opts.toolGroup = '';
      saveOpts();
    });
  });
  /** Ouvre le groupe qui contient un élément (ex. une carte demandée depuis un autre écran). */
  CM.openToolOf = el => { const g = el && el.closest('.tool-group'); if (g) g.open = true; };

  // =====================================================================
  // Couches WMS, WMTS et XYZ ajoutées par l'utilisateur
  // =====================================================================
  const LYR_HINT = {
    wms: 'Adresse du service WMS, sans paramètres (ex. https://data.geopf.fr/wms-r). « Lister les couches » lit le GetCapabilities.',
    wmts: 'Adresse du service WMTS (ex. https://data.geopf.fr/wmts). Seules les grilles Web Mercator (PM, GoogleMapsCompatible, EPSG:3857) sont affichables.',
    xyz: 'Gabarit des tuiles avec {z}, {x} et {y} (ex. https://tile.openstreetmap.org/{z}/{x}/{y}.png).'
  };
  function lyrKind() {
    const k = $('lyrKind').value;
    $('lyrHint').textContent = LYR_HINT[k];
    $('lyrWmsBox').classList.toggle('hidden', k === 'xyz');
    $('lyrMatrixBox').classList.toggle('hidden', k !== 'wmts');
    $('btnLyrCaps').classList.toggle('hidden', k === 'xyz');
  }
  $('lyrKind').addEventListener('change', lyrKind);
  lyrKind();

  /** Lecture du GetCapabilities : liste des couches (nom, titre), formats et grilles proposés. */
  $('btnLyrCaps').addEventListener('click', async () => {
    const kind = $('lyrKind').value, base = $('lyrUrl').value.trim();
    if (!/^https?:\/\//.test(base)) { $('lyrMsg').textContent = 'Saisis d’abord l’adresse du service (https://…).'; return; }
    const url = `${base}${base.includes('?') ? '&' : '?'}SERVICE=${kind.toUpperCase()}&REQUEST=GetCapabilities`;
    $('lyrMsg').textContent = 'Lecture des couches…';
    try {
      const r = await fetch(url, { mode: 'cors' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const xml = new DOMParser().parseFromString(await r.text(), 'text/xml');
      const kids = (el, name) => [...el.children].filter(c => c.localName === name);
      const text = (el, name) => { const c = el && kids(el, name)[0]; return c ? c.textContent.trim() : ''; };
      let items = [];
      if (kind === 'wms') {
        items = [...xml.getElementsByTagNameNS('*', 'Layer')].map(l => ({ id: text(l, 'Name'), title: text(l, 'Title') })).filter(l => l.id);
        const fm = [...xml.getElementsByTagNameNS('*', 'GetMap')][0];
        const formats = fm ? kids(fm, 'Format').map(f => f.textContent.trim()) : [];
        if (formats.length && !formats.includes($('lyrFormat').value)) $('lyrFormat').value = formats.includes('image/png') ? 'image/png' : formats[0];
      } else {
        items = [...xml.getElementsByTagNameNS('*', 'Layer')].map(l => ({
          id: text(l, 'Identifier'), title: text(l, 'Title'),
          sets: kids(l, 'TileMatrixSetLink').map(k => text(k, 'TileMatrixSet')),
          formats: kids(l, 'Format').map(f => f.textContent.trim()),
          style: (kids(l, 'Style').map(st => text(st, 'Identifier'))[0]) || 'normal'
        })).filter(l => l.id);
      }
      if (!items.length) throw new Error('aucune couche');
      const sel = $('lyrList');
      sel.innerHTML = '<option value="">Choisir une couche…</option>';
      items.slice(0, 2000).forEach((l, i) => sel.add(new Option(l.title ? `${l.title} (${l.id})` : l.id, String(i))));
      sel.classList.remove('hidden');
      sel.onchange = () => {
        const l = items[Number(sel.value)];
        if (!l) return;
        $('lyrLayers').value = l.id;
        if (!$('lyrName').value.trim() || $('lyrName').dataset.auto) { $('lyrName').value = l.title || l.id; $('lyrName').dataset.auto = '1'; }
        if (kind === 'wmts') {
          const pm = l.sets.find(sm => /^(PM|GoogleMapsCompatible|EPSG:3857|WebMercatorQuad)$/i.test(sm)) || l.sets.find(sm => /3857|google|mercator|^pm/i.test(sm));
          $('lyrMatrix').value = pm || l.sets[0] || 'PM';
          if (l.formats.length) $('lyrFormat').value = l.formats.includes('image/png') ? 'image/png' : l.formats[0];
          $('lyrStyle').value = l.style;
          $('lyrMsg').textContent = pm ? '' : 'Attention : cette couche ne propose pas de grille Web Mercator, elle risque de ne pas s’afficher.';
        }
      };
      $('lyrMsg').textContent = `${items.length} couches trouvées : choisis-en une dans la liste.`;
    } catch (e) {
      $('lyrMsg').textContent = `Lecture impossible (${e.message}). Le service refuse peut-être les applications web (CORS) : saisis le nom de la couche à la main.`;
    }
  });
  $('lyrName').addEventListener('input', () => { delete $('lyrName').dataset.auto; });

  $('btnLyrAdd').addEventListener('click', () => {
    const kind = $('lyrKind').value, url = $('lyrUrl').value.trim();
    if (!/^https?:\/\//.test(url)) { $('lyrMsg').textContent = 'L’adresse doit commencer par https://'; return; }
    if (kind === 'xyz' && !(/\{z\}/i.test(url) || /\{TileMatrix\}/i.test(url))) { $('lyrMsg').textContent = 'Le gabarit XYZ doit contenir {z}, {x} et {y}.'; return; }
    if (kind !== 'xyz' && !$('lyrLayers').value.trim()) { $('lyrMsg').textContent = 'Indique le nom de la couche (ou « Lister les couches »).'; return; }
    const def = {
      kind, url, name: $('lyrName').value.trim() || $('lyrLayers').value.trim() || 'Ma couche',
      layers: $('lyrLayers').value.trim(), format: $('lyrFormat').value, style: $('lyrStyle').value.trim(),
      matrixSet: $('lyrMatrix').value.trim() || 'PM', maxZoom: Number($('lyrMaxZoom').value) || 19
    };
    CM.customLayers.add(def);
    ['lyrName', 'lyrLayers', 'lyrStyle'].forEach(id => { $(id).value = ''; });
    $('lyrList').classList.add('hidden');
    $('lyrMsg').textContent = `Couche « ${def.name} » ajoutée et affichée. Elle est dans le panneau Couches de la carte.`;
  });

  function renderMyLayers() {
    renderMbtiles();
    const list = CM.customLayers.list().filter(d => d.kind !== 'mbtiles');   // déjà sur l'appareil : rien à télécharger
    const ul = $('lyrMine');
    ul.innerHTML = '';
    list.forEach(d => {
      const li = document.createElement('li');
      li.innerHTML = `<span><b>${esc(d.name)}</b> <small>${esc(d.kind.toUpperCase())} · ${esc(d.layers || d.url)}</small></span>`;
      const btn = document.createElement('button');
      btn.className = 'small';
      btn.textContent = 'Supprimer';
      CM.confirmButton(btn, () => CM.customLayers.remove(d.id));
      li.appendChild(btn);
      ul.appendChild(li);
    });
    // Mêmes couches proposées pour la carte hors connexion
    const box = $('offlineCustom');
    const keep = new Set([...box.querySelectorAll('input:checked')].map(c => c.value));
    box.innerHTML = '';
    list.forEach(d => {
      const lab = document.createElement('label');
      lab.className = 'check';
      lab.innerHTML = `<input type="checkbox" class="offline-layer" value="custom:${esc(d.id)}"${keep.has(`custom:${d.id}`) ? ' checked' : ''}> ${esc(d.name)}`;
      box.appendChild(lab);
    });
  }
  // ---------- Cartes MBTiles ----------
  const sizeText = n => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} Go` : n >= 1e6 ? `${(n / 1e6).toFixed(0)} Mo` : `${Math.max(1, Math.round(n / 1e3))} ko`);
  const zoomMbtiles = d => {
    if (!d.bounds) return;
    CM.closeMenu();
    if ($('follow').checked) { $('follow').checked = false; $('follow').dispatchEvent(new Event('change')); }
    const b = L.latLngBounds([d.bounds[0], d.bounds[1]], [d.bounds[2], d.bounds[3]]);
    // La couche n'apparaît qu'à partir de son premier niveau moins 2
    map.setView(b.getCenter(), Math.min(22, Math.max(map.getBoundsZoom(b), d.minZoom - 1, 0)));
  };
  function renderMbtiles() {
    const ul = $('mbtMine');
    ul.innerHTML = '';
    CM.customLayers.list().filter(d => d.kind === 'mbtiles').forEach(d => {
      const li = document.createElement('li');
      li.innerHTML = `<span><b>${esc(d.name)}</b> <small>${esc(String(d.format).toUpperCase())} · zoom ${d.minZoom}–${d.maxZoom} · ${esc(sizeText(d.size))}</small></span>`;
      const go = document.createElement('button');
      go.className = 'small';
      go.textContent = 'Voir';
      go.addEventListener('click', () => zoomMbtiles(d));
      const del = document.createElement('button');
      del.className = 'small';
      del.textContent = 'Supprimer';
      CM.confirmButton(del, () => CM.customLayers.remove(d.id));
      li.append(go, del);
      ul.appendChild(li);
      window.Mbtiles.get(d.id).catch(() => { li.querySelector('small').textContent = 'fichier absent de cet appareil'; });
    });
  }
  let mbtRun = null;
  $('mbtFile').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file || mbtRun) return;
    mbtRun = { stop: false };
    $('mbtLbl').classList.add('hidden');
    $('btnMbtStop').classList.remove('hidden');
    $('mbtMsg').textContent = 'Lecture du fichier…';
    const id = CM.uid();
    try {
      const info = await window.Mbtiles.add(id, file, (n, total) => {
        $('mbtMsg').textContent = n < total ? `Copie : ${Math.floor(100 * n / total)} %` : 'Vérification de la carte…';
      }, () => mbtRun.stop);
      const def = CM.customLayers.add({ id, kind: 'mbtiles', opacity: 100, ...info, name: info.name || file.name.replace(/\.mbtiles$/i, '') || 'Carte MBTiles' });
      $('mbtMsg').textContent = `Carte « ${def.name} » importée et affichée. Elle est dans le panneau Couches de la carte.`;
      zoomMbtiles(def);
      toast('Carte importée');
    } catch (err) {
      $('mbtMsg').textContent = `Import impossible : ${err.message}`;
    }
    mbtRun = null;
    e.target.value = '';
    $('mbtLbl').classList.remove('hidden');
    $('btnMbtStop').classList.add('hidden');
  });
  $('btnMbtStop').addEventListener('click', () => { if (mbtRun) mbtRun.stop = true; });
  CM.customLayers.onChange(renderMyLayers);
  renderMyLayers();

  // =====================================================================
  // Coordonnées : copie, ouverture dans une application de carte, point saisi
  // =====================================================================
  function copyText(text) {
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    };
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, fallback);
    return Promise.resolve(fallback());
  }
  function copyCoords(pt) {
    const z = groundZ(pt);
    const text = `${pt.name} : ${CM.coordText(pt.lat, pt.lon)}${z === null ? '' : `, Z ${z.toFixed(3)} m IGN69`}`;
    copyText(text).then(ok => toast(ok ? `Copié : ${text}` : 'Copie impossible sur cet appareil'));
  }
  /** Google Maps, Waze, Plans… : le téléphone propose les applications installées. */
  function openInMaps(lat, lon) {
    const url = window.Coords.mapUrl(lat, lon);
    if (native && native.openMap) native.openMap(lat, lon);
    else if (native && native.openExternal) native.openExternal(url);
    else window.open(url, '_blank', 'noopener');
  }

  const ctAuto = $('ctCrs').querySelector('option[value="auto"]');
  if (ctAuto) ctAuto.textContent = 'Automatique (d’après les nombres)';
  // Le WebView peut recopier une ancienne valeur de formulaire après une mise à jour : on repart toujours d'« Automatique »
  $('ctCrs').value = 'auto';
  window.addEventListener('pageshow', () => { if (!$('ctPaste').value && !$('ctX').value) $('ctCrs').value = 'auto'; });
  /** Lecture du formulaire : texte collé en priorité, sinon les cases X / Y / Z. */
  function readTyped() {
    const choice = $('ctCrs').value;
    const pasted = $('ctPaste').value.trim();
    const r = window.Coords.parse(pasted || `${$('ctX').value} ${$('ctY').value}`, choice);
    if (r.error) return r;
    const zText = $('ctZ').value.trim();
    if (zText) {
      const z = num(zText);
      if (!Number.isFinite(z)) return { error: 'Altitude Z non valable' };
      r.z = z;
    }
    return r;
  }
  function previewTyped() {
    const empty = !$('ctPaste').value.trim() && !$('ctX').value.trim() && !$('ctY').value.trim();
    if (empty) { $('ctPreview').textContent = ''; return null; }
    const r = readTyped();
    if (r.error) { $('ctPreview').textContent = r.error; return null; }
    const sys = r.choice === 'wgs84' ? 'WGS 84' : r.choice === 'l93' ? 'Lambert 93' : r.choice.toUpperCase();
    $('ctPreview').textContent = `${sys} reconnu : ${window.Coords.format(r.lat, r.lon, 'dd')} · ${window.Coords.format(r.lat, r.lon, 'l93')}` +
      `${r.z === null ? '' : ` · Z ${r.z.toFixed(3)} m`}${r.notes.length ? `. ${r.notes.join('. ')}.` : ''}`;
    return r;
  }
  ['ctPaste', 'ctX', 'ctY', 'ctZ', 'ctCrs'].forEach(id => $(id).addEventListener('input', previewTyped));
  $('ctCrs').addEventListener('change', previewTyped);

  function createTyped(thenStake) {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    const r = previewTyped();
    if (!r) { $('ctMsg').textContent = $('ctPreview').textContent ? '' : 'Saisis ou colle des coordonnées.'; return; }
    const t = CM.currentType();
    const name = $('ctName').value.trim() || CM.nextName(p);
    const note = $('ctNote').value.trim();
    // Altitude IGN69 donnée : hauteur ellipsoïdale retrouvée par la grille RAF20 pour que tous les calculs restent justes
    const sep = r.z === null ? null : window.Geoid.separation(r.lat, r.lon);
    const hEll = r.z === null ? null : r.z + (sep === null ? 0 : sep);
    const source = $('ctPaste').value.trim() || `${$('ctX').value.trim()} ${$('ctY').value.trim()}`;
    const pt = {
      id: CM.uid(), name, lat: r.lat, lon: r.lon,
      h_ellips: hEll, alt_msl: r.z, geoid_sep: sep, h_antenne: r.z === null ? null : 0,
      fix: 'saisi', fix_q: null, sats: null, epochs: 0, h_acc: null, v_acc: null, created: new Date().toISOString(),
      notes: `Point saisi (non mesuré) : ${source} (${r.choice === 'wgs84' ? 'WGS 84' : r.choice === 'l93' ? 'Lambert 93' : r.choice.toUpperCase()})${r.z === null ? ', sans altitude' : `, Z ${r.z.toFixed(3)} m IGN69`}.${note ? ` ${note}` : ''}`,
      ...CM.typeFields(t), methode: 'coordonnées saisies', saisi: true
    };
    const a = CM.attrForm.get();
    if (Object.keys(a).length) pt.attrs = { ...a };
    p.points.push(pt);
    CM.save();
    ['ctPaste', 'ctX', 'ctY', 'ctZ', 'ctName', 'ctNote'].forEach(id => { $(id).value = ''; });
    CM.refreshName();
    $('ctPreview').textContent = '';
    $('ctMsg').textContent = '';
    $('dlgCoords').close();
    toast(`${pt.type} « ${pt.name} » créé (point saisi). ${r.notes.join('. ')}`.trim());
    CM.renderProjects();
    CM.renderPoints();
    CM.hooks.pointSaved.forEach(fn => { try { fn(pt, p); } catch (e) { /* module en erreur : le point reste enregistré */ } });
    if (thenStake) { CM.closeMenu(); startStake({ name: pt.name, lat: pt.lat, lon: pt.lon, z: r.z }); }
    else CM.map.setView([pt.lat, pt.lon], Math.max(CM.map.getZoom(), 18));
  }
  /** Fenêtre « Point par coordonnées », ouverte depuis la barre du bas (téléphone) ou la carte Mesurer. */
  const ctPlaceholder = () => { const p = CM.active(); $('ctName').placeholder = p ? CM.nextName(p) : ''; };
  new MutationObserver(ctPlaceholder).observe($('ctType'), { childList: true });
  function openCoords() {
    if (!CM.active()) { toast('Crée d’abord un projet'); $('btnNewProject').click(); return; }
    CM.closeMenu();
    ctPlaceholder();
    $('ctMsg').textContent = '';
    if (!$('ctPaste').value && !$('ctX').value) $('ctCrs').value = 'auto';
    previewTyped();
    $('dlgCoords').showModal();
    $('btnCtCancel').focus();     // pas de clavier qui surgit à l'ouverture
  }
  CM.openCoords = openCoords;
  $('btnCtToggle').addEventListener('click', openCoords);
  $('dockCoords').addEventListener('click', openCoords);
  $('btnCtCancel').addEventListener('click', () => $('dlgCoords').close());
  $('btnCtCreate').addEventListener('click', () => createTyped(false));
  $('btnCtStake').addEventListener('click', () => createTyped(true));

  // =====================================================================
  // Implantation
  // =====================================================================
  let stake = null;              // {name, lat, lon, z}
  const stakeMarker = L.marker([0, 0], { icon: L.divIcon({ className: 'stake-target', html: '<span></span>', iconSize: [30, 30], iconAnchor: [15, 15] }), zIndexOffset: 1000 });
  const stakeLine = L.polyline([], { color: '#0ea5e9', weight: 2, dashArray: '6 6' });
  let heading = null, headingAt = 0, lastBeep = 0, wasOnTarget = false;

  function onOrientation(e) {
    if (e.absolute === false && e.webkitCompassHeading === undefined) return;
    const angle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    const h = e.webkitCompassHeading !== undefined ? e.webkitCompassHeading : (360 - e.alpha);
    if (h === null || Number.isNaN(h)) return;
    heading = (h + angle + 360) % 360;
    headingAt = Date.now();
  }
  window.addEventListener('deviceorientationabsolute', onOrientation);

  function fillStakeSelect() {
    const sel = $('stakeSelect');
    const p = CM.active();
    sel.innerHTML = '<option value="">Choisir un point…</option>';
    if (p) {
      const g = document.createElement('optgroup');
      g.label = 'Points du projet';
      p.points.filter(q => q.kind !== 'track').forEach(q => g.appendChild(new Option(`${q.name} · ${q.type || ''}`, `p:${q.id}`)));
      if (g.children.length) sel.appendChild(g);
    }
    layers.forEach(l => {
      const g = document.createElement('optgroup');
      g.label = l.name;
      l.features.forEach((f, i) => { if (f.geom === 'Point' && !(f.props && f.props.label)) g.appendChild(new Option(f.name || `Point ${i + 1}`, `l:${l.id}:${i}`)); });
      if (g.children.length) sel.appendChild(g);
    });
  }
  $('stakeSelect').addEventListener('change', e => {
    const v = e.target.value;
    if (!v) return;
    const p = CM.active();
    if (v.startsWith('p:')) {
      const q = p.points.find(x => x.id === v.slice(2));
      if (q) startStake({ name: q.name, lat: q.lat, lon: q.lon, z: groundZ(q) });
    } else {
      const [, lid, i] = v.split(':');
      const l = layers.find(x => x.id === lid);
      const f = l && l.features[Number(i)];
      if (f) startStake({ name: f.name || l.name, lat: f.coords[0].lat, lon: f.coords[0].lon, z: f.coords[0].z });
    }
    e.target.value = '';
    CM.closeMenu();
  });
  $('btnStakeCoords').addEventListener('click', () => $('stakeCoordsBox').classList.toggle('hidden'));
  $('btnStakeGo').addEventListener('click', () => {
    const ll = typedToLatLon($('stakeCrs').value, $('stakeX').value, $('stakeY').value);
    if (!ll) { toast('Coordonnées non valables'); return; }
    const z = num($('stakeZ').value);
    CM.closeMenu();
    startStake({ name: $('stakeName').value.trim() || 'Implantation', lat: ll.lat, lon: ll.lon, z: Number.isFinite(z) ? z : null });
  });
  $('stakeTol').value = opts.stakeTol;
  $('stakeTol').addEventListener('change', () => { opts.stakeTol = $('stakeTol').value; saveOpts(); });
  const tolerance = () => { const t = num(opts.stakeTol); return Number.isFinite(t) && t > 0 ? t : 0.02; };

  // Choix d'un endroit sur la carte (implantation)
  let pick = null;
  function stopPick() { pick = null; $('map').classList.remove('picking'); if (!draw) $('drawBar').classList.add('hidden'); }
  $('btnStakeMap').addEventListener('click', () => {
    if (draw) endDraw(false);
    stopRule();
    pick = 'stake';
    CM.closeMenu();
    $('map').classList.add('picking');
    $('drawBar').classList.remove('hidden');
    $('drawText').textContent = 'Touche la carte à l’endroit à implanter (ou un point du projet).';
  });
  map.on('click', e => {
    if (rule) { addRule(e.latlng); return; }
    if (pick === 'stake') {
      const q = nearestPoint(e.latlng);
      stopPick();
      startStake(q ? { name: q.name, lat: q.lat, lon: q.lon, z: groundZ(q) } : { name: 'Point de la carte', lat: e.latlng.lat, lon: e.latlng.lng, z: null });
      return;
    }
    if (draw) {
      const q = nearestPoint(e.latlng);
      if (q) addVertex(q);
      else toast('Touche un point mesuré du projet');
    }
  });
  $('btnDrawCancel').addEventListener('click', stopPick);
  // Point du projet touché sur la carte (le doigt tombe sur son symbole, pas sur la carte)
  CM.hooks.pointClicked.push(q => {
    if (rule) { addRule(L.latLng(q.lat, q.lon)); return; }
    if (pick === 'stake') { stopPick(); startStake({ name: q.name, lat: q.lat, lon: q.lon, z: groundZ(q) }); return; }
    if (draw) addVertex(q);
  });

  function startStake(target) {
    stopRule();
    stake = target;
    wasOnTarget = false;
    $('stakePanel').classList.remove('hidden');
    $('stakeTitle').textContent = `Implantation : ${target.name}`;
    stakeMarker.setLatLng([target.lat, target.lon]).addTo(map);
    stakeLine.addTo(map);
    const h = here();
    if (h) map.fitBounds(L.latLngBounds([[h.lat, h.lon], [target.lat, target.lon]]).pad(0.4), { maxZoom: 21 });
    else map.setView([target.lat, target.lon], Math.max(map.getZoom(), 19));
    if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) DeviceOrientationEvent.requestPermission().catch(() => {});
    renderStake();
  }
  function stopStake() {
    stake = null;
    $('stakePanel').classList.add('hidden');
    map.removeLayer(stakeMarker);
    map.removeLayer(stakeLine);
  }
  $('btnStakeStop').addEventListener('click', stopStake);

  function renderStake() {
    if (!stake) return;
    const h = here();
    const panel = $('stakePanel');
    if (!h || !fresh()) {
      panel.dataset.state = 'wait';
      $('stakeDist').textContent = '—';
      $('stakeDir').textContent = 'En attente d’une position du module';
      $('stakeDh').textContent = '';
      stakeLine.setLatLngs([]);
      return;
    }
    const d = Proj.enu(h, stake);
    const dH = Math.hypot(d.dE, d.dN);
    const tol = tolerance();
    const on = dH <= tol;
    panel.dataset.state = on ? 'on' : dH < 1 ? 'near' : h.fixQ === 4 ? 'far' : 'float';
    $('stakeDist').textContent = dist(dH);
    const bearing = (Math.atan2(d.dE, d.dN) * 180 / Math.PI + 360) % 360;
    const useHeading = heading !== null && Date.now() - headingAt < 3000;
    $('stakeArrowG').setAttribute('transform', `rotate(${(useHeading ? bearing - heading : bearing).toFixed(1)})`);
    $('stakeArrowG').classList.toggle('hidden', on);
    $('stakeDot').classList.toggle('hidden', !on);
    const ns = d.dN >= 0 ? 'Nord' : 'Sud', eo = d.dE >= 0 ? 'Est' : 'Ouest';
    $('stakeDir').textContent = on ? `Sur le point (tolérance ${dist(tol)})` :
      `${dist(Math.abs(d.dN))} vers le ${ns} · ${dist(Math.abs(d.dE))} vers l’${eo === 'Est' ? 'Est' : 'Ouest'}${useHeading ? '' : ' (flèche : Nord en haut)'}` +
      (h.fixQ === 4 ? '' : ` · attention : ${h.fix}`);
    if (stake.z !== null && stake.z !== undefined && h.z !== null) {
      const dz = stake.z - h.z;
      $('stakeDh').textContent = `Hauteur : projet ${signed(dz)} m par rapport au terrain (${dz >= 0 ? 'remblai' : 'déblai'})`;
    } else $('stakeDh').textContent = stake.z === null || stake.z === undefined ? 'Pas d’altitude pour ce point' : 'Altitude du terrain inconnue';
    stakeLine.setLatLngs([[h.lat, h.lon], [stake.lat, stake.lon]]);
    // Bips de rapprochement (moins de 3 m), double bip sur le point
    const now = Date.now();
    if (on) {
      if (!wasOnTarget || now - lastBeep > 2500) { SOUNDS.onTarget(); lastBeep = now; }
    } else if (dH < 3) {
      const period = 150 + (dH / 3) * 1350;
      if (now - lastBeep > period) { SOUNDS.near(); lastBeep = now; }
    }
    wasOnTarget = on;
  }
  CM.hooks.gga.push(() => renderStake());
  CM.hooks.tick.push(() => renderStake());

  // Mesure du point implanté : enregistré dans le projet avec son écart au point théorique
  let stakeCapture = null;
  $('btnStakeMeasure').addEventListener('click', () => {
    if (!stake) return;
    if (CM.capture) { CM.cancelCapture('Mesure annulée.'); return; }
    stakeCapture = { ...stake };
    if (!CM.startCapture({ name: `${CM.slug(stake.name)}_imp`, label: 'Mesure du point implanté' })) stakeCapture = null;
  });
  CM.hooks.captureMeta.push(() => (stakeCapture ? { stake_pending: stakeCapture } : {}));
  CM.hooks.pointSaved.push((pt, p) => {
    if (!pt.stake_pending) return;
    const t = pt.stake_pending;
    delete pt.stake_pending;
    stakeCapture = null;
    const d = Proj.enu(t, pt);
    const z = groundZ(pt);
    pt.stake = {
      target: t.name, lat: t.lat, lon: t.lon, z: t.z ?? null,
      dE: d.dE, dN: d.dN, dH: Math.hypot(d.dE, d.dN), dZ: t.z !== null && t.z !== undefined && z !== null ? z - t.z : null
    };
    CM.save();
    CM.renderPoints();
    toast(`Point implanté ${pt.name} : écart ${dist(pt.stake.dH)}`);
  });

  // =====================================================================
  // Contrôle sur repère
  // =====================================================================
  function renderControls(p) {
    const list = (p && p.controls) || [];
    $('ctlRows').innerHTML = list.slice().reverse().map(c => {
      const okH = c.dH <= 0.03, okV = c.dZ === null || Math.abs(c.dZ) <= 0.05;
      return `<li data-tone="${okH && okV ? 'green' : 'red'}"><b>${esc(c.name)}</b> · ${new Date(c.created).toLocaleString(I18N.locale)}<br>` +
        `Écart plan ${dist(c.dH)} (E ${signed(c.dE)} m, N ${signed(c.dN)} m)` +
        `${c.dZ === null ? '' : ` · écart Z ${signed(c.dZ)} m`}<br><span class="muted">${esc(c.fix)}, ${c.epochs} époques, précision annoncée ${fmt(c.h_acc, 3)} m, canne ${fmt(c.h_antenne, 3)} m</span></li>`;
    }).join('');
  }
  $('btnCtlFromStake').addEventListener('click', () => {
    if (!stake) { toast('Aucun point en cours d’implantation'); return; }
    const sysL93 = Proj.system('l93');
    const q = Proj.project(sysL93, stake.lat, stake.lon);
    $('ctlCrs').value = 'l93';
    $('ctlName').value = stake.name;
    $('ctlX').value = q.x.toFixed(3);
    $('ctlY').value = q.y.toFixed(3);
    $('ctlZ').value = stake.z === null || stake.z === undefined ? '' : stake.z.toFixed(3);
  });
  $('btnCtlMeasure').addEventListener('click', () => {
    if (CM.capture) { CM.cancelCapture('Mesure annulée.'); return; }
    const ll = typedToLatLon($('ctlCrs').value, $('ctlX').value, $('ctlY').value);
    if (!ll) { toast('Saisis les coordonnées connues du repère'); return; }
    const z = num($('ctlZ').value);
    const known = { name: $('ctlName').value.trim() || 'Repère', lat: ll.lat, lon: ll.lon, z: Number.isFinite(z) ? z : null };
    const epochs = Math.max(5, parseInt($('ctlEpochs').value, 10) || 30);
    const ok = CM.startCapture({
      name: known.name, epochs, fixOnly: true, label: `Contrôle sur ${known.name}`,
      onDone: (pt, p) => {
        const d = Proj.enu(known, pt);
        const zg = groundZ(pt);
        const c = {
          id: CM.uid(), name: known.name, known, created: new Date().toISOString(),
          lat: pt.lat, lon: pt.lon, z: zg, dE: d.dE, dN: d.dN, dH: Math.hypot(d.dE, d.dN),
          dZ: known.z !== null && zg !== null ? zg - known.z : null,
          fix: pt.fix, epochs: pt.epochs, h_acc: pt.h_acc, v_acc: pt.v_acc, h_antenne: pt.h_antenne, station: pt.station
        };
        p.controls = p.controls || [];
        p.controls.push(c);
        CM.save();
        renderControls(p);
        const good = c.dH <= 0.03 && (c.dZ === null || Math.abs(c.dZ) <= 0.05);
        alertMsg(good ? 'ok' : 'warn', `Contrôle ${c.name} : écart plan ${dist(c.dH)}${c.dZ === null ? '' : `, Z ${signed(c.dZ)} m`}`);
        CM.setCaptureText(`Contrôle ${c.name} : écart plan ${dist(c.dH)}${c.dZ === null ? '' : `, écart Z ${signed(c.dZ)} m`} (${good ? 'conforme' : 'à vérifier'}).`);
      }
    });
    if (ok) { CM.closeMenu(); toast('Pose la canne sur le repère : mesure en cours'); }
  });

  // =====================================================================
  // Sauvegarde et restauration
  // =====================================================================
  const blobToDataUrl = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  const dataUrlToBlob = url => fetch(url).then(r => r.blob());

  /**
   * Fichier de sauvegarde écrit morceau par morceau : une photo à la fois, jamais tout le fichier en mémoire.
   * Sur le téléphone, chaque morceau part directement dans un fichier (native.fileBegin/fileAppend/fileEnd) :
   * une seule chaîne avec toutes les photos en base64 fermait l'application au-delà de quelques dizaines de photos.
   * filter(clé) : photos et fichiers importés à inclure ; head : champs du début (single…), db : projets.
   */
  async function writeBackup(out, { db, head, filter }) {
    const keep = filter || (() => true);
    await out.add(`${JSON.stringify({ format: 'centipedemap-backup', version: 1, ...(head || {}), created: new Date().toISOString(), db, types: CM.typeStore }).slice(0, -1)},"photos":{`);
    let first = true;
    for (const key of await Store.keys('photos')) {
      if (!keep(key)) continue;
      const b = await Store.get('photos', key);
      if (!b) continue;
      await out.add(`${first ? '' : ','}${JSON.stringify(key)}:${JSON.stringify(await blobToDataUrl(b))}`);
      first = false;
    }
    await out.add('},"layers":{');
    first = true;
    for (const key of await Store.keys('layers')) {
      if (!keep(key)) continue;
      await out.add(`${first ? '' : ','}${JSON.stringify(key)}:${JSON.stringify(await Store.get('layers', key))}`);
      first = false;
    }
    await out.add('}}');
  }
  /** Destination : fichier du téléphone par morceaux si possible, sinon texte gardé en mémoire (ordinateur). */
  function backupSink() {
    if (native && native.fileBegin) {
      const id = native.fileBegin();
      if (id) {
        let size = 0;
        return {
          piecewise: true,
          get size() { return size; },
          add: async t => {
            // Morceaux de 1 Mo au plus vers le natif
            for (let i = 0; i < t.length; i += 1 << 20) {
              if (!native.fileAppend(id, t.slice(i, i + (1 << 20)))) { native.fileAbort(id); throw new Error('écriture du fichier impossible (stockage plein ?)'); }
            }
            size += t.length;
          },
          end: o => native.fileEnd(JSON.stringify({ id, ...o })),
          abort: () => native.fileAbort(id)
        };
      }
    }
    const parts = [];
    return { piecewise: false, get size() { return parts.reduce((s, x) => s + x.length, 0); }, add: async t => { parts.push(t); }, text: () => parts.join(''), abort: () => { parts.length = 0; } };
  }
  /** Sauvegarde complète en une chaîne (bouton « Sauvegarde », ordinateur). */
  async function buildBackup() {
    const out = { parts: [], add: async t => { out.parts.push(t); } };
    await writeBackup(out, { db: CM.db });
    return out.parts.join('');
  }
  /** Écrit une sauvegarde : backup = copie dans Téléchargements/RTK Terrain, share = fenêtre de partage ; renvoie la taille. */
  async function saveBackupFile({ name, db, head, filter, backup, share }) {
    const out = backupSink();
    try {
      await writeBackup(out, { db, head, filter });
    } catch (e) {
      out.abort();
      throw e;
    }
    if (out.piecewise) {
      out.end({ name, mime: 'application/json', backup: !!backup, share: !!share });
      return out.size;
    }
    const json = out.text();
    if (backup && native && native.autoBackup) native.autoBackup(JSON.stringify({ name, content: json }));
    if (share) CM.saveFile(name, 'application/json', json);
    return json.length;
  }
  const stamp = () => new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', 'h');

  $('btnBackup').addEventListener('click', async () => {
    $('backupMsg').textContent = 'Préparation de la sauvegarde…';
    try {
      const size = await saveBackupFile({ name: `${CM.APP_NAME.replace(/ /g, '')}_sauvegarde_${stamp()}.json`, db: CM.db, share: true });
      $('backupMsg').textContent = `Sauvegarde prête (${(size / 1048576).toFixed(1)} Mo) : garde-la sur l’ordinateur ou dans le cloud.`;
    } catch (e) {
      $('backupMsg').textContent = `Sauvegarde impossible : ${e.message}`;
    }
  });

  // Restauration et import d'un relevé du téléphone : ajoute ou complète les projets, n'efface rien
  async function mergeBackupFile(file, msgEl) {
    try {
      const data = JSON.parse(await file.text());
      if (data.format !== 'centipedemap-backup' || !data.db || !Array.isArray(data.db.projects)) throw new Error(`ce fichier n’est pas une sauvegarde ${CM.APP_NAME}`);
      let added = 0, merged = 0, newPoints = 0;
      const db = CM.db;
      data.db.projects.forEach(src => {
        const dst = db.projects.find(p => p.id === src.id);
        if (!dst) { db.projects.push(src); added++; return; }
        merged++;
        ['points', 'shapes', 'controls'].forEach(k => {
          const ids = new Set((dst[k] || []).map(x => x.id));
          const extra = (src[k] || []).filter(x => !ids.has(x.id));
          if (k === 'points') newPoints += extra.length;
          if (extra.length) dst[k] = [...(dst[k] || []), ...extra];
        });
      });
      if (!db.activeId && db.projects.length) db.activeId = db.projects[0].id;
      // Types personnalisés et favoris
      if (data.types) {
        const ts = CM.typeStore;
        const codes = new Set(ts.custom.map(t => t.code));
        (data.types.custom || []).forEach(t => { if (!codes.has(t.code)) ts.custom.push(t); });
        (data.types.favorites || []).forEach(c => { if (!ts.favorites.includes(c)) ts.favorites.push(c); });
        localStorage.setItem('centipedemap.types', JSON.stringify(ts));
      }
      for (const [k, url] of Object.entries(data.photos || {})) if (!(await Store.get('photos', k))) await Store.put('photos', k, await dataUrlToBlob(url));
      for (const [k, l] of Object.entries(data.layers || {})) if (!(await Store.get('layers', k))) await Store.put('layers', k, l);
      CM.save();
      CM.renderAll();
      CM.fitProject();
      await loadLayers(CM.active());
      if (msgEl === 'sendMsg') {
        $(msgEl).textContent = `Relevé importé : ${added} projet(s) ajouté(s), ${merged} complété(s), ${newPoints} nouveau(x) point(s). Rien n’a été effacé.`;
        toast('Relevé importé');
      } else {
        $(msgEl).textContent = `Restauration : ${added} projet(s) ajouté(s), ${merged} complété(s), ${newPoints} point(s) récupéré(s). Rien n’a été effacé.`;
        toast('Sauvegarde restaurée');
      }
      const first = data.db.projects[0];
      if (first && data.single) { CM.db.activeId = first.id; CM.save(); CM.renderAll(); CM.fitProject(); await loadLayers(CM.active()); }
    } catch (err) {
      $(msgEl).textContent = `Restauration impossible : ${err.message}`;
    }
  }
  [['restoreFile', 'backupMsg'], ['importPhone', 'sendMsg']].forEach(([id, msg]) => $(id).addEventListener('change', e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) mergeBackupFile(file, msg);
  }));

  // Téléphone : envoi du projet ouvert à l'ordinateur (même format qu'une sauvegarde, un seul projet)
  $('btnSendProject').addEventListener('click', async () => {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    $('sendMsg').textContent = 'Préparation du fichier…';
    try {
      const slug = p.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '') || 'projet';
      const name = `Releve_${slug}_${stamp()}.json`;
      // Copie gardée dans Téléchargements/RTK Terrain (accessible par câble USB), puis partage
      await saveBackupFile({ name, db: { projects: [p], activeId: p.id }, head: { single: true }, filter: key => key.startsWith(`${p.id}/`), backup: true, share: true });
      $('sendMsg').textContent = `Projet « ${p.name} » prêt (${p.points.length} points) : choisis comment l’envoyer. ` +
        (native && native.platform === 'ios' ? 'Une copie est aussi dans Fichiers, dossier RTK Terrain.' : 'Une copie est aussi dans Téléchargements/RTK Terrain.');
    } catch (e) {
      $('sendMsg').textContent = `Envoi impossible : ${e.message}`;
    }
  });

  // Répartition téléphone / ordinateur
  const onPhone = window.RTK_EDITION === 'terrain';
  ['btnSendProject', 'sendHintPhone'].forEach(id => $(id).classList.toggle('hidden', !onPhone));
  ['importPhoneLbl', 'sendHintDesk'].forEach(id => $(id).classList.toggle('hidden', onPhone));
  if (!onPhone) $('sendTitle').textContent = 'Relevé du téléphone';
  // Gestion du cimetière : dans le logiciel Gestion Cimetière ; RTK Terrain garde le relevé (et le gabarit pour les croix)
  $('cimManage').classList.add('hidden');
  $('cimOnDesktop').classList.remove('hidden');

  // Sauvegarde automatique (application) : 30 s après une modification, au plus toutes les 2 minutes
  let backupTimer = null, lastAutoBackup = 0, backupDirty = false;
  $('autoBackup').checked = opts.autoBackup;
  $('autoBackup').addEventListener('change', e => { opts.autoBackup = e.target.checked; saveOpts(); if (opts.autoBackup) scheduleBackup(); });
  function scheduleBackup() {
    if (!opts.autoBackup || !native || !native.autoBackup) return;
    backupDirty = true;
    if (backupTimer) return;
    const wait = Math.max(30000, 120000 - (Date.now() - lastAutoBackup));
    backupTimer = setTimeout(runAutoBackup, wait);
  }
  async function runAutoBackup() {
    backupTimer = null;
    if (!backupDirty) return;
    backupDirty = false;
    lastAutoBackup = Date.now();
    try {
      await saveBackupFile({ name: `${CM.APP_NAME.replace(/ /g, '')}_sauvegarde_auto.json`, db: CM.db, backup: true });
    } catch (e) {
      $('backupMsg').textContent = `Sauvegarde automatique impossible : ${e.message}`;
    }
  }
  CM.hooks.dataChanged.push(scheduleBackup);
  if (!native || !native.autoBackup) $('autoBackup').closest('label').title = 'Disponible dans l’application Mac et Android';
  window.addEventListener('message', e => {
    const m = e.data;
    if (!m || !m.__native || m.type !== 'backup') return;
    $('backupMsg').textContent = m.payload.ok ? `Sauvegarde automatique : ${m.payload.text} (${new Date().toLocaleTimeString(I18N.locale)})` : `Sauvegarde automatique impossible : ${m.payload.text}`;
  });

  // =====================================================================
  // Carte hors connexion
  // =====================================================================
  const tileXY = (lat, lon, z) => {
    const n = 2 ** z, r = lat * Math.PI / 180;
    return { x: Math.floor((lon + 180) / 360 * n), y: Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n) };
  };
  async function refreshTileInfo() {
    const n = await Store.count('tiles');
    $('offlineMsg').textContent = `${n} tuiles enregistrées sur l’appareil.`;
  }
  let offlineRun = null;
  $('btnOffline').addEventListener('click', async () => {
    if (offlineRun) { offlineRun.stop = true; return; }
    const chosen = [...document.querySelectorAll('.offline-layer:checked')].map(c => {
      if (!c.value.startsWith('custom:')) return CM.layers[c.value];
      const id = c.value.slice(7), def = CM.customLayers.list().find(d => d.id === id);
      return def ? (CM.customLayers.get(id) || CM.customLayers.build(def)) : null;
    }).filter(Boolean);
    if (!chosen.length) { toast('Choisis au moins une carte'); return; }
    const b = map.getBounds(), zMax = Number($('offlineZoom').value);
    const zMin = Math.max(8, Math.min(zMax, Math.floor(map.getZoom()) - 3));
    const jobs = [];
    for (let z = zMin; z <= zMax; z++) {
      const a = tileXY(b.getNorth(), b.getWest(), z), c = tileXY(b.getSouth(), b.getEast(), z);
      for (let x = a.x; x <= c.x; x++) for (let y = a.y; y <= c.y; y++) chosen.forEach(l => jobs.push({ l, x, y, z }));
    }
    const LIMIT = 8000;
    if (jobs.length > LIMIT) { $('offlineMsg').textContent = `Zone trop grande (${jobs.length} tuiles, maximum ${LIMIT}) : zoome davantage ou baisse le détail.`; return; }
    offlineRun = { stop: false };
    $('btnOffline').textContent = 'Arrêter';
    $('offlineProgress').classList.remove('hidden');
    let done = 0, failed = 0, i = 0;
    const worker = async () => {
      while (i < jobs.length && !offlineRun.stop) {
        const j = jobs[i++];
        const url = j.l.tileUrlAt ? j.l.tileUrlAt(j.x, j.y, j.z) : L.Util.template(j.l._url, L.extend({ s: 'a', x: j.x, y: j.y, z: j.z, r: '' }, j.l.options));
        try {
          if (!(await Store.get('tiles', CM.tileKey(url)))) {
            const r = await fetch(url, { mode: 'cors' });
            if (!r.ok) throw new Error(r.status);
            await Store.put('tiles', CM.tileKey(url), await r.blob());
          }
        } catch (e) { failed++; }
        done++;
        if (done % 10 === 0 || done === jobs.length) {
          $('offlineProgress').firstElementChild.style.width = `${Math.round(done / jobs.length * 100)}%`;
          $('offlineMsg').textContent = `Téléchargement : ${done} / ${jobs.length} tuiles${failed ? ` (${failed} échecs)` : ''}…`;
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    const stopped = offlineRun.stop;
    offlineRun = null;
    $('btnOffline').textContent = 'Enregistrer la zone affichée';
    $('offlineProgress').classList.add('hidden');
    $('offlineMsg').textContent = `${stopped ? 'Arrêté' : 'Zone enregistrée'} : ${done - failed} tuiles (zoom ${zMin} à ${zMax})${failed ? `, ${failed} échecs (réseau ?)` : ''}.`;
    if (!stopped) SOUNDS.ok();
  });
  CM.confirmButton($('btnClearTiles'), async () => { await Store.clear('tiles'); refreshTileInfo(); toast('Carte enregistrée vidée'); });
  document.querySelector('.sidetab[data-side="tools"]').addEventListener('click', refreshTileInfo);

  // =====================================================================
  // Export complet et rapport
  // =====================================================================
  $('btnExportFull').addEventListener('click', async () => {
    const p = CM.active();
    if (!p || !p.points.length) { toast('Le projet ne contient aucun point'); return; }
    const photos = await projectPhotos(p);
    const crs = CM.cfg.exportCrs;
    const s = window.Exporters.systemFor(p, crs);
    const suffix = s.epsg === 2154 ? '_L93' : s.geographic ? '_WGS84' : `_CC${s.epsg - 3900}`;
    CM.saveFile(`${CM.slug(p.name)}${suffix}_complet.zip`, 'application/zip', window.Exporters.complete(p, { crs }, photos));
    toast(`Dossier complet : ${p.points.length} points, ${photos.length} photos`);
  });

  /** Plan du levé en SVG, en coordonnées Lambert 93. */
  function planSvg(p, enriched) {
    const pts = enriched.points.filter(q => q.kind !== 'track');
    const trk = enriched.points.filter(q => q.kind === 'track');
    const all = [...pts, ...trk];
    if (!all.length) return '';
    const xs = all.map(q => q.x), ys = all.map(q => q.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const W = 680, H = 420, m = 30;
    const k = Math.min((W - 2 * m) / Math.max(maxX - minX, 1), (H - 2 * m) / Math.max(maxY - minY, 1));
    const X = x => m + (x - minX) * k, Y = y => H - m - (y - minY) * k;
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" style="border:1px solid #cbd5e1;background:#fff">`;
    if (trk.length > 1) svg += `<polyline fill="none" stroke="#e53935" stroke-width="1.5" points="${trk.map(q => `${X(q.x).toFixed(1)},${Y(q.y).toFixed(1)}`).join(' ')}"/>`;
    enriched.shapes.forEach(s => {
      const list = s.pts.map(q => `${X(q.x).toFixed(1)},${Y(q.y).toFixed(1)}`).join(' ');
      svg += s.closed ? `<polygon points="${list}" fill="${s.color || '#334155'}" fill-opacity=".12" stroke="${s.color || '#334155'}" stroke-width="2"/>`
        : `<polyline points="${list}" fill="none" stroke="${s.color || '#334155'}" stroke-width="2"/>`;
    });
    pts.forEach(q => {
      svg += `<circle cx="${X(q.x).toFixed(1)}" cy="${Y(q.y).toFixed(1)}" r="4" fill="${q.color || '#334155'}"/>` +
        `<text x="${(X(q.x) + 6).toFixed(1)}" y="${(Y(q.y) - 5).toFixed(1)}" font-size="10" fill="#0f172a">${esc(q.name)}</text>`;
    });
    // Échelle graphique
    const scaleM = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(v => v * k > 80) || 5000;
    svg += `<line x1="${m}" y1="${H - 10}" x2="${m + scaleM * k}" y2="${H - 10}" stroke="#0f172a" stroke-width="3"/><text x="${m + scaleM * k + 6}" y="${H - 6}" font-size="11">${scaleM} m</text>`;
    svg += `<text x="${W - 20}" y="24" font-size="14" text-anchor="middle" font-weight="700">N</text><path d="M${W - 20} 28 l-6 14 h12 z" fill="#0f172a"/>`;
    return `${svg}</svg>`;
  }

  async function buildReport(p) {
    const enriched = window.Exporters.enrichAll(p, { crs: 'l93' });
    // Coordonnées du tableau : format d'affichage choisi dans Mesurer (le plan reste en mètres).
    const fmt = CM.cfg.coordFmt || 'dd';
    const geo = ['dd', 'dms', 'dm'].includes(fmt);
    const ccSys = fmt === 'cc' ? window.Exporters.systemFor(p, 'cc') : null;
    const ccPts = ccSys ? window.Exporters.enrichAll(p, { crs: 'cc' }).points.filter(q => q.kind !== 'track') : null;
    const sysLabel = geo ? `WGS 84 / RGF93, latitude et longitude (${fmt === 'dd' ? 'degrés décimaux' : fmt === 'dms' ? 'degrés minutes secondes' : 'degrés minutes décimales'})`
      : ccSys ? `RGF93 v1 / CC${ccSys.epsg - 3900} (EPSG:${ccSys.epsg})` : 'RGF93 v1 / Lambert 93 (EPSG:2154)';
    const colA = geo ? 'Latitude' : 'E (m)', colB = geo ? 'Longitude' : 'N (m)';
    const coordCells = (q, i) => {
      if (geo) {
        const [la, lo] = fmt === 'dd' ? [q.lat.toFixed(8), q.lon.toFixed(8)] : window.Coords.format(q.lat, q.lon, fmt).split(/\s{2,}/);
        return `<td class="n">${esc(la)}</td><td class="n">${esc(lo)}</td>`;
      }
      const r = ccPts ? ccPts[i] : q;
      return `<td class="n">${r.x.toFixed(3)}</td><td class="n">${r.y.toFixed(3)}</td>`;
    };
    const pts = enriched.points.filter(q => q.kind !== 'track');
    const trk = enriched.points.filter(q => q.kind === 'track');
    const n = pts.length;
    const fixed = pts.filter(q => q.fix_q === 4).length;
    const precs = pts.map(q => q.h_acc).filter(v => typeof v === 'number');
    const vprecs = pts.map(q => q.v_acc).filter(v => typeof v === 'number');
    const stations = [...new Set(pts.map(q => q.station).filter(Boolean))];
    const dates = pts.map(q => q.created).filter(Boolean).sort();
    const poles = [...new Set(pts.map(q => (typeof q.h_antenne === 'number' ? q.h_antenne.toFixed(3) : 'non renseignée')))];
    const f3 = v => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(3) : '—');
    const attrStr = q => ['etat', 'materiau', 'diametre', 'dimension', 'profondeur', 'proprietaire'].filter(k => q[k] !== null && q[k] !== undefined).map(k => esc(q[k])).join(', ');
    const rows = pts.map((q, i) => `<tr><td>${esc(q.name)}</td><td>${esc(q.type)}</td>${coordCells(q, i)}` +
      `<td class="n">${f3(q.z)}</td><td class="n">${f3(q.h_acc)}</td><td class="n">${f3(q.v_acc)}</td><td>${esc(q.fix)}</td><td class="n">${q.epochs || 1}</td>` +
      `<td class="n">${f3(q.h_antenne)}</td><td>${q.created ? new Date(q.created).toLocaleString(I18N.locale) : ''}</td><td>${attrStr(q)}${q.notes ? `${attrStr(q) ? ' — ' : ''}${esc(q.notes)}` : ''}</td></tr>`).join('');
    const ctl = (p.controls || []).map(c => `<tr><td>${esc(c.name)}</td><td>${new Date(c.created).toLocaleString(I18N.locale)}</td><td class="n">${signed(c.dE)}</td><td class="n">${signed(c.dN)}</td>` +
      `<td class="n">${c.dH.toFixed(3)}</td><td class="n">${c.dZ === null ? '—' : signed(c.dZ)}</td><td>${esc(c.fix)}</td><td class="n">${c.epochs}</td><td>${c.dH <= 0.03 && (c.dZ === null || Math.abs(c.dZ) <= 0.05) ? 'conforme' : 'à vérifier'}</td></tr>`).join('');
    const shapes = enriched.shapes.map(s => `<tr><td>${esc(s.name)}</td><td>${s.closed ? 'Surface' : 'Ligne'}</td><td>${esc(s.type)}</td><td>${esc(s.sommets)}</td>` +
      `<td class="n">${s.closed ? '—' : s.longueur_m.toFixed(2)}</td><td class="n">${s.surface_m2 === null ? '—' : s.surface_m2.toFixed(2)}</td><td class="n">${s.perimetre_m === null ? '—' : s.perimetre_m.toFixed(2)}</td></tr>`).join('');
    const staked = pts.filter(q => q.implante).map(q => `<tr><td>${esc(q.name)}</td><td>${esc(q.implante)}</td><td class="n">${signed(q.ecart_e)}</td><td class="n">${signed(q.ecart_n)}</td><td class="n">${q.ecart_h.toFixed(3)}</td><td class="n">${q.ecart_v === null ? '—' : signed(q.ecart_v)}</td></tr>`).join('');
    let photosHtml = '';
    for (const q of p.points) {
      for (const ph of q.photos || []) {
        const blob = await Store.get('photos', photoKey(p.id, q.id, ph.id));
        if (blob) photosHtml += `<figure><img src="${await blobToDataUrl(blob)}" alt=""><figcaption>${esc(q.name)} · ${esc(q.type || '')}</figcaption></figure>`;
      }
    }
    const pct = n ? Math.round(fixed / n * 100) : 0;
    const max = a => (a.length ? Math.max(...a).toFixed(3) : '—');
    const mean = a => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) : '—');
    return `<!doctype html><html lang="${I18N.lang}"><head><meta charset="utf-8"><title>Rapport de levé ${esc(p.name)}</title><style>
      @page { size: A4; margin: 14mm; }
      body { font: 11px/1.4 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; margin: 0; }
      h1 { font-size: 20px; margin: 0 0 2px; } h2 { font-size: 14px; margin: 18px 0 6px; border-bottom: 2px solid #0284c7; padding-bottom: 2px; }
      .sub { color: #475569; margin-bottom: 10px; }
      table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #cbd5e1; padding: 3px 5px; text-align: left; vertical-align: top; }
      th { background: #f1f5f9; } td.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .kv td:first-child { width: 38%; background: #f8fafc; font-weight: 600; }
      .photos { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; } figure { margin: 0; break-inside: avoid; }
      figure img { width: 100%; height: 150px; object-fit: cover; border: 1px solid #cbd5e1; } figcaption { font-size: 10px; color: #475569; }
      tr { break-inside: avoid; } thead { display: table-header-group; } .pts { break-before: page; } .pts h2 { margin-top: 0; break-after: avoid; } .note { color: #475569; font-size: 10px; }
    </style></head><body>
      <h1>Rapport de levé GNSS RTK</h1>
      <div class="sub">Projet « ${esc(p.name)} » · édité le ${new Date().toLocaleString(I18N.locale)} avec ${esc(CM.APP_NAME)}</div>
      <h2>Synthèse</h2>
      <table class="kv">
        <tr><td>Période de mesure</td><td>${dates.length ? `${new Date(dates[0]).toLocaleString(I18N.locale)} → ${new Date(dates[dates.length - 1]).toLocaleString(I18N.locale)}` : '—'}</td></tr>
        <tr><td>Points mesurés</td><td>${n} (dont ${fixed} en RTK fixe, ${pct} %)${trk.length ? ` · ${trk.length} positions de suivi` : ''}</td></tr>
        <tr><td>Précision horizontale annoncée (1σ)</td><td>moyenne ${mean(precs)} m · maximum ${max(precs)} m</td></tr>
        <tr><td>Précision verticale annoncée (1σ)</td><td>moyenne ${mean(vprecs)} m · maximum ${max(vprecs)} m</td></tr>
        <tr><td>Récepteur</td><td>${CM.cfg.receiver === 'unicore' ? 'Unicore UM980 / UM98x' : CM.cfg.receiver === 'zenith60' ? 'GeoMax Zenith60' : 'Récepteur GNSS RTK (NMEA)'}</td></tr>
        <tr><td>Correction RTK</td><td>${CM.cfg.ntripOn ? `NTRIP ${esc(CM.cfg.ntripHost)}, point de montage ${esc(CM.cfg.ntripMount)}${/crtk\.net/i.test(CM.cfg.ntripHost) ? ' (réseau Centipède)' : ''}` : 'aucune'}</td></tr>
        <tr><td>Stations de référence</td><td>${stations.length ? stations.map(esc).join(', ') : '—'}</td></tr>
        <tr><td>Système de coordonnées</td><td>${esc(sysLabel)}</td></tr>
        <tr><td>Altitudes</td><td>NGF-IGN69, grille RAF20 de l’IGN, au sol (hauteur de canne déduite)</td></tr>
        <tr><td>Hauteur(s) de canne</td><td>${poles.map(esc).join(' ; ')} m</td></tr>
        <tr><td>Contrôles sur repère</td><td>${(p.controls || []).length || 'aucun'}</td></tr>
      </table>
      <h2>Plan</h2>${planSvg(p, enriched)}
      ${ctl ? `<h2>Contrôles sur repères connus</h2><table><tr><th>Repère</th><th>Date</th><th>ΔE (m)</th><th>ΔN (m)</th><th>Écart plan (m)</th><th>ΔZ (m)</th><th>Fix</th><th>Époques</th><th>Résultat</th></tr>${ctl}</table>
        <p class="note">Écart = mesuré − connu. Conforme : écart plan ≤ 3 cm et écart Z ≤ 5 cm.</p>` : ''}
      <section class="pts"><h2>Points</h2>
      <table><thead><tr><th>Nom</th><th>Type</th><th>${colA}</th><th>${colB}</th><th>Z IGN69 (m)</th><th>Préc. H</th><th>Préc. V</th><th>Fix</th><th>Ép.</th><th>Canne</th><th>Date</th><th>Attributs / remarque</th></tr></thead><tbody>${rows}</tbody></table></section>
      ${shapes ? `<h2>Lignes et surfaces</h2><table><tr><th>Nom</th><th>Nature</th><th>Type</th><th>Sommets</th><th>Longueur (m)</th><th>Surface (m²)</th><th>Périmètre (m)</th></tr>${shapes}</table>` : ''}
      ${staked ? `<h2>Implantations</h2><table><tr><th>Point mesuré</th><th>Point théorique</th><th>ΔE (m)</th><th>ΔN (m)</th><th>Écart plan (m)</th><th>ΔZ (m)</th></tr>${staked}</table>` : ''}
      ${photosHtml ? `<h2>Photos</h2><div class="photos">${photosHtml}</div>` : ''}
      <p class="note">Précisions : écarts-types annoncés par le récepteur (phrase GST), à confirmer par des contrôles sur repères. Les classes de précision PCRS figurent dans les exports.</p>
    </body></html>`;
  }

  $('btnReport').addEventListener('click', async () => {
    const p = CM.active();
    if (!p || !p.points.length) { toast('Le projet ne contient aucun point'); return; }
    toast('Préparation du rapport…');
    const html = I18N.html(await buildReport(p));
    const name = `${I18N.t('Rapport')}_${CM.slug(p.name)}.pdf`;
    if (native && native.printPdf) { native.printPdf(JSON.stringify({ name, html })); return; }
    const w = window.open('', '_blank');
    if (!w) { CM.saveFile(name.replace(/\.pdf$/, '.html'), 'text/html', html); return; }
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 500);
  });

  // =====================================================================
  // Changement de projet et démarrage
  // =====================================================================
  CM.hooks.pointsRendered.push(p => {
    renderShapes(p);
    renderControls(p);
    fillStakeSelect();
    if (draw && !p) endDraw(false);
  });
  CM.hooks.projectChanged.push(p => {
    if (draw) endDraw(false);
    loadLayers(p);
  });

  /** Touche Retour : ferme d'abord les modes de carte. */
  const back = window.CentipedeMap.back;
  window.CentipedeMap.back = () => {
    if (back()) return true;
    if (pick) { stopPick(); return true; }
    if (draw) { endDraw(false); return true; }
    if (stake) { stopStake(); return true; }
    return false;
  };

  // Sans stockage IndexedDB, photos, fichiers importés et carte hors connexion ne survivent pas à la fermeture
  Store.available().then(ok => {
    if (ok) return;
    const warn = 'Stockage local indisponible : photos, fichiers importés et carte hors connexion ne seront pas conservés après fermeture.';
    $('backupMsg').textContent = warn;
    $('offlineMsg').textContent = warn;
    toast(warn);
  });

  // =====================================================================
  // Réglages Centipède et assistant de démarrage
  // =====================================================================
  const CENTIPEDE = { ntripHost: 'crtk.net', ntripPort: '2101', ntripMount: 'NEAR', ntripUser: 'centipede', ntripPass: 'centipede' };
  function applyCfg(values) {
    Object.assign(CM.cfg, values);
    CM.saveCfg();
    CM.applyCfgToForm();
  }
  $('btnCentipede').addEventListener('click', () => {
    applyCfg({ ...CENTIPEDE, ntripOn: true });
    toast('Réglages Centipède remis : reconnecte-toi pour les utiliser');
    syncCasterFav();
  });

  // ---------- Casters favoris : saisis une fois, choisis ensuite dans la liste ----------
  const FAV_KEY = 'rtkterrain.casters';
  const FAV_FIELDS = ['ntripHost', 'ntripPort', 'ntripMount', 'ntripUser', 'ntripPass'];
  const loadFavs = () => { try { return JSON.parse(localStorage.getItem(FAV_KEY) || '[]').filter(f => f && f.name); } catch (e) { return []; } };
  const saveFavs = list => localStorage.setItem(FAV_KEY, JSON.stringify(list));
  const sameCaster = (f, c) => ['ntripHost', 'ntripPort', 'ntripMount', 'ntripUser'].every(k => String(f[k] || '').trim() === String(c[k] || '').trim());

  /** Liste des favoris : « Utiliser » remplit le caster, « Supprimer » l'enlève (après confirmation). */
  function syncCasterFav() {
    const favs = loadFavs().sort((a, b) => a.name.localeCompare(b.name));
    const current = favs.find(f => sameCaster(f, CM.cfg));
    const ul = $('casterList');
    ul.innerHTML = favs.length
      ? favs.map((f, i) => `<li class="${f === current ? 'current' : ''}">
          <div class="fav-text"><b>${esc(f.name)}</b><span>${esc(f.ntripMount)} · ${esc(f.ntripHost)}:${esc(f.ntripPort)}</span></div>
          ${f === current ? '<span class="fav-on">✓ En cours</span>' : `<button class="small" data-use="${i}">Utiliser</button>`}
          <button class="small" data-del="${i}">Supprimer</button></li>`).join('')
      : '<li class="empty">Aucun favori enregistré. Remplis le caster ci-dessous puis « Enregistrer en favori ».</li>';
    ul.querySelectorAll('[data-use]').forEach(btn => btn.addEventListener('click', () => useFav(favs[btn.dataset.use])));
    ul.querySelectorAll('[data-del]').forEach(btn => CM.confirmButton(btn, () => deleteFav(favs[btn.dataset.del].name)));
    // Le nom d'un autre favori resté dans la case ne doit pas l'écraser au prochain enregistrement
    if (current) $('casterName').value = current.name;
    else if (favs.some(f => f.name === $('casterName').value.trim())) $('casterName').value = '';
  }

  function useFav(f) {
    const values = { ntripOn: true };
    FAV_FIELDS.forEach(k => { values[k] = f[k] || ''; });
    applyCfg(values);
    syncCasterFav();
    toast(`Caster « ${f.name} » choisi : reconnecte-toi pour l’utiliser`);
  }

  function deleteFav(name) {
    saveFavs(loadFavs().filter(x => x.name !== name));
    if ($('casterName').value.trim() === name) $('casterName').value = '';
    syncCasterFav();
    toast(`Favori « ${name} » supprimé`);
  }

  $('btnCasterSave').addEventListener('click', () => {
    CM.readFormToCfg();
    const c = CM.cfg;
    if (!c.ntripHost.trim() || !c.ntripMount.trim()) { toast('Remplis au moins le serveur et le point de montage'); return; }
    const name = $('casterName').value.trim() || `${c.ntripMount.trim()} (${c.ntripHost.trim()})`;
    const fav = { name };
    FAV_FIELDS.forEach(k => { fav[k] = k === 'ntripPass' ? c[k] : String(c[k] || '').trim(); });
    const list = loadFavs();
    const i = list.findIndex(x => x.name.toLowerCase() === name.toLowerCase());
    if (i >= 0) list[i] = fav; else list.push(fav);
    saveFavs(list);
    $('casterName').value = name;
    syncCasterFav();
    toast(i >= 0 ? `Favori « ${name} » mis à jour` : `Favori « ${name} » enregistré`);
  });

  // Une saisie à la main ou une station choisie dans la liste met la sélection à jour
  FAV_FIELDS.forEach(k => $(k).addEventListener('change', () => setTimeout(syncCasterFav)));
  $('stationList').addEventListener('click', () => setTimeout(syncCasterFav));
  $('btnSettings').addEventListener('click', syncCasterFav);
  syncCasterFav();

  function openWizard() {
    const c = CM.cfg;
    $('wzReceiver').value = c.receiver || 'unicore';
    $('wzSource').value = native ? (c.source === 'demo' ? (native.platform === 'ios' ? 'bt' : 'usb') : c.source) : 'demo';
    const isCentipede = /crtk\.net/i.test(c.ntripHost);
    $('wzNtrip').value = !c.ntripOn ? 'none' : isCentipede ? 'centipede' : 'other';
    $('wzHost').value = isCentipede ? '' : c.ntripHost;
    $('wzPort').value = c.ntripPort || '2101';
    $('wzMount').value = isCentipede ? '' : c.ntripMount;
    $('wzUser').value = isCentipede ? '' : c.ntripUser;
    $('wzPass').value = isCentipede ? '' : c.ntripPass;
    $('wzHeight').value = CM.parseHeight(c.antHeight) ? c.antHeight : '';
    $('wzProject').value = '';
    $('wzOther').classList.toggle('hidden', $('wzNtrip').value !== 'other');
    $('dlgWizard').returnValue = '';
    $('dlgWizard').showModal();
    $('wzReceiver').focus();
  }
  $('wzNtrip').addEventListener('change', () => $('wzOther').classList.toggle('hidden', $('wzNtrip').value !== 'other'));
  $('btnWizard').addEventListener('click', () => { $('dlgSettings').close(); openWizard(); });
  $('dlgWizard').addEventListener('close', () => {
    CM.cfg.onboarded = true;
    if ($('dlgWizard').returnValue !== 'ok') { CM.saveCfg(); return; }
    const ntrip = $('wzNtrip').value;
    const values = { receiver: $('wzReceiver').value, source: $('wzSource').value, ntripOn: ntrip !== 'none', autoConnect: true };
    if (ntrip === 'centipede') Object.assign(values, CENTIPEDE);
    if (ntrip === 'other') {
      Object.assign(values, {
        ntripHost: $('wzHost').value.trim(), ntripPort: $('wzPort').value.trim() || '2101', ntripMount: $('wzMount').value.trim(),
        ntripUser: $('wzUser').value.trim(), ntripPass: $('wzPass').value
      });
      if (!values.ntripHost || !values.ntripMount) { values.ntripOn = false; toast('Caster incomplet : correction désactivée, à compléter dans ⚙'); }
    }
    applyCfg(values);
    const h = CM.parseHeight($('wzHeight').value);
    if (h !== null && $('wzHeight').value.trim() !== '') CM.setHeight(h);
    const name = $('wzProject').value.trim();
    if (name) {
      const p = { id: CM.uid(), name, created: new Date().toISOString(), points: [] };
      CM.db.projects.push(p);
      CM.db.activeId = p.id;
      CM.save();
      CM.renderAll();
      CM.hooks.projectChanged.forEach(fn => fn(p));
    }
    if (values.source === 'demo') CM.connect();
    if (values.source === 'bt' && CM.native && CM.native.listBluetooth) {
      CM.native.listBluetooth(false);
      $('dlgSettings').showModal();
    }
    toast(values.source === 'usb' ? 'Branche le récepteur : la connexion est automatique'
      : values.source === 'bt' ? 'Choisis ton module Bluetooth puis appuie sur « Connecter »' : 'Réglages enregistrés');
  });
  if (!CM.cfg.onboarded && !CM.db.projects.length) setTimeout(openWizard, 400);
  else if (!CM.cfg.onboarded) { CM.cfg.onboarded = true; CM.saveCfg(); }

  renderAttrFields();
  CM.renderPoints();
  loadLayers(CM.active());
  window.CMTools = { startStake, stopStake, buildReport, buildBackup, startDraw, addVertex, endDraw, here, SOUNDS };
})();
