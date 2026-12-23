/* Mises à jour : la dernière version publiée sur GitHub (releases) est comparée à la version installée.
 * Android : l'APK est téléchargé puis l'installateur d'Android s'ouvre (le téléphone demande confirmation).
 * Mac : la page de téléchargement s'ouvre dans le navigateur.
 * iPhone : rien n'est vérifié ici, les versions arrivent par l'App Store.
 * Dans un simple navigateur (fichier HTML), rien n'est vérifié.
 *
 * Natif attendu : appVersion() → "1.1.0" ; Android : installUpdate(json) ; Mac : openExternal(url).
 * Le natif répond par des messages 'update' : {state: 'progress'|'ready'|'error'|'permission', percent, text}.
 */
(function () {
  'use strict';
  const CM = window.CM;
  if (!CM) return;
  const $ = id => document.getElementById(id);
  const REPO = 'sebus066/rtk-terrain';
  const API = `https://api.github.com/repos/${REPO}/releases/latest`;
  const KEY = 'rtk-update';
  const DAY = 24 * 3600 * 1000;
  const native = CM.native;
  const current = native && native.appVersion ? String(native.appVersion() || '') : '';
  const isAndroid = !!(native && native.installUpdate);
  const isIOS = !!(native && native.platform === 'ios');

  const store = (() => { try { return { auto: true, lastCheck: 0, skip: '', ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) { return { auto: true, lastCheck: 0, skip: '' }; } })();
  const saveStore = () => localStorage.setItem(KEY, JSON.stringify(store));

  /** « v1.2.3 » → [1, 2, 3] ; comparaison numérique, partie par partie. */
  const parts = v => String(v || '').replace(/^v/i, '').split(/[.+-]/).slice(0, 3).map(x => parseInt(x, 10) || 0);
  const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] > y[i]; } return false; };

  let offer = null;   // {version, url, page, notes, size}

  function setState(text) { $('updState').textContent = text; }

  async function check(manual) {
    if (isIOS) return;
    if (!current) { if (manual) setState('Mises à jour disponibles dans l’application Android ou Mac.'); return; }
    if (manual) setState('Recherche en cours…');
    let rel;
    try {
      const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (r.status === 404) { if (manual) setState('Aucune version publiée pour le moment.'); return; }
      if (!r.ok) throw new Error(`GitHub a répondu ${r.status}`);
      rel = await r.json();
    } catch (e) {
      if (manual) setState(`Recherche impossible (${e.message || 'pas de réseau'}).`);
      return;
    }
    store.lastCheck = Date.now();
    saveStore();
    const version = String(rel.tag_name || '').replace(/^v/i, '');
    if (!version || rel.draft || rel.prerelease || !newer(version, current)) {
      if (manual) setState(`Tu as la dernière version (${current}).`);
      return;
    }
    const assets = rel.assets || [];
    const asset = isAndroid ? assets.find(a => /\.apk$/i.test(a.name))
      : assets.find(a => /mac.*\.zip$/i.test(a.name) || /\.dmg$/i.test(a.name));
    if (isAndroid && !asset) { if (manual) setState(`La version ${version} existe mais sans fichier Android.`); return; }
    if (!manual && store.skip === version) return;
    offer = { version, url: asset ? asset.browser_download_url : rel.html_url, name: asset ? asset.name : '', page: rel.html_url, notes: rel.body || '', size: asset ? asset.size : 0 };
    setState(`Version ${version} disponible.`);
    showOffer();
  }

  function showOffer() {
    $('updTitle').textContent = `RTK Terrain ${offer.version} est disponible`;
    $('updIntro').textContent = `Version installée : ${current}.` + (offer.size ? ` Téléchargement : ${(offer.size / 1048576).toFixed(1)} Mo.` : '');
    // Notes de version en texte brut (jamais interprétées comme du HTML)
    $('updNotes').textContent = offer.notes.replace(/\r/g, '').replace(/[#*`]/g, '').trim().slice(0, 1500) || 'Pas de notes de version.';
    $('updMsg').textContent = isAndroid ? 'Tes projets sont conservés. Android te demandera de confirmer l’installation.' : 'La page de téléchargement va s’ouvrir dans ton navigateur.';
    $('updProgress').classList.add('hidden');
    $('btnUpdGo').disabled = false;
    $('btnUpdGo').textContent = isAndroid ? 'Mettre à jour' : 'Ouvrir la page';
    if (!$('dlgUpdate').open) $('dlgUpdate').showModal();
  }

  $('btnUpdGo').addEventListener('click', () => {
    if (!offer) return;
    if (isAndroid) {
      $('btnUpdGo').disabled = true;
      $('updMsg').textContent = 'Téléchargement…';
      $('updProgress').classList.remove('hidden');
      $('updProgress').firstElementChild.style.width = '0%';
      native.installUpdate(JSON.stringify({ url: offer.url, name: offer.name, version: offer.version }));
    } else if (native && native.openExternal) {
      native.openExternal(offer.page);
      $('dlgUpdate').close();
    }
  });
  $('btnUpdLater').addEventListener('click', () => $('dlgUpdate').close());
  $('btnUpdSkip').addEventListener('click', () => {
    if (offer) { store.skip = offer.version; saveStore(); setState(`Version ${offer.version} ignorée.`); }
    $('dlgUpdate').close();
  });

  // Réponses du téléchargement (Android)
  window.addEventListener('message', e => {
    const m = e.data;
    if (!m || !m.__native || m.type !== 'update') return;
    const p = m.payload || {};
    if (p.state === 'progress') {
      $('updProgress').firstElementChild.style.width = `${Math.round(p.percent || 0)}%`;
      $('updMsg').textContent = `Téléchargement : ${Math.round(p.percent || 0)} %`;
    } else if (p.state === 'ready') {
      $('updProgress').firstElementChild.style.width = '100%';
      $('updMsg').textContent = 'Installation : confirme dans la fenêtre d’Android. L’application redémarrera sur la nouvelle version.';
      $('btnUpdGo').disabled = false;
      $('btnUpdGo').textContent = 'Relancer l’installation';
    } else if (p.state === 'permission') {
      $('updMsg').textContent = p.text || 'Autorise RTK Terrain à installer des applications, puis appuie de nouveau sur « Mettre à jour ».';
      $('btnUpdGo').disabled = false;
      $('updProgress').classList.add('hidden');
    } else if (p.state === 'error') {
      $('updMsg').textContent = `Échec : ${p.text || 'erreur inconnue'}`;
      $('btnUpdGo').disabled = false;
      $('updProgress').classList.add('hidden');
    }
  });

  // Carte « Application », onglet « Mise à jour » de la Configuration
  $('updVersion').textContent = current ? `RTK Terrain ${current}` : 'RTK Terrain (version navigateur, sans mise à jour automatique)';
  $('updAuto').checked = store.auto;
  $('updAuto').addEventListener('change', () => { store.auto = $('updAuto').checked; saveStore(); });
  $('btnUpdCheck').addEventListener('click', () => check(true));
  if (!current) { $('updAuto').disabled = true; $('btnUpdCheck').disabled = true; }
  if (isIOS) {
    $('updAuto').closest('label').classList.add('hidden');
    $('btnUpdCheck').classList.add('hidden');
    setState('Sur iPhone, les mises à jour arrivent par l’App Store.');
    $('privacyLink').classList.remove('hidden');
  }

  // Vérification automatique : au démarrage puis toutes les 6 h tant que l'application reste ouverte (une fois par jour au plus)
  const autoCheck = () => { if (store.auto && current && Date.now() - store.lastCheck > DAY) check(false); };
  setTimeout(autoCheck, 8000);
  setInterval(autoCheck, 6 * 3600 * 1000);

  window.CMUpdate = { check, newer, current: () => current };
})();
