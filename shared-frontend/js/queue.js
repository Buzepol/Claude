// Offline-wachtrij in IndexedDB: taps die de server niet bereikten, met client-tijd.
import { post, OfflineError, ApiError } from './api.js';

// Alleen bij deze fouten is opnieuw proberen zinloos; al het andere (401, 429, 5xx…) blijft in de wachtrij.
const DEFINITIVE = new Set(['unknown_button', 'inactive_button', 'no_session', 'not_found', 'bad_color']);

const DB = 'bm-queue';
const STORE = 'taps';
let dbp = null;
let memory = []; // fallback als IndexedDB ontbreekt (bv. privévenster)

function open() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  dbp ??= new Promise((resolve) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(null);
  });
  return dbp;
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}

export async function enqueue(item) {
  const db = await open();
  if (!db) { memory.push({ id: Date.now() + Math.random(), ...item }); return; }
  await tx(db, 'readwrite', (s) => s.add(item));
}

export async function all() {
  const db = await open();
  if (!db) return memory.slice();
  return tx(db, 'readonly', (s) => s.getAll());
}

async function remove(id) {
  const db = await open();
  if (!db) { memory = memory.filter((m) => m.id !== id); return; }
  await tx(db, 'readwrite', (s) => s.delete(id));
}

export async function count() {
  return (await all()).length;
}

let flushing = false;
// Verstuur de wachtrij (oudste eerst). Stopt bij de eerste netwerkfout.
export async function flush() {
  if (flushing) return { sent: 0, failed: 0 };
  flushing = true;
  let sent = 0; let failed = 0;
  try {
    for (const item of (await all()).sort((a, b) => a.clientTs - b.clientTs)) {
      try {
        await post('markers', { buttonId: item.buttonId, sessionId: item.sessionId, delayed: true, clientTs: item.clientTs, tsEstimate: item.tsEstimate });
        sent++;
      } catch (e) {
        if (!(e instanceof ApiError) || !DEFINITIVE.has(e.code)) break; // later opnieuw
        failed++; // bv. knop verwijderd: niet eeuwig blijven proberen
      }
      await remove(item.id);
    }
  } finally {
    flushing = false;
  }
  return { sent, failed };
}
