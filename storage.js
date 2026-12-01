/* Stockage des données volumineuses (IndexedDB) : photos des points, fichiers importés, tuiles de carte hors connexion.
 * Les projets restent dans localStorage (app.js). Sans IndexedDB, les données sont gardées en mémoire pour la session. */
(function (global) {
  'use strict';

  const STORES = ['photos', 'layers', 'tiles'];
  let dbPromise = null;
  const memory = Object.fromEntries(STORES.map(s => [s, new Map()]));

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(resolve => {
      try {
        const req = indexedDB.open('centipedemap', 1);
        req.onupgradeneeded = () => STORES.forEach(s => { if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function run(store, mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      if (!db) { resolve(fn(null, memory[store])); return; }
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store), null);
      tx.oncomplete = () => resolve(req && 'result' in req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('stockage refusé'));
    }));
  }

  const Store = {
    available: () => open().then(db => !!db),
    get: (store, key) => run(store, 'readonly', (s, m) => (s ? s.get(key) : m.get(key))),
    put: (store, key, value) => run(store, 'readwrite', (s, m) => (s ? s.put(value, key) : m.set(key, value))),
    del: (store, key) => run(store, 'readwrite', (s, m) => (s ? s.delete(key) : m.delete(key))),
    keys: store => run(store, 'readonly', (s, m) => (s ? s.getAllKeys() : [...m.keys()])),
    count: store => run(store, 'readonly', (s, m) => (s ? s.count() : m.size)),
    clear: store => run(store, 'readwrite', (s, m) => (s ? s.clear() : m.clear())),
    /** Toutes les entrées dont la clé commence par un préfixe (ex. photos d'un projet). */
    entries: (store, prefix) => run(store, 'readonly', (s, m) => {
      if (!s) return [...m.entries()].filter(([k]) => String(k).startsWith(prefix));
      const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
      const out = [];
      const req = s.openCursor(range);
      req.onsuccess = () => {
        const c = req.result;
        if (c) { out.push([c.key, c.value]); c.continue(); }
      };
      return { get result() { return out; } };
    })
  };

  global.Store = Store;
})(window);
