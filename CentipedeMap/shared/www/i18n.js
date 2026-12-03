/* Traduction de l'interface : français (langue source), anglais, espagnol, catalan, allemand.
 * La langue suit celle du téléphone ou du Mac (navigator.languages), modifiable dans Outils › Application.
 * Les textes français servent de clés : les dictionnaires (locales/*.js) associent chaque texte français
 * à sa traduction ; « {0} », « {1} »… marquent les parties variables (nom, nombre…).
 * Tout texte affiché dans la page est traduit automatiquement (MutationObserver) ; les exports appellent I18N.t(). */
(function (global) {
  'use strict';

  const LANGS = {
    fr: { name: 'Français', locale: 'fr-FR' },
    en: { name: 'English', locale: 'en-GB' },
    es: { name: 'Español', locale: 'es-ES' },
    ca: { name: 'Català', locale: 'ca-ES' },
    de: { name: 'Deutsch', locale: 'de-DE' }
  };
  const KEY = 'rtkterrain.lang';

  function detect() {
    const saved = localStorage.getItem(KEY);
    if (saved && LANGS[saved]) return saved;
    const list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'fr'];
    for (const l of list) {
      const code = String(l).toLowerCase().split(/[-_]/)[0];
      if (LANGS[code]) return code;
    }
    return 'en';
  }

  const lang = detect();
  const norm = s => String(s).replace(/\s+/g, ' ').trim();
  const exact = new Map();     // texte français normalisé -> traduction
  const patterns = [];         // { re, out } pour les textes avec {0}, {1}…
  const esc = s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');

  function add(code, dict) {
    if (code !== lang) return;
    Object.keys(dict).forEach(fr => {
      const k = norm(fr), v = dict[fr];
      if (!v) return;
      if (/\{\d+\}/.test(k)) {
        const order = [];
        // Une partie variable collée à la suivante (« {1}{2} ») s'arrête au premier espace ou signe
        const src = esc(k).replace(/\\?\{(\d+)\\?\}(?=(\\?\{\d)?)/g, (m, n, next) => { order.push(Number(n)); return next ? '([^\\s,;:()]+)' : '([\\s\\S]*?)'; });
        patterns.push({ re: new RegExp(`^${src}$`), order, out: v });
      } else exact.set(k, v);
    });
    // Les motifs les plus longs (les plus précis) d'abord
    patterns.sort((a, b) => b.re.source.length - a.re.source.length);
  }

  /** Traduit un texte affiché (exact, sinon motif avec parties variables traduites elles aussi). */
  function tr(text, depth) {
    if (lang === 'fr' || text === null || text === undefined) return text;
    const raw = String(text);
    const k = norm(raw);
    if (!k) return raw;
    let out = exact.get(k);
    if (out === undefined && (depth || 0) < 2) {
      for (const p of patterns) {
        const m = k.match(p.re);
        if (!m) continue;
        const vals = {};
        p.order.forEach((n, i) => { vals[n] = tr(m[i + 1], (depth || 0) + 1); });
        out = p.out.replace(/\{(\d+)\}/g, (x, n) => (vals[n] !== undefined ? vals[n] : x));
        break;
      }
    }
    if (out === undefined) return raw;
    // Garde les espaces de début et de fin (mise en page HTML)
    const lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0];
    return lead + out + trail;
  }

  /** t('Texte {0}', valeur) : traduit puis remplace les parties variables. */
  function t(fr, ...args) {
    let s = lang === 'fr' ? String(fr) : (exact.get(norm(fr)) || String(fr));
    if (lang !== 'fr' && s === String(fr) && /\{\d+\}/.test(fr)) {
      const p = patterns.find(q => q.re.test(norm(fr)));
      if (p) s = p.out;
    }
    return s.replace(/\{(\d+)\}/g, (m, n) => (args[n] !== undefined ? args[n] : m));
  }

  // ---------------------------------------------------------------------
  // Traduction automatique de la page
  // ---------------------------------------------------------------------
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE']);

  function translateNode(node) {
    if (node.nodeType === 3) {
      const p = node.parentNode;
      if (!p || SKIP.has(p.nodeName) || (p.closest && p.closest('[data-no-i18n]'))) return;
      const v = node.nodeValue;
      if (!v || !/[A-Za-zÀ-ÿ]/.test(v)) return;
      const out = tr(v);
      if (out !== v) node.nodeValue = out;
      return;
    }
    if (node.nodeType !== 1 || SKIP.has(node.nodeName) || node.hasAttribute('data-no-i18n')) return;
    ATTRS.forEach(a => {
      const v = node.getAttribute(a);
      if (v) { const out = tr(v); if (out !== v) node.setAttribute(a, out); }
    });
    if (node.nodeName === 'INPUT' && (node.type === 'button' || node.type === 'submit') && node.value) {
      const out = tr(node.value); if (out !== node.value) node.value = out;
    }
    for (let c = node.firstChild; c; c = c.nextSibling) translateNode(c);
  }

  function start() {
    document.documentElement.lang = lang;
    const sel = document.getElementById('langSelect');
    if (sel) {
      sel.value = localStorage.getItem(KEY) || 'auto';
      sel.addEventListener('change', () => global.I18N.set(sel.value));
    }
    if (lang === 'fr') return;
    translateNode(document.body);
    if (document.title) document.title = tr(document.title);
    new MutationObserver(list => {
      for (const m of list) {
        if (m.type === 'characterData') translateNode(m.target);
        else if (m.type === 'attributes') { if (ATTRS.includes(m.attributeName)) translateNode(m.target); }
        else m.addedNodes.forEach(translateNode);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  /** Traduit un document HTML complet (rapport PDF) : textes et attributs, puis le renvoie en texte. */
  function html(src) {
    if (lang === 'fr') return src;
    const doc = new DOMParser().parseFromString(src, 'text/html');
    doc.documentElement.lang = lang;
    if (doc.title) doc.title = tr(doc.title);
    translateNode(doc.body);
    return '<!doctype html>' + doc.documentElement.outerHTML;
  }

  global.I18N = {
    lang, locale: LANGS[lang].locale, LANGS, add, t, tr, html, start,
    /** Choix manuel ('auto' pour suivre le système), puis rechargement de la page. */
    set(code) {
      if (code === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, code);
      location.reload();
    },
    choice: () => localStorage.getItem(KEY) || 'auto'
  };
})(window);
