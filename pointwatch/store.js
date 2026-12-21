'use strict';

const WatchStore = (() => {
  const guest = 'device';
  const initialColor = '#adf979';
  let opening;
  function open() {
    if (!opening) opening = new Promise((resolve, reject) => {
      const req = indexedDB.open('toollab-pointwatch', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('watches', { keyPath: 'owner' });
        req.result.createObjectStore('sessions', { keyPath: ['owner', 'id'] })
          .createIndex('byOwner', 'owner');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { opening = null; reject(req.error); };
    });
    return opening;
  }
  const result = req => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  async function transaction(mode, operation) {
    const db = await open();
    const tx = db.transaction(['watches', 'sessions'], mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('Device storage operation cancelled.'));
    });
    const tasks = operation(tx.objectStore('watches'), tx.objectStore('sessions'));
    try {
      const [value] = await Promise.all([tasks, done]);
      return value;
    } catch (error) {
      try { tx.abort(); } catch {}
      throw error;
    }
  }
  async function watch(store, owner) {
    return await result(store.get(owner)) || { owner, color: initialColor, active: null };
  }
  function elapsed(active, now) {
    return active ? active.bank + (active.runSince === null ? 0 : Math.max(0, now - active.runSince)) : 0;
  }
  function phase(active) {
    if (!active) return 'idle';
    return active.runSince === null ? 'paused' : 'running';
  }
  function addPoint(active, color, now, label) {
    const number = active.points.length + 1;
    active.points.push({ number, name: label ?? 'Point ' + number, color, elapsed: elapsed(active, now), at: now });
    return number;
  }
  function getWatch(owner) {
    return transaction('readonly', watches => watch(watches, owner));
  }
  function history(owner) {
    return transaction('readonly', async (_, sessions) => {
      const rows = await result(sessions.index('byOwner').getAll(owner));
      return rows.sort((a, b) => b.start - a.start || a.id.localeCompare(b.id));
    });
  }
  function act(owner, command, options = {}) {
    const now = options.now ?? Date.now();
    return transaction('readwrite', async (watches, sessions) => {
      const state = await watch(watches, owner);
      const active = state.active;
      // A second tab or a rapid double press may have already changed the session.
      if (command !== 'color' && options.id !== (active?.id ?? null)) return state;
      switch (command) {
        case 'start':
          if (!active) {
            state.active = { id: crypto.randomUUID(), start: now, runSince: now, bank: 0, points: [] };
            addPoint(state.active, state.color, now, 'Start');
          }
          break;
        case 'stop':
          if (phase(active) === 'running') {
            active.bank = elapsed(active, now);
            active.runSince = null;
            active.stopped = now;
            active.endPoint = addPoint(active, state.color, now, 'Stop');
          }
          break;
        case 'continue':
          if (phase(active) === 'paused') {
            if (active.endPoint !== undefined) {
              active.points.pop();
              delete active.endPoint;
            }
            active.runSince = now;
          }
          break;
        case 'point':
          if (phase(active) === 'running') addPoint(active, state.color, now);
          break;
        case 'rename': {
          const point = active?.points.find(p => p.number === options.number);
          if (point && (options.at === undefined || point.at === options.at)) {
            point.name = options.name.trim().slice(0, 160) || 'Point ' + point.number;
          }
          break;
        }
        case 'color': state.color = options.color; break;
        case 'restart':
          if (phase(active) === 'paused') {
            await result(sessions.add({
              owner, id: active.id, start: active.start, end: Math.max(active.start, active.stopped),
              duration: active.bank, count: active.points.length, points: active.points, pending: owner !== guest
            }));
            state.active = null;
          }
          break;
        default: throw new Error('Unknown watch action.');
      }
      await result(watches.put(state));
      return state;
    });
  }
  function importGuest(owner) {
    if (!owner || owner === guest) throw new Error('Sign in first.');
    return transaction('readwrite', async (watches, sessions) => {
      const local = await watch(watches, guest);
      const target = await watch(watches, owner);
      const records = await result(sessions.index('byOwner').getAll(guest));
      for (const row of records) {
        await result(sessions.add({ ...row, owner, pending: true }));
        await result(sessions.delete([guest, row.id]));
      }
      if (local.active && !target.active) {
        target.active = local.active;
        target.color = local.color;
        local.active = null;
        await result(watches.put(target));
        await result(watches.put(local));
      }
      return Boolean(local.active);
    });
  }
  function putRemote(owner, rows) {
    return transaction('readwrite', async (_, sessions) => {
      for (const row of rows) {
        const previous = await result(sessions.get([owner, row.id]));
        if (previous?.points && row.points === null) continue;
        await result(sessions.put({ ...row, owner, pending: false }));
      }
    });
  }
  function markSent(owner, id) {
    return transaction('readwrite', async (_, sessions) => {
      const row = await result(sessions.get([owner, id]));
      if (row?.pending) await result(sessions.put({ ...row, pending: false }));
    });
  }
  return { guest, getWatch, history, elapsed, phase, act, importGuest, putRemote, markSent };
})();
