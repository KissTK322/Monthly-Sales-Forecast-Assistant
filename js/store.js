/* js/store.js — the one storage interface for forecast snapshots and Track B.
 *
 * Pages never touch IndexedDB (or, later, Google Sheets / Supabase) directly:
 * they call Store.list / get / save / remove / addStatusEvent. Where records
 * live is decided by an adapter with three methods:
 *
 *   load()                     -> Promise<{ [collection]: record[] }>
 *   put(collection, record)    -> Promise
 *   remove(collection, id)     -> Promise
 *   replaceAll(collections)    -> Promise   (restore from a backup)
 *
 * Two namespaces:
 *   real — the user's records; persisted by the adapter and included in the
 *          JSON backup.
 *   demo — sample data for presentations; memory only, never given to any
 *          adapter, never in a backup. Leaving demo mode drops it and the
 *          real records are exactly as they were.
 *
 * Reads are synchronous from memory (pages render synchronously); writes
 * update memory at once and persist in the background.
 */
(function (root) {
  'use strict';

  const COLLECTIONS = [
    'forecast_snapshots',
    'products_extra',
    'quotes',
    'quote_lines',
    'orders',
    'purchase_orders',
    'status_events',
    'settings',
    'rule_changes',
  ];
  const ID_PREFIX = {
    quotes: 'QT', quote_lines: 'QL', orders: 'SO', purchase_orders: 'PO', status_events: 'EV', rule_changes: 'RC',
  };

  function emptySpace() {
    const space = {};
    for (const c of COLLECTIONS) space[c] = new Map();
    return space;
  }
  function checkCollection(c) {
    if (!COLLECTIONS.includes(c)) throw new Error('Unknown collection: ' + c);
  }
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

  /* ---------- adapters ---------- */

  function memoryAdapter() {
    let saved = {};
    return {
      name: 'memory',
      async load() { return clone(saved); },
      async put(c, r) { saved[c] = (saved[c] || []).filter((x) => x.id !== r.id); saved[c].push(clone(r)); },
      async remove(c, id) { saved[c] = (saved[c] || []).filter((x) => x.id !== id); },
      async replaceAll(cols) { saved = clone(cols); },
    };
  }

  /* IndexedDB, one object store keyed "collection/id". Its own database, so
     the app's "save on device" snapshot and this store never overwrite each
     other. */
  function indexedDbAdapter(dbName = 'msfa-store-v1') {
    let dbPromise = null;
    function db() {
      if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, 1);
          req.onupgradeneeded = () => req.result.createObjectStore('records');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      }
      return dbPromise;
    }
    async function run(mode, fn) {
      const d = await db();
      return new Promise((resolve, reject) => {
        const tx = d.transaction('records', mode);
        const result = fn(tx.objectStore('records'));
        tx.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
        tx.onerror = () => reject(tx.error);
      });
    }
    return {
      name: 'indexeddb',
      async load() {
        const out = {};
        const d = await db();
        await new Promise((resolve, reject) => {
          const tx = d.transaction('records', 'readonly');
          const req = tx.objectStore('records').openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return;
            const [c] = String(cursor.key).split('/');
            (out[c] = out[c] || []).push(cursor.value);
            cursor.continue();
          };
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        });
        return out;
      },
      put(c, r) { return run('readwrite', (s) => s.put(r, c + '/' + r.id)); },
      remove(c, id) { return run('readwrite', (s) => s.delete(c + '/' + id)); },
      replaceAll(cols) {
        return run('readwrite', (s) => {
          s.clear();
          for (const c of Object.keys(cols)) for (const r of cols[c] || []) s.put(r, c + '/' + r.id);
        });
      },
    };
  }

  /* ---------- store ---------- */

  function createStore(options = {}) {
    const adapter = options.adapter || memoryAdapter();
    const now = options.now || (() => new Date().toISOString());
    const spaces = { real: emptySpace(), demo: emptySpace() };
    let mode = 'real';
    const listeners = new Set();
    const api = { lastError: null };

    function space() { return spaces[mode]; }
    function notify() { for (const fn of listeners) { try { fn(); } catch { /* a listener never breaks a write */ } } }
    /* write is a function, called only for real records: demo records must
       never reach an adapter, not even as a call that is ignored later. */
    function persist(write) {
      if (mode !== 'real') return;
      Promise.resolve().then(write).catch((e) => { api.lastError = e; });
    }
    function nextId(c) {
      const prefix = ID_PREFIX[c] || c.slice(0, 2).toUpperCase();
      let max = 0;
      for (const id of space()[c].keys()) {
        const m = String(id).match(/-(\d+)$/);
        if (m && String(id).startsWith(prefix + '-')) max = Math.max(max, Number(m[1]));
      }
      return prefix + '-' + String(max + 1).padStart(4, '0');
    }

    const ready = Promise.resolve()
      .then(() => adapter.load())
      .then((cols) => {
        /* A record saved while this load was still running is newer: keep it. */
        for (const c of COLLECTIONS) for (const r of (cols && cols[c]) || []) if (r && r.id !== undefined && !spaces.real[c].has(r.id)) spaces.real[c].set(r.id, r);
      })
      .catch((e) => { api.lastError = e; })
      .then(() => { api.loaded = true; notify(); });

    Object.assign(api, {
      COLLECTIONS,
      ready,
      loaded: false,
      adapterName: adapter.name,
      mode: () => mode,
      isDemo: () => mode === 'demo',

      list(c, filter) {
        checkCollection(c);
        const rows = [...space()[c].values()].map(clone);
        return typeof filter === 'function' ? rows.filter(filter) : rows;
      },
      get(c, id) { checkCollection(c); return clone(space()[c].get(id)); },
      save(c, record) {
        checkCollection(c);
        const r = clone(record) || {};
        if (r.id === undefined || r.id === null || r.id === '') r.id = nextId(c);
        if (!r.created_at) r.created_at = now();
        r.updated_at = now();
        space()[c].set(r.id, r);
        persist(() => adapter.put(c, r));
        notify();
        return clone(r);
      },
      remove(c, id) {
        checkCollection(c);
        const existed = space()[c].delete(id);
        if (existed) persist(() => adapter.remove(c, id));
        notify();
        return existed;
      },
      /* entity_type: 'order' | 'purchase_order' | 'quote'; from/to: status keys. */
      addStatusEvent({ entity_type, entity_id, from, to, by, note, at }) {
        return api.save('status_events', { entity_type, entity_id, from: from ?? null, to, by: by || '', note: note || '', at: at || now() });
      },
      eventsFor(entity_type, entity_id) {
        return api.list('status_events', (e) => e.entity_type === entity_type && e.entity_id === entity_id)
          .sort((a, b) => String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id)));
      },

      /* Demo mode: a separate namespace filled by the caller (deterministic
         generator). Nothing in it reaches the adapter or a backup. */
      enterDemo(collections) {
        spaces.demo = emptySpace();
        for (const c of COLLECTIONS) for (const r of (collections && collections[c]) || []) spaces.demo[c].set(r.id, clone(r));
        mode = 'demo';
        notify();
      },
      exitDemo() { spaces.demo = emptySpace(); mode = 'real'; notify(); },

      /* Backup: real records only, whatever mode is showing. */
      exportBackup() {
        const collections = {};
        for (const c of COLLECTIONS) collections[c] = [...spaces.real[c].values()].map(clone);
        return { version: 1, collections };
      },
      importBackup(backup) {
        if (!backup || typeof backup !== 'object' || !backup.collections) throw new Error('Not a store backup');
        const next = emptySpace();
        for (const c of COLLECTIONS) {
          const rows = backup.collections[c] || [];
          if (!Array.isArray(rows)) throw new Error('Bad collection in backup: ' + c);
          for (const r of rows) if (r && r.id !== undefined) next[c].set(r.id, clone(r));
        }
        spaces.real = next;
        const plain = {};
        for (const c of COLLECTIONS) plain[c] = [...next[c].values()];
        Promise.resolve(adapter.replaceAll(plain)).catch((e) => { api.lastError = e; });
        notify();
      },
      onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    });
    return api;
  }

  const StoreModule = { COLLECTIONS, createStore, memoryAdapter, indexedDbAdapter };
  root.StoreModule = StoreModule;
  /* The app's single store: IndexedDB when the browser has it, else memory. */
  if (typeof window !== 'undefined') {
    let adapter;
    try { adapter = window.indexedDB ? indexedDbAdapter() : memoryAdapter(); } catch { adapter = memoryAdapter(); }
    root.Store = createStore({ adapter });
  }
  if (typeof module !== 'undefined') module.exports = StoreModule;
})(typeof window === 'undefined' ? globalThis : window);
