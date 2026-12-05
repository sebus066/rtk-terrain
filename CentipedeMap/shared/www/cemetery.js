/* Cimetière : numérotation carré / rang / numéro, contours des tombes sur la carte, gabarit de tombe calculé
 * d'après les relevés, recherche des emplacements disponibles et tableau des concessions.
 * Aussi : point déporté (mesure au ruban depuis deux points levés, sous les arbres ou contre un mur).
 * S'appuie sur window.CM (app.js) et CM.attrForm (tools.js). Aucune donnée ne quitte l'appareil. */
(function () {
  'use strict';
  const CM = window.CM;
  if (!CM || !CM.attrForm) return;
  const $ = id => document.getElementById(id);
  const { map, esc, toast } = CM;

  // Objets numérotés (carré-rang-numéro) ; les autres objets du cimetière gardent la numérotation par type
  const NUMBERED = ['CIM_TOMBE', 'CIM_CROIX', 'CIM_CAVEAU', 'CIM_LIBRE', 'CIM_CAVURNE', 'CIM_COLUMBARIUM', 'CIM_OSSUAIRE'];
  const SEPULTURE = { CIM_TOMBE: 'Pleine terre', CIM_CROIX: 'Pleine terre', CIM_CAVEAU: 'Caveau', CIM_CAVURNE: 'Cavurne', CIM_COLUMBARIUM: 'Case de columbarium', CIM_OSSUAIRE: 'Ossuaire' };
  // Obstacles ponctuels pour la recherche de places (rayon en mètres)
  const OBSTACLES = { CIM_COLUMBARIUM: 1.0, CIM_OSSUAIRE: 1.0, CIM_JARDIN: 2.0, CIM_POINT_EAU: 0.6, CIM_MONUMENT: 1.0, CIM_PORTAIL: 1.0, VEG_ARBRE: 0.6, VEG_SOUCHE: 0.4, MOB_BANC: 1.0, MOB_CORBEILLE: 0.4 };
  const STATUS_COLORS = { 'Occupée': '#475569', 'Libre': '#16a34a', 'Réservée': '#ea580c', 'À reprendre': '#dc2626' };
  const DEFAULT_GAB = { w: 1.0, l: 2.0, gap: 0.3, pass: 0.5, allee: 1.0 };
  const isCimType = t => t && t.group === 'CIM';
  const isNumbered = code => NUMBERED.includes(code);
  const num = v => { const s = String(v ?? '').trim().replace(',', '.'); return s === '' ? NaN : Number(s); };
  const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const f2 = v => (v === null || v === undefined || Number.isNaN(v) ? '—' : v.toFixed(2));

  // ---------------------------------------------------------------------
  // Repère local en mètres (est, nord) autour d'un point d'origine
  // ---------------------------------------------------------------------
  function frame(o) {
    const a = 6378137, e2 = 0.00669438002290;
    const lat0 = o.lat * Math.PI / 180;
    const w = 1 - e2 * Math.sin(lat0) ** 2;
    const M = a * (1 - e2) / w ** 1.5, N = a / Math.sqrt(w);
    return {
      xy: (lat, lon) => [(lon - o.lon) * Math.PI / 180 * N * Math.cos(lat0), (lat - o.lat) * Math.PI / 180 * M],
      ll: ([x, y]) => [o.lat + y / M * 180 / Math.PI, o.lon + x / (N * Math.cos(lat0)) * 180 / Math.PI]
    };
  }

  // ---------------------------------------------------------------------
  // Saisie : numéro, rang suivant, profondeur au ruban
  // ---------------------------------------------------------------------
  const cimOpts = Object.assign({ keep: true }, JSON.parse(localStorage.getItem('centipedemap.cim') || '{}'));
  const saveOpts = () => localStorage.setItem('centipedemap.cim', JSON.stringify(cimOpts));
  $('cimKeep').checked = cimOpts.keep;
  $('cimKeep').addEventListener('change', () => { cimOpts.keep = $('cimKeep').checked; saveOpts(); });

  const ref = a => [a.cim_carre, a.cim_rang, a.cim_num].map(x => String(x ?? '').trim()).filter(Boolean).join('-');

  CM.hooks.nextName.push(() => {
    const t = CM.currentType();
    if (!isNumbered(t.code)) return null;
    return ref(CM.attrForm.get()) || null;
  });

  function renderCimUi() {
    const t = CM.currentType();
    const on = isCimType(t);
    // Numérotation gardée d'un lancement à l'autre de l'application
    const cur = CM.attrForm.get();
    const keepRef = { cim_carre: cur.cim_carre || '', cim_rang: cur.cim_rang || '', cim_num: cur.cim_num || '' };
    if (JSON.stringify(keepRef) !== JSON.stringify(cimOpts.ref || {})) { cimOpts.ref = keepRef; saveOpts(); }
    $('cimBox').classList.toggle('hidden', !on);
    $('dockCim').classList.toggle('hidden', !on || !isNumbered(t.code));
    const a = CM.attrForm.get();
    $('dockCimRef').textContent = isNumbered(t.code)
      ? `Carré ${a.cim_carre || '?'} · rang ${a.cim_rang || '?'} · n° ${a.cim_num || '?'}${num($('cimRuban').value) > 0 ? ` · ruban ${num($('cimRuban').value).toFixed(2)} m` : ''}`
      : '';
    $('cimRubanWrap').classList.toggle('hidden', !(t.method === 'tomb'));
    const croix = t.code === 'CIM_CROIX';
    $('cimCroixHint').classList.toggle('hidden', !croix);
    $('cimTombHint').classList.toggle('hidden', croix);
    renderCroixBar();
  }
  let lastType = null;
  CM.hooks.tick.push(() => { if (CM.typeStore.current !== lastType) { lastType = CM.typeStore.current; renderCimUi(); CM.refreshName(); } });
  $('attrFields').addEventListener('input', () => { if (isCimType(CM.currentType())) { CM.refreshName(); renderCimUi(); } });
  $('cimRuban').addEventListener('input', renderCimUi);

  function nextRow() {
    const a = CM.attrForm.get();
    const r = num(a.cim_rang);
    CM.attrForm.set({ cim_rang: Number.isFinite(r) ? String(r + 1) : a.cim_rang, cim_num: '1' });
    CM.refreshName();
    renderCimUi();
    toast(`Rang ${CM.attrForm.get().cim_rang || '?'}, numéro 1`);
  }
  $('btnCimRow').addEventListener('click', nextRow);
  $('dockCimRow').addEventListener('click', nextRow);

  // Dialogue du téléphone : carré, rang, numéro, ruban
  $('dockCimRef').addEventListener('click', () => {
    const a = CM.attrForm.get();
    $('dcCarre').value = a.cim_carre || '';
    $('dcRang').value = a.cim_rang || '';
    $('dcNum').value = a.cim_num || '';
    $('dcRuban').value = $('cimRuban').value;
    $('dcKeep').checked = cimOpts.keep;
    $('dlgCim').returnValue = '';
    $('dlgCim').showModal();
  });
  $('dlgCim').addEventListener('close', () => {
    if ($('dlgCim').returnValue !== 'ok') return;
    CM.attrForm.set({ cim_carre: $('dcCarre').value.trim(), cim_rang: $('dcRang').value.trim(), cim_num: $('dcNum').value.trim() });
    $('cimRuban').value = $('dcRuban').value.trim();
    cimOpts.keep = $('dcKeep').checked;
    $('cimKeep').checked = cimOpts.keep;
    saveOpts();
    CM.refreshName();
    renderCimUi();
  });

  // Profondeur au ruban et gabarit transmis à la mesure « tombe » (2 angles avant seulement)
  CM.hooks.captureMeta.push(() => {
    if (CM.currentType().method !== 'tomb') return {};
    const p = CM.active();
    const out = { _cim_gab_l: gabOf(p).l };
    const r = num($('cimRuban').value);
    if (r > 0) out._cim_ruban = r;
    return out;
  });

  // Après chaque objet du cimetière : valeurs par défaut, numéro suivant, attributs gardés ou effacés
  CM.hooks.pointSaved.push((pt, p) => {
    if (!String(pt.type_code || '').startsWith('CIM_')) return;
    pt.attrs = pt.attrs || {};
    if (isNumbered(pt.type_code)) {
      if (!pt.attrs.cim_statut) pt.attrs.cim_statut = pt.type_code === 'CIM_LIBRE' ? 'Libre' : 'Occupée';
      if (!pt.attrs.cim_type && SEPULTURE[pt.type_code]) pt.attrs.cim_type = SEPULTURE[pt.type_code];
      const a = CM.attrForm.get();
      const n = num(a.cim_num);
      const reset = { cim_statut: '', cim_concession: '', cim_echeance: '' };
      if (Number.isFinite(n) && String(n) === String(a.cim_num).trim()) reset.cim_num = String(n + 1);
      if (cimOpts.keep) CM.attrForm.set(reset);
      else { CM.attrForm.clear(['cim_carre', 'cim_rang', 'cim_num']); if (reset.cim_num) CM.attrForm.set({ cim_num: reset.cim_num }); }
      $('cimRuban').value = '';
      if (pt.type_code === 'CIM_CROIX' && !Array.isArray(pt.cim_poly)) placeCross(p, pt);
    } else {
      // Allées, limites, murs… : pas de rang ni d'occupation
      ['cim_rang', 'cim_num', 'cim_statut', 'cim_type', 'cim_duree', 'cim_echeance', 'cim_places', 'cim_concession'].forEach(k => delete pt.attrs[k]);
    }
    if (!Object.keys(pt.attrs).length) delete pt.attrs;
    CM.save();
    CM.refreshName();
    renderCimUi();
    CM.renderPoints();
  });

  // ---------------------------------------------------------------------
  // Carte : contours des tombes (couleur selon l'occupation) et places calculées
  // ---------------------------------------------------------------------
  const tombLayer = L.layerGroup().addTo(map);
  const freeLayer = L.layerGroup().addTo(map);
  function drawTombs(p) {
    tombLayer.clearLayers();
    if (!p) return;
    p.points.forEach(q => {
      if (!Array.isArray(q.cim_poly)) return;
      const st = (q.attrs && q.attrs.cim_statut) || '';
      const c = STATUS_COLORS[st] || '#6d28d9';
      const poly = L.polygon(q.cim_poly, { color: c, weight: 2, fillColor: c, fillOpacity: st === 'Libre' ? 0.35 : 0.18, dashArray: q.calcule ? '5 4' : (q.cim_croix ? '2 4' : null) })
        .bindTooltip(`${esc(q.name)} · ${esc(q.type)}${st ? ` · ${esc(st)}` : ''}${q.largeur_m ? ` · ${f2(q.largeur_m)} × ${f2(q.longueur_m)} m` : ''}${q.calcule ? ' · calculé, à vérifier' : ''}${q.cim_croix ? ' · toucher pour orienter' : ''}`)
        .addTo(tombLayer);
      // Toucher une tombe ouvre sa fiche : photos, et le sens pour une croix seule (sauf pendant un tracé ou une visée)
      poly.on('click', e => {
        if (!tombFree()) return;
        L.DomEvent.stopPropagation(e);
        openTomb(p, q);
      });
    });
  }
  CM.hooks.pointsRendered.push(p => { drawTombs(p); renderGabFields(p); });

  // ---------------------------------------------------------------------
  // Fiche d'une tombe : photos à envoyer au logiciel Gestion Cimetière
  // ---------------------------------------------------------------------
  let tombShown = null;   // {projectId, id}
  const tombFree = () => !aiming && $('drawBar').classList.contains('hidden') && !$('map').classList.contains('picking');
  const isTomb = q => Array.isArray(q.cim_poly) || isNumbered(q.type_code);
  function openTomb(p, q) {
    tombShown = { projectId: p.id, id: q.id };
    renderTomb();
    if (!$('dlgTombe').open) $('dlgTombe').showModal();
  }
  function shownTomb() {
    const p = tombShown && CM.db.projects.find(x => x.id === tombShown.projectId);
    const q = p && p.points.find(x => x.id === tombShown.id);
    return q ? { p, q } : null;
  }
  function renderTomb() {
    const t = shownTomb();
    if (!t) { if ($('dlgTombe').open) $('dlgTombe').close(); return; }
    const { p, q } = t;
    const a = q.attrs || {};
    $('dtTitle').textContent = `${q.name} · ${I18N.tr(CM.typeOfPoint(q).label)}`;
    $('dtInfo').textContent = [a.cim_carre && I18N.t('Carré {0}', a.cim_carre), a.cim_rang && I18N.t('rang {0}', a.cim_rang), a.cim_statut && I18N.tr(a.cim_statut),
      q.largeur_m ? `${f2(q.largeur_m)} × ${f2(q.longueur_m)} m` : ''].filter(Boolean).join(' · ');
    const box = $('dtThumbs');
    box.innerHTML = '';
    (q.photos || []).forEach(ph => {
      const img = document.createElement('img');
      img.alt = ph.file;
      CM.photos.url(p.id, q.id, ph).then(u => { if (u) img.src = u; });
      img.addEventListener('click', () => CM.photos.show(p, q, ph));
      box.appendChild(img);
    });
    $('dtNone').classList.toggle('hidden', !!(q.photos && q.photos.length));
    $('btnDtOrient').classList.toggle('hidden', !q.cim_croix);
  }
  $('btnDtClose').addEventListener('click', () => { tombShown = null; $('dlgTombe').close(); });
  $('btnDtPhoto').addEventListener('click', () => { const t = shownTomb(); if (t) CM.photos.ask(t.p.id, t.q.id); });
  $('btnDtOrient').addEventListener('click', () => { const t = shownTomb(); if (!t) return; tombShown = null; $('dlgTombe').close(); openCroix(t.p, t.q); });
  // Photo ajoutée ou supprimée : la fiche ouverte se met à jour
  CM.hooks.pointsRendered.push(() => { if (tombShown && $('dlgTombe').open) renderTomb(); });
  // Symbole d'une tombe touché sur la carte : même fiche (avant les outils, pour voir s'il y a un tracé en cours)
  CM.hooks.pointClicked.unshift(q => {
    const p = CM.active();
    if (p && isTomb(q) && tombFree()) setTimeout(() => openTomb(p, q), 0);
  });
  CM.hooks.projectChanged.push(() => { proposal = null; freeLayer.clearLayers(); $('cimFreeMsg').textContent = ''; $('cimFreeList').innerHTML = ''; $('cimFreeActions').classList.add('hidden'); });

  // ---------------------------------------------------------------------
  // Croix seule : un point au pied de la croix, la tombe est dessinée à la taille du gabarit,
  // dans le sens des tombes voisines déjà levées (la croix se trouve sur le même bord qu'elles)
  // ---------------------------------------------------------------------
  let lastCross = null;   // {projectId, id}
  const deg = th => ((th * 180 / Math.PI) % 360 + 360) % 360;

  function orientCross(p, pt) {
    const F = frame(pt);
    const a = pt.attrs || {};
    const near = measuredTombs(p, F).filter(t => t.q !== pt && !t.q.calcule)
      .map(t => {
        const sameRow = t.q.attrs && a.cim_rang && String(t.q.attrs.cim_rang) === String(a.cim_rang) && String(t.q.attrs.cim_carre || '') === String(a.cim_carre || '');
        const d = Math.hypot(t.center[0], t.center[1]);
        return { t, d, score: d + (sameRow ? 0 : 3) + (t.q.cim_croix ? 2 : 0) };   // une tombe levée aux angles passe avant une autre croix
      })
      .filter(x => x.d < 12).sort((x, y) => x.score - y.score);
    if (near.length) {
      const n = near[0].t;
      // Position de la croix dans le repère de la voisine : plus près de son bord avant ou de son bord arrière ?
      const [, v] = toUV([-n.center[0], -n.center[1]], n.theta);
      const half = (n.l || gabOf(p).l) / 2;
      const out = { theta: n.theta, side: Math.abs(v + half) <= Math.abs(v - half) ? 1 : -1, src: `alignée sur ${n.q.name}` };
      // Même alignement que la voisine : la tombe occupe la même bande en profondeur (avant et arrière
      // dans le prolongement de la voisine), la croix est dedans ; sinon la tombe glisse d'un rang à l'autre.
      const vs = n.c.map(c => toUV(c, n.theta)[1]);
      const v0 = Math.min(...vs), v1 = Math.max(...vs);
      if (v1 - v0 > 0.5 && v0 - 0.6 <= 0 && 0 <= v1 + 0.6) {
        out.v = [Math.min(v0, -0.05), Math.max(v1, 0.05)];
        if (n.w > 0.3) out.w = n.w;
      }
      return out;
    }
    // Aucune voisine : rangs parallèles au plus long côté du carré, sinon le sens de la dernière croix
    const byId = new Map(p.points.map(q => [q.id, q]));
    const reg = (p.shapes || []).filter(s => s.kind === 'polygon' && s.type_code === 'CIM_CARRE')
      .map(s => s.vertices.map(id => byId.get(id)).filter(Boolean).map(q => F.xy(q.lat, q.lon)))
      .find(poly => poly.length >= 3 && insidePoly([0, 0], poly));
    const prev = cimOpts.lastCross || null;
    if (reg) {
      let best = 0, bl = 0;
      reg.forEach((q1, i) => { const q2 = reg[(i + 1) % reg.length]; const L = Math.hypot(q2[0] - q1[0], q2[1] - q1[1]); if (L > bl) { bl = L; best = Math.atan2(q2[0] - q1[0], q2[1] - q1[1]) + Math.PI / 2; } });
      return { theta: best, side: prev ? prev.side : 1, src: 'sens du carré, à vérifier', guess: true };
    }
    if (prev) return { theta: prev.theta, side: prev.side, src: 'sens de la croix précédente, à vérifier', guess: true };
    return { theta: 0, side: 1, src: 'sens par défaut (nord), à vérifier', guess: true };
  }

  function drawCross(p, pt) {
    const g = gabOf(p);
    const { theta, side } = pt.cim_croix;
    const F = frame(pt);
    const k = pt.cim_croix;
    // Alignée sur la voisine (bande en profondeur reprise), sinon la croix au bord de la tombe
    const [v0, v1] = Array.isArray(k.v) ? k.v : (side > 0 ? [0, g.l] : [-g.l, 0]);
    const w = k.w || g.w;
    // Avant gauche, avant droit, arrière droit, arrière gauche (axe de profondeur = theta)
    pt.cim_poly = [[-w / 2, v0], [w / 2, v0], [w / 2, v1], [-w / 2, v1]].map(c => F.ll(fromUV(c, theta)));
    pt.largeur_m = w;
    pt.longueur_m = v1 - v0;
    pt.orientation_deg = deg(theta);
    pt.methode = `croix seule : contour estimé (gabarit ${f2(g.w)} × ${f2(g.l)} m, ${pt.cim_croix.src})`;
  }

  function placeCross(p, pt) {
    pt.cim_croix = orientCross(p, pt);
    drawCross(p, pt);
    cimOpts.lastCross = { theta: pt.cim_croix.theta, side: pt.cim_croix.side };
    saveOpts();
    lastCross = { projectId: p.id, id: pt.id };
    setTimeout(() => toast(`${pt.name} : tombe dessinée, ${pt.cim_croix.src}`), 1600);
  }

  /** Recale les tombes à croix seule déjà levées sur leurs voisines (sauf celles orientées à la main). */
  function realignCrosses(p) {
    const list = p.points.filter(q => q.cim_croix && q.cim_croix.src !== 'sens réglé à la main');
    // Deux passes : une croix peut s'aligner sur une autre croix recalée juste avant
    for (let pass = 0; pass < 2; pass++) list.forEach(q => { q.cim_croix = orientCross(p, q); drawCross(p, q); });
    return list.length;
  }
  $('btnCimRealign').addEventListener('click', () => {
    const p = CM.active();
    if (!p) return;
    const n = realignCrosses(p);
    if (!n) { toast('Aucune tombe à croix seule à recaler'); return; }
    CM.save(); CM.renderPoints();
    toast(`${n} tombe${n > 1 ? 's' : ''} à croix seule recalée${n > 1 ? 's' : ''} sur les tombes voisines`);
  });

  function currentCross() {
    const p = CM.active();
    if (!p || !lastCross || lastCross.projectId !== p.id) return null;
    const pt = p.points.find(q => q.id === lastCross.id);
    return pt && pt.cim_croix ? { p, pt } : null;
  }
  /** Direction dans laquelle la tombe s'étend depuis la croix (degrés, 0 = nord, sens horaire). */
  const crossDir = k => deg(k.side > 0 ? k.theta : k.theta + Math.PI);
  function renderCroixBar() {
    const c = currentCross();
    const on = !!c && CM.currentType().code === 'CIM_CROIX';
    $('cimCroixBar').classList.toggle('hidden', !on);
    $('dockCroixFlip').classList.toggle('hidden', !on);
    if (on) $('cimCroixMsg').textContent = `Dernière croix ${c.pt.name} : ${c.pt.cim_croix.src}. Tombe vers ${Math.round(crossDir(c.pt.cim_croix))}°.`;
    renderCroixPanel();
  }
  /** Change le sens d'une croix : retourner, pivoter (radians), ou direction imposée (degrés). */
  function fixCross(change, value) {
    const c = currentCross();
    if (!c) return;
    const k = c.pt.cim_croix;
    if (change === 'flip') { k.side = -k.side; if (Array.isArray(k.v)) k.v = [-k.v[1], -k.v[0]]; }
    else delete k.v;
    if (change === 'flip') { /* déjà fait */ }
    else if (change === 'turn') k.theta = (k.theta + (value ?? Math.PI / 2) + 2 * Math.PI) % (2 * Math.PI);
    else if (change === 'dir') { k.theta = ((value % 360 + 360) % 360) * Math.PI / 180; k.side = 1; }
    k.src = 'sens réglé à la main';
    delete k.guess;
    drawCross(c.p, c.pt);
    cimOpts.lastCross = { theta: k.theta, side: k.side };
    saveOpts();
    CM.save();
    CM.renderPoints();
    renderCroixBar();
    if (change === 'flip') toast(`${c.pt.name} : tombe retournée`);
  }

  // Panneau d'orientation sur la carte : croix choisie en touchant sa tombe, ou la dernière levée
  let croixOpen = false, aiming = false;
  function openCroix(p, pt) {
    lastCross = { projectId: p.id, id: pt.id };
    croixOpen = true;
    aiming = false;
    CM.closeMenu && CM.closeMenu();
    renderCroixBar();
  }
  function closeCroix() {
    croixOpen = false;
    aiming = false;
    $('map').classList.remove('picking');
    renderCroixPanel();
  }
  function renderCroixPanel() {
    const c = currentCross();
    const on = croixOpen && !!c;
    $('croixPanel').classList.toggle('hidden', !on);
    if (!on) return;
    const dir = Math.round(crossDir(c.pt.cim_croix));
    $('croixTitle').textContent = `Croix ${c.pt.name} : tombe vers ${dir}°`;
    if (document.activeElement !== $('croixDeg')) $('croixDeg').value = dir;
    $('croixAimMsg').classList.toggle('hidden', !aiming);
    $('btnCroixAim').classList.toggle('primary', aiming);
  }
  $('btnCroixFlip').addEventListener('click', () => fixCross('flip'));
  $('btnCroixTurn').addEventListener('click', () => fixCross('turn'));
  $('btnCroixOrient').addEventListener('click', () => { const c = currentCross(); if (c) openCroix(c.p, c.pt); });
  $('dockCroixFlip').addEventListener('click', () => { const c = currentCross(); if (c) openCroix(c.p, c.pt); });
  $('btnCroixMinus').addEventListener('click', () => fixCross('turn', -5 * Math.PI / 180));
  $('btnCroixPlus').addEventListener('click', () => fixCross('turn', 5 * Math.PI / 180));
  $('btnCroixQuarter').addEventListener('click', () => fixCross('turn'));
  $('btnCroixBack').addEventListener('click', () => fixCross('flip'));
  $('croixDeg').addEventListener('change', () => { const v = num($('croixDeg').value); if (Number.isFinite(v)) fixCross('dir', v); });
  $('btnCroixAim').addEventListener('click', () => {
    aiming = !aiming;
    $('map').classList.toggle('picking', aiming);
    renderCroixPanel();
  });
  $('btnCroixDone').addEventListener('click', closeCroix);
  // Visée : la tombe s'étend de la croix vers l'endroit touché
  map.on('click', e => {
    if (!aiming) return;
    const c = currentCross();
    aiming = false;
    $('map').classList.remove('picking');
    if (!c) { renderCroixPanel(); return; }
    const [x, y] = frame(c.pt).xy(e.latlng.lat, e.latlng.lng);
    if (Math.hypot(x, y) < 0.2) { toast('Touche plus loin de la croix, dans le sens de la tombe'); renderCroixPanel(); return; }
    fixCross('dir', deg(Math.atan2(x, y)));
  });
  CM.hooks.projectChanged.push(() => { lastCross = null; closeCroix(); renderCroixBar(); });

  // ---------------------------------------------------------------------
  // Gabarit de tombe : réglé à la main ou calculé d'après les tombes levées
  // ---------------------------------------------------------------------
  const gabOf = p => Object.assign({}, DEFAULT_GAB, (p && p.cim) || {});
  const GAB_FIELDS = { cimW: 'w', cimL: 'l', cimGap: 'gap', cimPass: 'pass', cimAllee: 'allee' };
  function renderGabFields(p) {
    const g = gabOf(p);
    Object.entries(GAB_FIELDS).forEach(([id, k]) => { if (document.activeElement !== $(id)) $(id).value = g[k].toFixed(2); });
  }
  Object.entries(GAB_FIELDS).forEach(([id, k]) => $(id).addEventListener('change', () => {
    const p = CM.active();
    if (!p) return;
    const v = num($(id).value);
    if (!(v >= 0 && v < 20)) { renderGabFields(p); return; }
    p.cim = { ...gabOf(p), [k]: v };
    CM.save();
  }));

  /** Tombes levées (pas calculées) dans le repère local : coins, centre, axes. */
  function measuredTombs(p, F) {
    return p.points.filter(q => Array.isArray(q.cim_poly) && q.cim_poly.length >= 4 && !q.calcule).map(q => tombGeom(q, F));
  }
  function tombGeom(q, F) {
    const c = q.cim_poly.map(([la, lo]) => F.xy(la, lo));
    const center = [c.reduce((s, x) => s + x[0], 0) / c.length, c.reduce((s, x) => s + x[1], 0) / c.length];
    // Axe de profondeur : du milieu de l'avant (A, B) au milieu de l'arrière
    const front = [(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2], backM = [(c[2][0] + c[3][0]) / 2, (c[2][1] + c[3][1]) / 2];
    const theta = Math.atan2(backM[0] - front[0], backM[1] - front[1]);
    return { q, c, center, theta, w: q.largeur_m, l: q.longueur_m, estimated: /estim/.test(q.methode || ''), libre: (q.attrs && q.attrs.cim_statut) === 'Libre' };
  }
  const toUV = (pt, th) => [pt[0] * Math.cos(th) - pt[1] * Math.sin(th), pt[0] * Math.sin(th) + pt[1] * Math.cos(th)];   // u le long du rang, v en profondeur
  const fromUV = ([u, v], th) => [u * Math.cos(th) + v * Math.sin(th), -u * Math.sin(th) + v * Math.cos(th)];

  function computeGabarit(p) {
    if (!p || !p.points.length) return null;
    const F = frame(p.points[0]);
    const all = measuredTombs(p, F);
    const ts = all.filter(t => !t.estimated && t.w > 0.3 && t.l > 0.5);
    if (ts.length < 3) return { n: ts.length };
    const W = median(ts.map(t => t.w)), Lm = median(ts.map(t => t.l));
    const gaps = [], passes = [];
    ts.forEach(t => {
      let right = null, behind = null;
      all.forEach(o => {
        if (o === t) return;
        const [du, dv] = toUV([o.center[0] - t.center[0], o.center[1] - t.center[1]], t.theta);
        if (Math.abs(dv) < Lm / 2 && du > 0) { const g = du - (t.w + (o.w || W)) / 2; if (right === null || g < right) right = g; }
        if (Math.abs(du) < W / 2 && dv > Lm / 2) { const g = dv - (t.l + (o.l || Lm)) / 2; if (behind === null || g < behind) behind = g; }
      });
      if (right !== null && right > -0.1 && right < 1.5) gaps.push(Math.max(0, right));
      if (behind !== null && behind > -0.1 && behind < 4) passes.push(Math.max(0, behind));
    });
    const spread = a => (a.length ? `${Math.min(...a).toFixed(2)} à ${Math.max(...a).toFixed(2)} m` : '—');
    return {
      n: ts.length, w: W, l: Lm, gap: median(gaps), pass: median(passes), nGap: gaps.length, nPass: passes.length,
      wSpread: spread(ts.map(t => t.w)), lSpread: spread(ts.map(t => t.l))
    };
  }

  $('btnCimGabarit').addEventListener('click', () => {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    const r = computeGabarit(p);
    if (!r || r.n < 3) {
      $('cimGabMsg').textContent = `Il faut au moins 3 tombes levées par 3 ou 4 angles (ou 2 angles + ruban) : ${r ? r.n : 0} pour l’instant. Les valeurs actuelles restent.`;
      return;
    }
    const g = gabOf(p);
    p.cim = { ...g, w: r.w, l: r.l, ...(r.gap !== null ? { gap: r.gap } : {}), ...(r.pass !== null ? { pass: r.pass } : {}) };
    CM.save();
    renderGabFields(p);
    $('cimGabMsg').textContent = `D’après ${r.n} tombes : largeur ${f2(r.w)} m (de ${r.wSpread}), profondeur ${f2(r.l)} m (de ${r.lSpread}), ` +
      `espace entre tombes ${r.gap === null ? 'non mesurable (inchangé)' : `${f2(r.gap)} m (${r.nGap} mesures)`}, ` +
      `passage entre rangs ${r.pass === null ? 'non mesurable (inchangé)' : `${f2(r.pass)} m (${r.nPass} mesures)`}. ` +
      'C’est la médiane : une tombe hors norme ne fausse pas le résultat. Vérifie avec le règlement du cimetière s’il fixe une taille.';
  });

  // ---------------------------------------------------------------------
  // Emplacements disponibles : par carré, rang par rang
  // ---------------------------------------------------------------------
  /** Intervalles [a, b] où la droite v = v0 est à l'intérieur du polygone (coordonnées u, v). */
  function crossings(poly, v0) {
    const xs = [];
    for (let i = 0; i < poly.length; i++) {
      const [u1, v1] = poly[i], [u2, v2] = poly[(i + 1) % poly.length];
      if ((v1 <= v0 && v2 > v0) || (v2 <= v0 && v1 > v0)) xs.push(u1 + (v0 - v1) / (v2 - v1) * (u2 - u1));
    }
    xs.sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
    return out;
  }
  function intersect(A, B) {
    const out = [];
    A.forEach(([a1, a2]) => B.forEach(([b1, b2]) => { const lo = Math.max(a1, b1), hi = Math.min(a2, b2); if (hi > lo) out.push([lo, hi]); }));
    return out;
  }
  function subtract(free, occ) {
    let cur = free;
    occ.forEach(([o1, o2]) => {
      const next = [];
      cur.forEach(([a, b]) => {
        if (o2 <= a || o1 >= b) { next.push([a, b]); return; }
        if (o1 > a) next.push([a, o1]);
        if (o2 < b) next.push([o2, b]);
      });
      cur = next;
    });
    return cur;
  }
  function insidePoly(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function hull(pts) {
    const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (s.length < 3) return s;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    s.forEach(p => { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); });
    [...s].reverse().forEach(p => { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); });
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
  }
  /** Moyenne d'orientations d'axes (à 180° près). */
  function axialMean(thetas) {
    const sx = thetas.reduce((s, t) => s + Math.cos(2 * t), 0), sy = thetas.reduce((s, t) => s + Math.sin(2 * t), 0);
    return Math.atan2(sy, sx) / 2;
  }

  let proposal = null;     // {slots: [{region, row, corners: [[lat, lon]…], center}], regions: […]}

  function findFree(p) {
    const g = gabOf(p);
    const F = frame(p.points[0]);
    const byId = new Map(p.points.map(q => [q.id, q]));
    const tombs = measuredTombs(p, F);
    const lines = (p.shapes || []).filter(s => s.kind === 'line' && s.type_code === 'CIM_ALLEE')
      .map(s => s.vertices.map(id => byId.get(id)).filter(Boolean).map(q => F.xy(q.lat, q.lon)));
    const points = p.points.filter(q => OBSTACLES[q.type_code] && !Array.isArray(q.cim_poly)).map(q => {
      const d = q.attrs && num(q.attrs.diametre) > 0 ? num(q.attrs.diametre) / 2000 : 0;
      return { xy: F.xy(q.lat, q.lon), r: OBSTACLES[q.type_code] + d };
    });
    let regions = (p.shapes || []).filter(s => s.kind === 'polygon' && s.type_code === 'CIM_CARRE').map(s => ({
      name: String((s.attrs && s.attrs.cim_carre) || s.name), poly: s.vertices.map(id => byId.get(id)).filter(Boolean).map(q => F.xy(q.lat, q.lon))
    })).filter(r => r.poly.length >= 3);
    const fromHull = !regions.length;
    if (fromHull) {
      if (tombs.length < 2) return { error: 'Lève d’abord les limites des carrés (surface « Limite de carré ») ou au moins quelques tombes.' };
      regions = [{ name: 'tombes levées', poly: hull(tombs.flatMap(t => t.c)) }];
    }
    const globalTheta = tombs.length ? axialMean(tombs.map(t => t.theta)) : null;
    const slots = [], summary = [];
    regions.forEach(R => {
      const inR = tombs.filter(t => insidePoly(t.center, R.poly));
      let th = inR.length ? axialMean(inR.map(t => t.theta)) : globalTheta;
      if (th === null) {   // carré vide et aucune tombe : rangs parallèles au plus long côté
        let best = 0, bl = 0;
        R.poly.forEach((a, i) => { const b = R.poly[(i + 1) % R.poly.length]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > bl) { bl = L; best = Math.atan2(b[0] - a[0], b[1] - a[1]) + Math.PI / 2; } });
        th = best;
      }
      const P = R.poly.map(pt => toUV(pt, th));
      const vs = P.map(x => x[1]);
      const vmin = Math.min(...vs), vmax = Math.max(...vs);
      const pitch = g.l + g.pass;
      // Rangs existants : centres des tombes regroupés en profondeur
      const vcs = inR.map(t => toUV(t.center, th)[1]).sort((a, b) => a - b);
      const clusters = [];
      vcs.forEach(v => { const c = clusters[clusters.length - 1]; if (c && v - c[c.length - 1] < g.l / 2) c.push(v); else clusters.push([v]); });
      let rows = clusters.map(c => median(c));
      if (!rows.length) { for (let v = vmin + g.l / 2; v + g.l / 2 <= vmax + 1e-6; v += pitch) rows.push(v); }
      else {
        const filled = [];
        rows.forEach((v, i) => {
          filled.push(v);
          const nx = rows[i + 1];
          if (nx === undefined) return;
          const k = Math.round((nx - v) / pitch) - 1;
          for (let j = 1; j <= k; j++) filled.push(v + (nx - v) * j / (k + 1));
        });
        for (let v = filled[0] - pitch; v - g.l / 2 >= vmin - 1e-6; v -= pitch) filled.unshift(v);
        for (let v = filled[filled.length - 1] + pitch; v + g.l / 2 <= vmax + 1e-6; v += pitch) filled.push(v);
        rows = filled;
      }
      const tombsUV = tombs.map(t => t.c.map(pt => toUV(pt, th)));
      let count = 0;
      const libresMeasured = inR.filter(t => t.libre).length;
      rows.forEach((vc, ri) => {
        const v1 = vc - g.l / 2, v2 = vc + g.l / 2;
        let allowed = intersect(intersect(crossings(P, v1 + 0.01), crossings(P, vc)), crossings(P, v2 - 0.01));
        const occ = [];
        tombsUV.forEach(c => {
          const tv = c.map(x => x[1]), tu = c.map(x => x[0]);
          if (Math.min(v2, Math.max(...tv)) - Math.max(v1, Math.min(...tv)) > 0.05) occ.push([Math.min(...tu) - g.gap, Math.max(...tu) + g.gap]);
        });
        points.forEach(o => {
          const [u, v] = toUV(o.xy, th);
          if (v > v1 - o.r && v < v2 + o.r) occ.push([u - o.r - g.gap, u + o.r + g.gap]);
        });
        const hw = g.allee > 0 ? g.allee / 2 : 0.1;
        lines.forEach(line => {
          for (let i = 1; i < line.length; i++) {
            let [a, b] = [toUV(line[i - 1], th), toUV(line[i], th)];
            const lo = v1 - hw, hi = v2 + hw;
            // Découpe du segment dans la bande [lo, hi]
            const clip = [];
            [a, b].forEach(q => { if (q[1] >= lo && q[1] <= hi) clip.push(q[0]); });
            [lo, hi].forEach(vv => { if ((a[1] - vv) * (b[1] - vv) < 0) clip.push(a[0] + (vv - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); });
            if (clip.length) occ.push([Math.min(...clip) - hw - g.gap, Math.max(...clip) + hw + g.gap]);
          }
        });
        occ.sort((x, y) => x[0] - y[0]);
        const free = subtract(allowed, occ);
        free.forEach(([a, b]) => {
          const n = Math.floor((b - a + g.gap) / (g.w + g.gap) + 1e-9);
          if (n < 1) return;
          // Contre une tombe existante si l'intervalle en touche une (alignement du rang)
          const touchRight = occ.some(o => Math.abs(o[0] - b) < 1e-6);
          const touchLeft = occ.some(o => Math.abs(o[1] - a) < 1e-6);
          const fromRight = touchRight && !touchLeft;
          for (let k = 0; k < n; k++) {
            const u0 = fromRight ? b - g.w - k * (g.w + g.gap) : a + k * (g.w + g.gap);
            const cornersUV = [[u0, v1], [u0 + g.w, v1], [u0 + g.w, v2], [u0, v2]];
            const xy = cornersUV.map(c => fromUV(c, th));
            if (!xy.every(c => insidePoly(c, R.poly))) continue;
            slots.push({ region: R.name, row: ri + 1, corners: xy.map(c => F.ll(c)), center: F.ll(fromUV([u0 + g.w / 2, vc], th)), theta: th });
            count++;
          }
        });
      });
      summary.push({ name: R.name, rows: rows.length, tombs: inR.length, libres: libresMeasured, calc: count });
    });
    return { slots, summary, fromHull, gab: g };
  }

  function showProposal() {
    freeLayer.clearLayers();
    if (!proposal) return;
    proposal.slots.forEach((s, i) => {
      L.polygon(s.corners, { color: '#16a34a', weight: 2, dashArray: '6 4', fillColor: '#22c55e', fillOpacity: 0.3 })
        .bindTooltip(`Place disponible ${i + 1} · carré ${esc(s.region)} · rang calculé ${s.row}`).addTo(freeLayer);
    });
  }

  $('btnCimFree').addEventListener('click', () => {
    const p = CM.active();
    if (!p || !p.points.length) { toast('Aucun relevé dans ce projet'); return; }
    // Les places déjà ajoutées au projet sont recalculées : on les ignore
    const view = { ...p, points: p.points.filter(q => !q.calcule) };
    const r = findFree(view);
    if (r.error) { $('cimFreeMsg').textContent = r.error; return; }
    proposal = r;
    showProposal();
    const g = r.gab;
    const total = r.slots.length + r.summary.reduce((s, x) => s + x.libres, 0);
    $('cimFreeMsg').textContent = `${total} emplacement${total > 1 ? 's' : ''} disponible${total > 1 ? 's' : ''} : ` +
      `${r.slots.length} calculé${r.slots.length > 1 ? 's' : ''} (gabarit ${f2(g.w)} × ${f2(g.l)} m, ${f2(g.gap)} m entre tombes) ` +
      `et ${total - r.slots.length} levé${total - r.slots.length > 1 ? 's' : ''} comme « Emplacement libre ».` +
      (r.fromHull ? ' Sans limite de carré, seuls les trous entre les tombes levées sont cherchés : trace les carrés pour trouver aussi les zones vides.' : '') +
      ' Calcul indicatif : vérifie chaque place sur le terrain avant de la proposer.';
    $('cimFreeList').innerHTML = r.summary.map(s => `<li><b>Carré ${esc(s.name)}</b> : ${s.calc} calculée${s.calc > 1 ? 's' : ''}` +
      `${s.libres ? ` + ${s.libres} levée${s.libres > 1 ? 's' : ''}` : ''} · ${s.tombs} tombe${s.tombs > 1 ? 's' : ''} levée${s.tombs > 1 ? 's' : ''} · ${s.rows} rang${s.rows > 1 ? 's' : ''}</li>`).join('');
    $('cimFreeActions').classList.toggle('hidden', !r.slots.length);
    if (r.slots.length) map.fitBounds(L.latLngBounds(r.slots.flatMap(s => s.corners)).pad(0.2), { maxZoom: 21 });
  });

  $('btnCimFreeClear').addEventListener('click', () => {
    proposal = null;
    freeLayer.clearLayers();
    $('cimFreeMsg').textContent = '';
    $('cimFreeList').innerHTML = '';
    $('cimFreeActions').classList.add('hidden');
  });

  $('btnCimFreeAdd').addEventListener('click', () => {
    const p = CM.active();
    if (!p || !proposal) return;
    const old = p.points.filter(q => q.calcule).length;
    p.points = p.points.filter(q => !q.calcule);
    const t = CM.typeByCode('CIM_LIBRE');
    const counters = {};
    const ref0 = p.points.filter(q => typeof q.h_ellips === 'number');
    proposal.slots.forEach(s => {
      counters[s.region] = (counters[s.region] || 0) + 1;
      // Altitude approchée : celle du relevé le plus proche
      let near = null, nd = Infinity;
      ref0.forEach(q => { const d = (q.lat - s.center[0]) ** 2 + (q.lon - s.center[1]) ** 2; if (d < nd) { nd = d; near = q; } });
      p.points.push({
        id: CM.uid(), name: `${s.region}-L${counters[s.region]}`, lat: s.center[0], lon: s.center[1],
        h_ellips: near ? near.h_ellips : null, alt_msl: near ? near.alt_msl : null, geoid_sep: near ? near.geoid_sep : null,
        h_antenne: near ? near.h_antenne : 0, fix: 'calculé', fix_q: null, epochs: 0, created: new Date().toISOString(),
        notes: 'Emplacement calculé d’après le gabarit : à vérifier sur place', ...CM.typeFields(t),
        attrs: { cim_carre: s.region, cim_statut: 'Libre', cim_rang: `calc. ${s.row}` },
        methode: 'calculé (gabarit)', calcule: true, largeur_m: proposal.gab.w, longueur_m: proposal.gab.l,
        orientation_deg: ((s.theta * 180 / Math.PI) + 360) % 360, cim_poly: s.corners
      });
    });
    CM.save();
    proposal = null;
    freeLayer.clearLayers();
    $('cimFreeActions').classList.add('hidden');
    CM.renderProjects();
    CM.renderPoints();
    toast(`${counters ? Object.values(counters).reduce((a, b) => a + b, 0) : 0} emplacements ajoutés au projet${old ? ` (${old} anciens remplacés)` : ''}`);
  });

  // ---------------------------------------------------------------------
  // Numérotation automatique : carré (limite tracée), rang (regroupement en profondeur), numéro (le long du rang)
  // ---------------------------------------------------------------------
  const numLayer = L.layerGroup().addTo(map);
  const NUM_FIELDS = { numRowSide: 'rowSide', numNumSide: 'numSide', numRowFmt: 'rowFmt', numMode: 'mode', numCarre: 'carre' };
  const numOpts = Object.assign({ rowSide: 'S', numSide: 'O', rowFmt: '1', mode: 'row', carre: 'A', snake: false, calc: true }, cimOpts.numbering || {});
  Object.entries(NUM_FIELDS).forEach(([id, k]) => {
    $(id).value = numOpts[k];
    $(id).addEventListener('change', () => { numOpts[k] = $(id).value.trim(); cimOpts.numbering = numOpts; saveOpts(); });
  });
  [['numSnake', 'snake'], ['numCalc', 'calc']].forEach(([id, k]) => {
    $(id).checked = numOpts[k];
    $(id).addEventListener('change', () => { numOpts[k] = $(id).checked; cimOpts.numbering = numOpts; saveOpts(); });
  });
  const CARDINAL = { N: [0, 1], S: [0, -1], E: [1, 0], O: [-1, 0] };
  const rowLabel = (i, fmt) => {
    if (fmt !== 'A') return String(i);
    let s = '';
    for (let n = i; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
    return s;
  };
  let numPlan = null;   // [{q, carre, rang, num}]

  function computeNumbering(p, o) {
    const g = gabOf(p);
    const F = frame(p.points[0]);
    const byId = new Map(p.points.map(q => [q.id, q]));
    const carres = (p.shapes || []).filter(s => s.kind === 'polygon' && s.type_code === 'CIM_CARRE').map(s => ({
      name: String((s.attrs && s.attrs.cim_carre) || s.name), poly: s.vertices.map(id => byId.get(id)).filter(Boolean).map(q => F.xy(q.lat, q.lon))
    })).filter(r => r.poly.length >= 3);
    const items = p.points.filter(q => isNumbered(q.type_code) && (o.calc || !q.calcule)).map(q => {
      const geo = Array.isArray(q.cim_poly) && q.cim_poly.length >= 4 ? tombGeom(q, F) : null;
      const center = geo ? geo.center : F.xy(q.lat, q.lon);
      const inC = carres.find(c => insidePoly(center, c.poly));
      const own = String((q.attrs && q.attrs.cim_carre) || '').trim();
      const carre = inC ? inC.name : (own && own !== 'tombes levées' ? own : (o.carre || 'A'));
      return { q, center, theta: geo && !q.calcule && !q.cim_croix ? geo.theta : null, carre };
    });
    if (!items.length) return { error: 'Aucune tombe ni emplacement à numéroter dans ce projet.' };
    const all = items.filter(x => x.theta !== null).map(x => x.theta);
    const globalTheta = all.length ? axialMean(all) : 0;
    const plan = [], summary = [];
    [...new Set(items.map(x => x.carre))].sort(natural).forEach(carre => {
      const its = items.filter(x => x.carre === carre);
      const ths = its.filter(x => x.theta !== null).map(x => x.theta);
      const th = ths.length ? axialMean(ths) : globalTheta;
      // Sens : rang 1 du côté choisi, numéro 1 du côté choisi (axes du carré)
      const depth = [Math.sin(th), Math.cos(th)], along = [Math.cos(th), -Math.sin(th)];
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
      const vs = dot(depth, CARDINAL[o.rowSide] || CARDINAL.S) > 0 ? -1 : 1;    // rang 1 = plus grand v vers ce côté
      const us = dot(along, CARDINAL[o.numSide] || CARDINAL.O) > 0 ? -1 : 1;
      its.forEach(x => { const [u, v] = toUV(x.center, th); x.u = u * us; x.v = v * vs; });
      its.sort((a, b) => a.v - b.v);
      const rows = [];
      its.forEach(x => { const r = rows[rows.length - 1]; if (r && x.v - r[r.length - 1].v < g.l / 2) r.push(x); else rows.push([x]); });
      let n = 0;
      rows.forEach((r, ri) => {
        r.sort((a, b) => a.u - b.u);
        if (o.snake && ri % 2) r.reverse();
        if (o.mode === 'row') n = 0;
        r.forEach(x => plan.push({ q: x.q, carre, rang: rowLabel(ri + 1, o.rowFmt), num: String(++n), center: x.center }));
      });
      summary.push({ carre, rows: rows.length, count: its.length });
    });
    return { plan, summary, F };
  }

  function clearNumPreview() {
    numPlan = null;
    numLayer.clearLayers();
    $('numActions').classList.add('hidden');
  }
  function renderNumUndo(p) { const off = !(p && p.cim_num_undo); $('btnNumUndo').classList.toggle('hidden', off); $('numUndoHint').classList.toggle('hidden', off); }

  $('btnNumPreview').addEventListener('click', () => {
    const p = CM.active();
    if (!p || !p.points.length) { toast('Aucun relevé dans ce projet'); return; }
    const r = computeNumbering(p, numOpts);
    numLayer.clearLayers();
    if (r.error) { $('numMsg').textContent = r.error; $('numActions').classList.add('hidden'); return; }
    numPlan = r.plan;
    r.plan.forEach(x => L.marker(r.F.ll(x.center), {
      icon: L.divIcon({ className: 'cim-num-label', html: `<span>${esc(`${x.rang}.${x.num}`)}</span>`, iconSize: [0, 0] }), interactive: false, keyboard: false
    }).addTo(numLayer));
    const changed = r.plan.filter(x => { const a = x.q.attrs || {}; return String(a.cim_carre || '') !== x.carre || String(a.cim_rang || '') !== x.rang || String(a.cim_num || '') !== x.num; }).length;
    $('numMsg').innerHTML = [`${r.plan.length} sépulture${r.plan.length > 1 ? 's' : ''} numérotée${r.plan.length > 1 ? 's' : ''}, dont ${changed} change${changed > 1 ? 'nt' : ''} de numéro.`,
      ...r.summary.map(s => `Carré ${s.carre} : ${s.rows} rang${s.rows > 1 ? 's' : ''}, ${s.count} sépulture${s.count > 1 ? 's' : ''}.`),
      'Étiquettes sur la carte : rang.numéro. Vérifie puis applique.'].map(t => `<span>${esc(t)}</span>`).join(' ');
    $('numActions').classList.remove('hidden');
    map.fitBounds(L.latLngBounds(r.plan.map(x => r.F.ll(x.center))).pad(0.2), { maxZoom: 21 });
  });

  $('btnNumApply').addEventListener('click', () => {
    const p = CM.active();
    if (!p || !numPlan) return;
    // Anciens numéros gardés dans le projet pour pouvoir revenir en arrière
    // Les noms d'origine (avant la première numérotation automatique) restent gardés, même après plusieurs essais
    const kept = new Map(((p.cim_num_undo && p.cim_num_undo.items) || []).map(it => [it.id, it]));
    numPlan.forEach(({ q }) => { if (!kept.has(q.id)) kept.set(q.id, { id: q.id, name: q.name, carre: q.attrs && q.attrs.cim_carre, rang: q.attrs && q.attrs.cim_rang, num: q.attrs && q.attrs.cim_num }); });
    p.cim_num_undo = { date: (p.cim_num_undo && p.cim_num_undo.date) || new Date().toISOString(), items: [...kept.values()] };
    numPlan.forEach(x => {
      x.q.attrs = { ...(x.q.attrs || {}), cim_carre: x.carre, cim_rang: x.rang, cim_num: x.num };
      x.q.name = ref(x.q.attrs);
    });
    const n = numPlan.length;
    CM.save();
    clearNumPreview();
    $('numMsg').textContent = `${n} sépulture${n > 1 ? 's' : ''} renumérotée${n > 1 ? 's' : ''} (nom = carré-rang-numéro).`;
    CM.renderPoints();
    renderNumUndo(p);
    toast(`${n} sépulture${n > 1 ? 's' : ''} renumérotée${n > 1 ? 's' : ''}`);
  });
  $('btnNumCancel').addEventListener('click', () => { clearNumPreview(); $('numMsg').textContent = ''; });

  CM.confirmButton($('btnNumUndo'), () => {
    const p = CM.active();
    if (!p || !p.cim_num_undo) return;
    const byId = new Map(p.points.map(q => [q.id, q]));
    let n = 0;
    p.cim_num_undo.items.forEach(it => {
      const q = byId.get(it.id);
      if (!q) return;
      q.name = it.name;
      const a = { ...(q.attrs || {}) };
      [['cim_carre', it.carre], ['cim_rang', it.rang], ['cim_num', it.num]].forEach(([k, v]) => { if (v === undefined || v === null || v === '') delete a[k]; else a[k] = v; });
      if (Object.keys(a).length) q.attrs = a; else delete q.attrs;
      n++;
    });
    delete p.cim_num_undo;
    CM.save();
    clearNumPreview();
    $('numMsg').textContent = `Numérotation automatique supprimée : ${n} sépulture${n > 1 ? 's' : ''} ${n > 1 ? 'ont' : 'a'} retrouvé ${n > 1 ? 'leur' : 'son'} nom d’origine.`;
    CM.renderPoints();
    renderNumUndo(p);
  });
  CM.hooks.pointsRendered.push(renderNumUndo);
  CM.hooks.projectChanged.push(() => { clearNumPreview(); $('numMsg').textContent = ''; });

  // ---------------------------------------------------------------------
  // Tableau des concessions (CSV pour tableur, séparateur « ; », virgule décimale)
  // ---------------------------------------------------------------------
  $('btnCimTable').addEventListener('click', () => {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    const { points } = window.Exporters.enrichAll(p, { crs: 'l93' });
    const rows = points.filter(q => isNumbered(q.type_code));
    if (!rows.length) { toast('Aucune tombe ni emplacement dans ce projet'); return; }
    const natural = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'fr', { numeric: true });
    rows.sort((a, b) => natural(a.cim_carre, b.cim_carre) || natural(a.cim_rang, b.cim_rang) || natural(a.cim_num, b.cim_num) || natural(a.name, b.name));
    // Anglais : séparateur « , » et point décimal ; autres langues : « ; » et virgule décimale (tableurs européens)
    const SEP = I18N.lang === 'en' ? ',' : ';', DOT = I18N.lang === 'en' ? '.' : ',';
    const dec = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d).replace('.', DOT) : '');
    const cell = v => { const s = String(v ?? ''); return /[;,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['Référence', 'Carré', 'Rang', 'Numéro', 'Objet', 'Occupation', 'Sépulture', 'Durée', 'Échéance', 'Places', 'État', 'Matériau',
      'N° concession', 'Largeur (m)', 'Profondeur (m)', 'Surface (m²)', 'Orientation (°)', 'X Lambert 93', 'Y Lambert 93', 'Z IGN69 (m)', 'Méthode', 'Photos', 'Remarque'].map(h => I18N.tr(h));
    const area = q => (Array.isArray(q.cim_poly) ? window.Projection.measureLine(q.cim_poly.map(([lat, lon]) => ({ lat, lon })), true).area : null);
    const lines = rows.map(q => [q.name, q.cim_carre, q.cim_rang, q.cim_num, q.type, q.cim_statut, q.cim_type, q.cim_duree, q.cim_echeance, q.cim_places,
      q.cim_etat, q.materiau, q.cim_concession, dec(q.largeur_m, 2), dec(q.longueur_m, 2), dec(area(q), 2), dec(q.orientation_deg, 1),
      dec(q.x, 3), dec(q.y, 3), dec(q.z_ign69, 3), q.methode, q.photos, q.notes].map(cell).join(SEP));
    const count = st => rows.filter(q => q.cim_statut === st || q.cim_statut === I18N.tr(st)).length;
    const resume = [I18N.t('Résumé;Occupées {0};Libres {1};Réservées {2};À reprendre {3};Total {4}', count('Occupée'), count('Libre'), count('Réservée'), count('À reprendre'), rows.length).replace(/;/g, SEP)];
    CM.saveFile(`${CM.slug(p.name)}_concessions.csv`, 'text/csv', `﻿${[head.join(SEP), ...lines, '', ...resume].join('\r\n')}\r\n`);
  });

  // ---------------------------------------------------------------------
  // Rapport du cimetière (PDF) : synthèse, plan, bilan par carré, échéances, places disponibles, liste des sépultures
  // ---------------------------------------------------------------------
  const STATUSES = ['Occupée', 'Libre', 'Réservée', 'À reprendre'];
  const natural = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'fr', { numeric: true });

  function cemData(p) {
    const L93 = window.Projection.system('l93');
    const xy = (lat, lon) => { const q = window.Projection.project(L93, lat, lon); return [q.x, q.y]; };
    const byId = new Map(p.points.map(q => [q.id, q]));
    const graves = p.points.filter(q => isNumbered(q.type_code)).map(q => {
      const a = q.attrs || {};
      return {
        q, a, ref: q.name, carre: a.cim_carre || '', rang: a.cim_rang || '', num: a.cim_num || '',
        statut: a.cim_statut || (q.type_code === 'CIM_LIBRE' ? 'Libre' : 'Occupée'), xy: xy(q.lat, q.lon),
        poly: Array.isArray(q.cim_poly) ? q.cim_poly.map(([la, lo]) => xy(la, lo)) : null,
        method: q.calcule ? 'calculée' : q.cim_croix ? 'croix seule' : Array.isArray(q.cim_poly) ? 'levée' : 'point'
      };
    }).sort((x, y) => natural(x.carre, y.carre) || natural(x.rang, y.rang) || natural(x.num, y.num) || natural(x.ref, y.ref));
    const shapes = (p.shapes || []).map(s => ({ s, pts: s.vertices.map(id => byId.get(id)).filter(Boolean) }));
    const carres = shapes.filter(x => x.s.kind === 'polygon' && x.s.type_code === 'CIM_CARRE' && x.pts.length >= 3).map(x => {
      const ll = x.pts.map(q => ({ lat: q.lat, lon: q.lon }));
      return { name: String((x.s.attrs && x.s.attrs.cim_carre) || x.s.name), poly: x.pts.map(q => xy(q.lat, q.lon)), area: window.Projection.measureLine(ll, true).area };
    });
    const lines = shapes.filter(x => x.s.kind === 'line' && x.pts.length >= 2 && /^CIM_(ALLEE|MUR)$/.test(x.s.type_code))
      .map(x => ({ mur: x.s.type_code === 'CIM_MUR', pts: x.pts.map(q => xy(q.lat, q.lon)) }));
    const others = p.points.filter(q => (OBSTACLES[q.type_code] || /^CIM_(PORTAIL|MONUMENT|POINT_EAU|JARDIN)$/.test(q.type_code)) && !isNumbered(q.type_code))
      .map(q => ({ q, xy: xy(q.lat, q.lon) }));
    // Places calculées : celles déjà ajoutées au projet, sinon un calcul à la volée (non enregistré)
    let calc = graves.filter(g => g.q.calcule);
    let calcLive = false, gab = gabOf(p);
    if (!calc.length) {
      const view = { ...p, points: p.points.filter(q => !q.calcule) };
      const r = view.points.length ? findFree(view) : { error: true };
      if (!r.error) {
        gab = r.gab;
        calcLive = true;
        const cnt = {};
        calc = r.slots.map(s => {
          cnt[s.region] = (cnt[s.region] || 0) + 1;
          return { ref: `${s.region}-L${cnt[s.region]}`, carre: s.region, rang: `calc. ${s.row}`, statut: 'Libre', method: 'calculée', xy: xy(s.center[0], s.center[1]), poly: s.corners.map(([la, lo]) => xy(la, lo)) };
        });
      }
    }
    const measured = graves.filter(g => !g.q.calcule);
    // Carré d'une sépulture : attribut, sinon le carré tracé qui la contient
    const carreOf = g => g.carre || (carres.find(c => insidePoly(g.xy, c.poly)) || {}).name || '';
    return { graves: measured, calc, calcLive, gab, carres, lines, others, carreOf };
  }

  function planSvgCem(d, opts) {
    const o = Object.assign({ W: 680, H: 460, labels: 'auto', bounds: null, title: '' }, opts);
    const all = [...d.carres.flatMap(c => c.poly), ...d.graves.flatMap(g => g.poly || [g.xy]), ...d.calc.flatMap(g => g.poly || [g.xy]), ...d.lines.flatMap(l => l.pts), ...d.others.map(x => x.xy)];
    const pts = o.bounds || all;
    if (!pts.length) return '';
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const { W, H } = o, m = 28;
    const k = Math.min((W - 2 * m) / Math.max(maxX - minX, 1), (H - 2 * m - 14) / Math.max(maxY - minY, 1));
    const ox = (W - (maxX - minX) * k) / 2, oy = (H - 14 - (maxY - minY) * k) / 2;
    const X = x => ox + (x - minX) * k, Y = y => H - 14 - oy - (y - minY) * k;
    const P = a => a.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ');
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" style="border:1px solid #cbd5e1;background:#fff">`;
    s += `<defs><clipPath id="clip${o.id || 0}"><rect x="0" y="0" width="${W}" height="${H - 14}"/></clipPath></defs><g clip-path="url(#clip${o.id || 0})">`;
    d.carres.forEach(c => { s += `<polygon points="${P(c.poly)}" fill="#f5f3ff" stroke="#7c3aed" stroke-width="1.5"/>`; });
    d.lines.forEach(l => { s += `<polyline points="${P(l.pts)}" fill="none" stroke="${l.mur ? '#78350f' : '#cbd5e1'}" stroke-width="${l.mur ? 3 : Math.max(3, (d.gab.allee || 1) * k)}" stroke-linecap="round" stroke-linejoin="round"/>`; });
    d.calc.forEach(g => { if (g.poly) s += `<polygon points="${P(g.poly)}" fill="#22c55e" fill-opacity=".25" stroke="#16a34a" stroke-width="1" stroke-dasharray="4 3"/>`; });
    d.graves.forEach(g => {
      const c = STATUS_COLORS[g.statut] || '#6d28d9';
      if (g.poly) s += `<polygon points="${P(g.poly)}" fill="${c}" fill-opacity="${g.statut === 'Libre' ? 0.4 : 0.22}" stroke="${c}" stroke-width="1"${g.method === 'croix seule' ? ' stroke-dasharray="2 2"' : ''}/>`;
      else s += `<rect x="${(X(g.xy[0]) - 3).toFixed(1)}" y="${(Y(g.xy[1]) - 3).toFixed(1)}" width="6" height="6" fill="${c}"/>`;
    });
    d.others.forEach(x => { s += `<circle cx="${X(x.xy[0]).toFixed(1)}" cy="${Y(x.xy[1]).toFixed(1)}" r="3" fill="${/VEG/.test(x.q.type_code) ? '#15803d' : '#0369a1'}"/>`; });
    // Étiquettes : numéros si la place le permet (au moins 9 px par mètre de largeur de tombe)
    const showNum = o.labels === 'all' || (o.labels === 'auto' && k * (d.gab.w || 1) >= 9);
    if (showNum) {
      const fs = Math.max(5, Math.min(9, k * (d.gab.w || 1) * 0.45));
      [...d.graves, ...d.calc].forEach(g => {
        const c = g.poly ? [g.poly.reduce((a, p) => a + p[0], 0) / g.poly.length, g.poly.reduce((a, p) => a + p[1], 0) / g.poly.length] : g.xy;
        const t = o.labels === 'all' ? (g.rang && g.num && !/calc/.test(g.rang) ? `${g.rang}.${g.num}` : g.num || g.ref) : (g.num || '');
        if (t) s += `<text x="${X(c[0]).toFixed(1)}" y="${(Y(c[1]) + fs / 3).toFixed(1)}" font-size="${fs.toFixed(1)}" text-anchor="middle" fill="#0f172a">${esc(String(t))}</text>`;
      });
    }
    d.carres.forEach(c => {
      const cx = c.poly.reduce((a, p) => a + p[0], 0) / c.poly.length, cy = c.poly.reduce((a, p) => a + p[1], 0) / c.poly.length;
      s += `<text x="${X(cx).toFixed(1)}" y="${Y(cy).toFixed(1)}" font-size="16" font-weight="700" text-anchor="middle" fill="#5b21b6" fill-opacity=".55">${esc(c.name)}</text>`;
    });
    s += '</g>';
    const scaleM = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(v => v * k > 70) || 500;
    s += `<line x1="${m}" y1="${H - 8}" x2="${m + scaleM * k}" y2="${H - 8}" stroke="#0f172a" stroke-width="3"/><text x="${m + scaleM * k + 6}" y="${H - 4}" font-size="11">${scaleM} m</text>`;
    s += `<text x="${W - 18}" y="22" font-size="14" text-anchor="middle" font-weight="700">N</text><path d="M${W - 18} 26 l-6 14 h12 z" fill="#0f172a"/>`;
    return `${s}</svg>`;
  }

  function buildCemReport(p) {
    const d = cemData(p);
    const year = new Date().getFullYear();
    const all = [...d.graves, ...d.calc];
    const cnt = (list, st) => list.filter(g => g.statut === st).length;
    const occ = cnt(d.graves, 'Occupée'), lib = cnt(d.graves, 'Libre'), res = cnt(d.graves, 'Réservée'), rep = cnt(d.graves, 'À reprendre');
    const freeTotal = lib + d.calc.length;
    const pct = (a, b) => (b ? `${Math.round(a / b * 100)} %` : '—');
    const area = d.carres.reduce((a, c) => a + c.area, 0);
    const held = g => g.statut !== 'Libre';
    const ech = g => { const v = parseInt(String(g.a && g.a.cim_echeance || '').match(/\d{4}/)?.[0], 10); return Number.isFinite(v) ? v : null; };
    const expired = d.graves.filter(g => held(g) && ech(g) !== null && ech(g) < year).sort((a, b) => ech(a) - ech(b));
    const soon = d.graves.filter(g => held(g) && ech(g) !== null && ech(g) >= year && ech(g) <= year + 5).sort((a, b) => ech(a) - ech(b));
    const watch = d.graves.filter(g => g.statut === 'À reprendre' || /Dégradé|abandon/.test(g.a.cim_etat || ''));
    const cell = v => esc(v === null || v === undefined || v === '' ? '—' : String(v));
    const fmt = (v, n) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(n) : '—');
    const tr = r => `<tr>${r.map((v, i) => `<td${typeof v === 'number' || /^[\d.,\s%—-]+$/.test(String(v)) && i ? ' class="n"' : ''}>${typeof v === 'number' ? v : cell(v)}</td>`).join('')}</tr>`;
    const th = h => `<tr>${h.map(x => `<th>${esc(x)}</th>`).join('')}</tr>`;

    // Bilan par carré
    const names = [...new Set([...d.carres.map(c => c.name), ...all.map(d.carreOf)])].sort(natural);
    const perCarre = names.map(n => {
      const gs = d.graves.filter(g => d.carreOf(g) === n), cs = d.calc.filter(g => d.carreOf(g) === n);
      const c = d.carres.find(x => x.name === n);
      const used = gs.length - cnt(gs, 'Libre');
      return [n || '(sans carré)', c ? fmt(c.area, 0) : '—', gs.length, cnt(gs, 'Occupée'), cnt(gs, 'Réservée'), cnt(gs, 'À reprendre'), cnt(gs, 'Libre'), cs.length, cnt(gs, 'Libre') + cs.length, pct(used, gs.length + cs.length)];
    });
    const by = key => { const m = {}; d.graves.filter(g => g.statut !== 'Libre').forEach(g => { const v = g.a[key] || 'Non renseigné'; m[v] = (m[v] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
    const kvTable = (title, rows) => (rows.length ? `<table class="mini"><tr><th>${esc(title)}</th><th>Nombre</th></tr>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v}</td></tr>`).join('')}</table>` : '');
    const grRow = g => [g.ref, d.carreOf(g), g.rang, g.num, g.a.cim_concession, g.a.cim_duree, g.a.cim_echeance, g.statut, g.a.cim_etat];
    const freeRows = [...d.graves.filter(g => g.statut === 'Libre'), ...d.calc].map(g => [g.ref, d.carreOf(g), g.rang, g.method === 'calculée' ? 'calculée' : 'levée', fmt(g.xy[0], 2), fmt(g.xy[1], 2), g.q ? `${fmt(g.q.largeur_m, 2)} × ${fmt(g.q.longueur_m, 2)}` : `${fmt(d.gab.w, 2)} × ${fmt(d.gab.l, 2)}`]);
    const list = d.graves.map(g => [g.ref, d.carreOf(g), g.rang, g.num, g.q.type, g.a.cim_type, g.statut, g.a.cim_concession, g.a.cim_duree, g.a.cim_echeance, g.a.cim_places,
      g.a.cim_etat, g.q.largeur_m ? `${fmt(g.q.largeur_m, 2)} × ${fmt(g.q.longueur_m, 2)}` : '—', g.q.orientation_deg === null || g.q.orientation_deg === undefined ? '—' : `${Math.round(g.q.orientation_deg)}°`, g.method]);
    // Plans détaillés par carré (seulement s'il y en a plusieurs)
    const detail = d.carres.length > 1 ? d.carres.map((c, i) => {
      const xs = c.poly.map(p => p[0]), ys = c.poly.map(p => p[1]);
      const pad = 1.5;
      const b = [[Math.min(...xs) - pad, Math.min(...ys) - pad], [Math.max(...xs) + pad, Math.max(...ys) + pad]];
      return `<div class="plan-carre"><h3>Carré ${esc(c.name)}</h3>${planSvgCem(d, { id: i + 1, bounds: b, labels: 'all', H: 520 })}</div>`;
    }).join('') : '';
    const legend = [['Occupée', STATUS_COLORS['Occupée']], ['Libre', STATUS_COLORS['Libre']], ['Réservée', STATUS_COLORS['Réservée']], ['À reprendre', STATUS_COLORS['À reprendre']]]
      .map(([t, c]) => `<span><i style="background:${c}"></i>${esc(t)}</span>`).join('') +
      '<span><i class="calc"></i>Place disponible calculée</span><span><i class="croix"></i>Tombe à croix seule (contour estimé)</span><span><i class="carre"></i>Limite de carré</span><span><i class="allee"></i>Allée</span>';

    return `<!doctype html><html lang="${I18N.lang}"><head><meta charset="utf-8"><title>Rapport du cimetière ${esc(p.name)}</title><style>
      @page { size: A4; margin: 13mm; }
      body { font: 10.5px/1.4 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; margin: 0; }
      h1 { font-size: 20px; margin: 0 0 2px; } h2 { font-size: 14px; margin: 18px 0 6px; border-bottom: 2px solid #7c3aed; padding-bottom: 2px; break-after: avoid; }
      h3 { font-size: 12px; margin: 10px 0 4px; }
      .sub { color: #475569; margin-bottom: 10px; }
      table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #cbd5e1; padding: 2px 4px; text-align: left; vertical-align: top; }
      th { background: #f5f3ff; } td.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .kv td:first-child { width: 45%; background: #faf5ff; font-weight: 600; }
      .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin: 6px 0 10px; }
      .tile { border: 1px solid #ddd6fe; border-radius: 8px; padding: 6px 8px; } .tile b { display: block; font-size: 20px; } .tile span { color: #475569; }
      .tile.free b { color: #16a34a; } .tile.occ b { color: #475569; } .tile.res b { color: #ea580c; } .tile.rep b { color: #dc2626; }
      .legend { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 4px 0; color: #334155; }
      .legend i { display: inline-block; width: 12px; height: 9px; margin-right: 4px; vertical-align: -1px; border: 1px solid rgba(0,0,0,.25); }
      .legend i.calc { background: rgba(34,197,94,.25); border: 1px dashed #16a34a; } .legend i.croix { background: #fff; border: 1px dashed #475569; }
      .legend i.carre { background: #f5f3ff; border: 1px solid #7c3aed; } .legend i.allee { background: #cbd5e1; border: 0; height: 5px; }
      .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } table.mini { margin-bottom: 6px; }
      .plan-carre { break-inside: avoid; } tr { break-inside: avoid; } .note { color: #475569; font-size: 9.5px; }
      .warn { color: #b91c1c; font-weight: 600; }
    </style></head><body>
      <h1>Rapport du cimetière</h1>
      <div class="sub">Projet « ${esc(p.name)} » · édité le ${new Date().toLocaleString(I18N.locale)} avec ${esc(CM.APP_NAME)}</div>
      <div class="tiles">
        <div class="tile"><b>${d.graves.length}</b><span>Sépultures recensées</span></div>
        <div class="tile occ"><b>${occ}</b><span>Occupées</span></div>
        <div class="tile free"><b>${freeTotal}</b><span>Emplacements disponibles</span></div>
        <div class="tile rep"><b>${rep + expired.length}</b><span>À reprendre ou échues</span></div>
      </div>
      <h2>Synthèse</h2>
      <table class="kv">
        <tr><td>Sépultures recensées</td><td>${d.graves.length}</td></tr>
        <tr><td>Occupées</td><td>${occ}</td></tr>
        <tr><td>Réservées</td><td>${res}</td></tr>
        <tr><td>À reprendre</td><td>${rep}</td></tr>
        <tr><td>Emplacements libres levés sur le terrain</td><td>${lib}</td></tr>
        <tr><td>Places disponibles calculées</td><td>${d.calc.length}${d.calcLive ? ' (calcul indicatif, non enregistré dans le projet)' : ''}</td></tr>
        <tr><td>Total des emplacements disponibles</td><td><b>${freeTotal}</b></td></tr>
        <tr><td>Taux d’occupation</td><td>${pct(d.graves.length - lib, d.graves.length + d.calc.length)}</td></tr>
        <tr><td>Carrés tracés</td><td>${d.carres.length}${d.carres.length ? ` · surface totale ${fmt(area, 0)} m²` : ''}</td></tr>
        <tr><td>Gabarit d’une tombe</td><td>${fmt(d.gab.w, 2)} × ${fmt(d.gab.l, 2)} m · espace entre tombes ${fmt(d.gab.gap, 2)} m · passage entre rangs ${fmt(d.gab.pass, 2)} m</td></tr>
        <tr><td>Concessions échues (avant ${year})</td><td${expired.length ? ' class="warn"' : ''}>${expired.length}</td></tr>
        <tr><td>Concessions à échéance d’ici ${year + 5}</td><td>${soon.length}</td></tr>
        <tr><td>Sépultures dégradées ou à l’abandon</td><td>${d.graves.filter(g => /Dégradé|abandon/.test(g.a.cim_etat || '')).length}</td></tr>
        <tr><td>Tombes à croix seule (contour estimé)</td><td>${d.graves.filter(g => g.method === 'croix seule').length}</td></tr>
      </table>
      <h2>Plan général</h2>
      ${planSvgCem(d, { id: 0 })}
      <div class="legend">${legend}</div>
      <h2>Bilan par carré</h2>
      <table>${th(['Carré', 'Surface (m²)', 'Sépultures', 'Occupées', 'Réservées', 'À reprendre', 'Libres levées', 'Places calculées', 'Disponibles', 'Occupation'])}${perCarre.map(tr).join('')}</table>
      <h2>Répartition</h2>
      <div class="cols"><div>${kvTable('Type de sépulture', by('cim_type'))}</div><div>${kvTable('Durée de concession', by('cim_duree'))}${kvTable('État de la sépulture', by('cim_etat'))}</div></div>
      ${expired.length || soon.length ? `<h2>Échéances des concessions</h2>
        ${expired.length ? `<h3>Concessions échues</h3><table>${th(['Référence', 'Carré', 'Rang', 'Numéro', 'N° concession', 'Durée', 'Échéance', 'Occupation', 'État'])}${expired.map(g => tr(grRow(g))).join('')}</table>` : ''}
        ${soon.length ? `<h3>À échéance d’ici ${year + 5}</h3><table>${th(['Référence', 'Carré', 'Rang', 'Numéro', 'N° concession', 'Durée', 'Échéance', 'Occupation', 'État'])}${soon.map(g => tr(grRow(g))).join('')}</table>` : ''}` : ''}
      ${watch.length ? `<h2>Sépultures à surveiller</h2><p class="note">Statut « À reprendre », ou état « Dégradé » / « État d’abandon ». Une reprise suit la procédure légale (constat d’abandon, délais) : cette liste n’est qu’un repérage.</p>
        <table>${th(['Référence', 'Carré', 'Rang', 'Numéro', 'N° concession', 'Durée', 'Échéance', 'Occupation', 'État'])}${watch.map(g => tr(grRow(g))).join('')}</table>` : ''}
      <h2>Emplacements disponibles</h2>
      ${freeRows.length ? `<p class="note">Coordonnées du centre en Lambert 93 (EPSG:2154), pour l’implantation. Les places calculées sont indicatives : à vérifier sur place avant toute attribution.</p>
        <table>${th(['Référence', 'Carré', 'Rang', 'Origine', 'X (m)', 'Y (m)', 'Dimensions (m)'])}${freeRows.map(tr).join('')}</table>` : '<p>Aucun emplacement disponible trouvé.</p>'}
      ${detail ? `<h2>Plans par carré</h2>${detail}<div class="legend">${legend}</div>` : ''}
      <h2>Liste des sépultures</h2>
      <table>${th(['Référence', 'Carré', 'Rang', 'N°', 'Objet', 'Sépulture', 'Occupation', 'Concession', 'Durée', 'Échéance', 'Places', 'État', 'Dimensions (m)', 'Orientation', 'Relevé'])}${list.map(tr).join('')}</table>
      <p class="note">Les noms des défunts ne figurent pas dans ce rapport : ils restent dans le registre de la mairie, reliés par le numéro de concession. Positions : GNSS RTK, Lambert 93 ; contours « croix seule » estimés d’après le gabarit ; places calculées d’après le gabarit et les tombes levées.</p>
    </body></html>`;
  }

  $('btnCimReport').addEventListener('click', () => {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    if (!p.points.some(q => isNumbered(q.type_code))) { toast('Aucune tombe ni emplacement dans ce projet'); return; }
    toast('Préparation du rapport…');
    const html = I18N.html(buildCemReport(p));
    const name = `${I18N.t('Rapport_cimetiere')}_${CM.slug(p.name)}.pdf`;
    if (window.native && window.native.printPdf) { window.native.printPdf(JSON.stringify({ name, html })); return; }
    const w = window.open('', '_blank');
    if (!w) { CM.saveFile(name.replace(/\.pdf$/, '.html'), 'text/html', html); return; }
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 500);
  });
  window.CMCemetery = { buildCemReport };

  // ---------------------------------------------------------------------
  // Point déporté : distance le long de A → B, puis décalage perpendiculaire (droite +, gauche −)
  // ---------------------------------------------------------------------
  function fillOffsetSelects() {
    const p = CM.active();
    ['offA', 'offB'].forEach(id => {
      const sel = $(id), keep = sel.value;
      sel.innerHTML = '<option value="">Choisir un point…</option>';
      (p ? p.points.filter(q => q.kind !== 'track' && !q.calcule) : []).slice().reverse()
        .forEach(q => sel.add(new Option(`${q.name} · ${q.type || ''}`, q.id)));
      sel.value = keep;
    });
  }
  CM.hooks.pointsRendered.push(fillOffsetSelects);
  $('btnOffset').addEventListener('click', () => {
    const p = CM.active();
    if (!p) { toast('Crée d’abord un projet'); return; }
    const A = p.points.find(q => q.id === $('offA').value), B = p.points.find(q => q.id === $('offB').value);
    const along = num($('offAlong').value), side = num($('offSide').value || '0');
    if (!A || !B || A === B) { $('offMsg').textContent = 'Choisis deux points différents : A (départ) et B (direction).'; return; }
    if (!Number.isFinite(along) || !Number.isFinite(side)) { $('offMsg').textContent = 'Saisis la distance le long de A → B et le décalage (0 si aucun).'; return; }
    const F = frame(A);
    const b = F.xy(B.lat, B.lon);
    const d = Math.hypot(b[0], b[1]);
    if (d < 0.2) { $('offMsg').textContent = 'A et B sont trop proches (moins de 20 cm) pour donner une direction fiable.'; return; }
    const u = [b[0] / d, b[1] / d], right = [u[1], -u[0]];
    const [lat, lon] = F.ll([u[0] * along + right[0] * side, u[1] * along + right[1] * side]);
    const t = CM.currentType();
    const name = $('offName').value.trim() || CM.nextName(p);
    const tol = Math.max(A.h_acc || 0, B.h_acc || 0) + 0.01 * (Math.abs(along) + Math.abs(side)) / Math.max(d, 1);
    const pt = {
      id: CM.uid(), name, lat, lon, h_ellips: A.h_ellips, alt_msl: A.alt_msl, geoid_sep: A.geoid_sep, h_antenne: A.h_antenne,
      fix: 'déporté', fix_q: null, epochs: 0, h_acc: tol, created: new Date().toISOString(),
      notes: `Point déporté depuis ${A.name} vers ${B.name} : ${along.toFixed(2)} m, décalage ${side >= 0 ? 'droite' : 'gauche'} ${Math.abs(side).toFixed(2)} m. Altitude reprise de ${A.name}.`,
      ...CM.typeFields(t), methode: 'point déporté (ruban)'
    };
    const a = CM.attrForm.get();
    if (Object.keys(a).length) pt.attrs = { ...a };
    p.points.push(pt);
    CM.save();
    $('offName').value = '';
    $('offMsg').textContent = `${pt.type} « ${pt.name} » créé à ${along.toFixed(2)} m de ${A.name}${side ? `, ${Math.abs(side).toFixed(2)} m à ${side > 0 ? 'droite' : 'gauche'}` : ''}. Altitude : celle de ${A.name}.`;
    CM.renderProjects();
    CM.renderPoints();
    CM.hooks.pointSaved.forEach(fn => { try { fn(pt, p); } catch (e) { /* module en erreur : le point reste enregistré */ } });
  });

  if (cimOpts.ref) CM.attrForm.set(cimOpts.ref);
  // La carte a déjà été dessinée avant le chargement de ce module : contours des tombes dès l'ouverture
  drawTombs(CM.active());
  renderGabFields(CM.active());
  renderNumUndo(CM.active());
  renderCimUi();
  CM.refreshName();
})();
