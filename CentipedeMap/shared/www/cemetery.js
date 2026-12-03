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
      L.polygon(q.cim_poly, { color: c, weight: 2, fillColor: c, fillOpacity: st === 'Libre' ? 0.35 : 0.18, dashArray: q.calcule ? '5 4' : (q.cim_croix ? '2 4' : null) })
        .bindTooltip(`${esc(q.name)} · ${esc(q.type)}${st ? ` · ${esc(st)}` : ''}${q.largeur_m ? ` · ${f2(q.largeur_m)} × ${f2(q.longueur_m)} m` : ''}${q.calcule ? ' · calculé, à vérifier' : ''}`)
        .addTo(tombLayer);
    });
  }
  CM.hooks.pointsRendered.push(p => { drawTombs(p); renderGabFields(p); });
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
        return { t, d, score: d + (sameRow ? 0 : 3) };
      })
      .filter(x => x.d < 12).sort((x, y) => x.score - y.score);
    if (near.length) {
      const n = near[0].t;
      // Position de la croix dans le repère de la voisine : plus près de son bord avant ou de son bord arrière ?
      const [, v] = toUV([-n.center[0], -n.center[1]], n.theta);
      const half = (n.l || gabOf(p).l) / 2;
      return { theta: n.theta, side: Math.abs(v + half) <= Math.abs(v - half) ? 1 : -1, src: `alignée sur ${n.q.name}` };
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
    const v0 = side > 0 ? 0 : -g.l, v1 = side > 0 ? g.l : 0;
    // Avant gauche, avant droit, arrière droit, arrière gauche (axe de profondeur = theta)
    pt.cim_poly = [[-g.w / 2, v0], [g.w / 2, v0], [g.w / 2, v1], [-g.w / 2, v1]].map(c => F.ll(fromUV(c, theta)));
    pt.largeur_m = g.w;
    pt.longueur_m = g.l;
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

  function currentCross() {
    const p = CM.active();
    if (!p || !lastCross || lastCross.projectId !== p.id) return null;
    const pt = p.points.find(q => q.id === lastCross.id);
    return pt && pt.cim_croix ? { p, pt } : null;
  }
  function renderCroixBar() {
    const c = currentCross();
    const on = !!c && CM.currentType().code === 'CIM_CROIX';
    $('cimCroixBar').classList.toggle('hidden', !on);
    $('dockCroixFlip').classList.toggle('hidden', !on);
    if (on) $('cimCroixMsg').textContent = `Dernière croix ${c.pt.name} : ${c.pt.cim_croix.src}. Orientation ${Math.round(c.pt.orientation_deg)}°.`;
  }
  function fixCross(change) {
    const c = currentCross();
    if (!c) return;
    const k = c.pt.cim_croix;
    if (change === 'flip') k.side = -k.side;
    else k.theta = (k.theta + Math.PI / 2) % (2 * Math.PI);
    k.src = 'sens corrigé à la main';
    delete k.guess;
    drawCross(c.p, c.pt);
    cimOpts.lastCross = { theta: k.theta, side: k.side };
    saveOpts();
    CM.save();
    CM.renderPoints();
    renderCroixBar();
    toast(change === 'flip' ? `${c.pt.name} : tombe retournée` : `${c.pt.name} : tombe pivotée d’un quart de tour`);
  }
  $('btnCroixFlip').addEventListener('click', () => fixCross('flip'));
  $('dockCroixFlip').addEventListener('click', () => fixCross('flip'));
  $('btnCroixTurn').addEventListener('click', () => fixCross('turn'));
  CM.hooks.projectChanged.push(() => { lastCross = null; renderCroixBar(); });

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
  renderCimUi();
  CM.refreshName();
})();
