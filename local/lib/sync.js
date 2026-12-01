// Sync lokaal ⇄ online. Draait asynchroon naast de server; marker-writes wachten hier nooit op.
const TIMEOUT_MS = 5000;
const PAGE = 2000;

export function createSync({ store, config, log, fetchImpl = fetch }) {
  const state = { online: false, lastSyncAt: null, lastError: null, running: null, timer: null, failures: 0 };
  let apiPath = '/api/sync'; // valt terug op api.php?__path= als mod_rewrite ontbreekt

  const enabled = () => !!(config.sync.enabled && config.sync.url && config.sync.token);

  async function post(body) {
    const base = String(config.sync.url).replace(/\/+$/, '');
    const attempt = async (path) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      try {
        const res = await fetchImpl(base + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${config.sync.token}` },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        const text = await res.text();
        let j = null;
        try { j = JSON.parse(text); } catch { /* geen JSON */ }
        return { status: res.status, json: j };
      } finally { clearTimeout(t); }
    };
    let r = await attempt(apiPath);
    if (r.status === 404 && !r.json && apiPath === '/api/sync') {
      r = await attempt('/api.php?__path=/api/sync');
      if (r.json) apiPath = '/api.php?__path=/api/sync';
    }
    if (!r.json || !r.json.ok) throw new Error((r.json && r.json.error) || `http_${r.status}`);
    return r.json;
  }

  async function run() {
    let applied = 0; let pushed = 0;
    for (let round = 0; round < 20; round++) {
      const dirty = store.dirtyChanges(PAGE);
      const { maxSeq, ...changes } = dirty;
      const since = Number(store.getKv('sync.remote_cursor') || 0);
      const resp = await post({ since, changes });
      store.markPushed(maxSeq);
      pushed += changes.sessions.length + changes.buttons.length + changes.markers.length;
      const res = store.applyRemoteBatch(resp.changes || {});
      applied += res.applied;
      store.setKv('sync.remote_cursor', resp.cursor ?? since);
      const more = ['sessions', 'buttons', 'markers'].some((k) => (resp.changes?.[k]?.length || 0) >= PAGE || changes[k].length >= PAGE);
      if (!more) break;
    }
    // Wat de server net van ons kreeg en terugstuurde is niet opnieuw "dirty": applyRemote zet dirty=0.
    return { pushed, applied };
  }

  async function syncNow() {
    if (!enabled()) return { ok: false, error: 'sync_disabled' };
    if (state.running) return state.running;
    state.running = (async () => {
      try {
        const r = await run();
        state.online = true;
        state.lastSyncAt = Date.now();
        state.lastError = null;
        state.failures = 0;
        if (r.pushed || r.applied) log?.info(`Sync: ${r.pushed} verstuurd, ${r.applied} ontvangen`);
        return { ok: true, ...r };
      } catch (e) {
        const msg = e.name === 'AbortError' ? 'timeout' : (e.cause?.code || e.message);
        if (state.online || state.failures === 0) log?.warn('Sync mislukt:', msg);
        state.online = false;
        state.lastError = msg;
        state.failures += 1;
        return { ok: false, error: msg };
      } finally {
        state.running = null;
      }
    })();
    return state.running;
  }

  function schedule() {
    clearTimeout(state.timer);
    if (!state.started) return;
    const base = Math.max(5, Number(config.sync.intervalSec) || 10) * 1000;
    const delay = state.failures ? Math.min(60000, base * 2 ** Math.min(state.failures, 3)) : base;
    state.timer = setTimeout(async () => {
      if (enabled()) await syncNow();
      schedule();
    }, delay);
    state.timer.unref?.();
  }

  return {
    syncNow,
    start() { state.started = true; schedule(); if (enabled()) setTimeout(() => syncNow(), 500).unref?.(); },
    stop() { state.started = false; clearTimeout(state.timer); },
    reconfigure() { state.failures = 0; apiPath = '/api/sync'; schedule(); },
    status() {
      return {
        enabled: enabled(), online: enabled() && state.online, lastSyncAt: state.lastSyncAt,
        lastError: state.lastError, unsynced: store.unsyncedCount(),
      };
    },
  };
}
