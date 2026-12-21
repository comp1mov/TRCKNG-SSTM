'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const show = (id, visible) => { $(id).hidden = !visible; };
  const store = WatchStore;
  const guest = store.guest;
  const colors = [
    ['Lime', '#adf979'], ['Mint', '#80efbe'], ['Ice', '#82ddeb'], ['Blue', '#95b8ff'],
    ['Lilac', '#c0a5ff'], ['Pink', '#f4a5cf'], ['Coral', '#ff9786'], ['Amber', '#f4c76d']
  ];
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('pointwatch-device-changes') : null;
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ticks = Array.from({ length: 60 }, () => document.createElement('i'));
  $('seconds').append(...ticks);
  let currentTick = null;
  let user = null, owner = guest, state = null, cloudAvailable = true;
  let historyOpen = false, loadVersion = 0, historyVersion = 0, frame = 0;
  let editing = null, drawnPoints = '', syncStatus = '', syncJob = null, syncAgain = false;
  let skipImport = new Set();
  const pad = n => String(n).padStart(2, '0');
  let clockTimer;
  function localTime(date) {
    return [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':');
  }
  function updateWallClock() {
    clearTimeout(clockTimer);
    if (document.hidden) return;
    const now = new Date();
    $('wall-clock').textContent = localTime(now);
    $('wall-clock').dateTime = now.toISOString();
    clockTimer = setTimeout(updateWallClock, 1000 - now.getMilliseconds());
  }
  function time(ms) {
    const total = Math.floor(ms / 1000);
    const hours = Math.floor(total / 3600);
    return (hours ? hours + ':' : '') + pad(Math.floor(total / 60) % 60) + ':' + pad(total % 60)
      + '.' + pad(Math.floor(ms / 10) % 100);
  }
  function notice(message) {
    $('notice').textContent = message;
    show('notice', Boolean(message));
  }
  function togglePanel(id, button, open) {
    show(id, open);
    $(button).setAttribute('aria-expanded', String(open));
  }
  function tick() {
    cancelAnimationFrame(frame);
    const elapsed = store.elapsed(state?.active, Date.now());
    const value = time(elapsed);
    const split = value.lastIndexOf('.');
    const whole = value.slice(0, split);
    if ($('whole').textContent !== whole) $('whole').textContent = whole;
    $('fraction').textContent = value.slice(split);
    const nextTick = state?.active ? ticks[Math.floor(elapsed / 1000) % 60] : null;
    if (currentTick !== nextTick) {
      currentTick?.classList.remove('lit');
      nextTick?.classList.add('lit');
      currentTick = nextTick;
    }
    $('clock').classList.toggle('long', split > 5);
    $('clock').classList.toggle('extended', split > 8);
    if (!historyOpen && !document.hidden && store.phase(state?.active) === 'running') frame = requestAnimationFrame(tick);
  }
  function applyColor(color) {
    document.documentElement.style.setProperty('--color', color);
    for (const button of $('palette').children) button.setAttribute('aria-pressed', String(button.dataset.color === color));
  }
  function rowFor(point, allowEdit) {
    const li = document.createElement('li');
    li.className = 'point-row';
    li.style.setProperty('--swatch', point.color);
    const name = document.createElement(allowEdit ? 'button' : 'span');
    name.className = 'point-name';
    name.textContent = point.name;
    const elapsed = document.createElement('span');
    elapsed.className = 'elapsed';
    elapsed.textContent = time(point.elapsed);
    const marked = new Date(point.at);
    const stamp = document.createElement('time');
    stamp.className = 'point-time';
    stamp.dateTime = marked.toISOString();
    stamp.textContent = localTime(marked);
    stamp.title = 'Local time · ' + marked.toLocaleString();
    elapsed.title = 'Elapsed time';
    const times = document.createElement('span');
    times.className = 'point-times';
    times.append(elapsed, stamp);
    li.append(name, times);
    if (allowEdit) name.onclick = () => {
      const atOwner = owner, id = state.active.id;
      const input = document.createElement('input');
      input.className = 'point-input';
      input.value = point.name;
      input.maxLength = 160;
      input.setAttribute('aria-label', 'Name for point ' + point.number);
      editing = input;
      let finished = false;
      function finish(save) {
        if (finished) return;
        finished = true;
        editing = null;
        input.replaceWith(name);
        if (save && atOwner === owner && input.value !== point.name) {
          change('rename', { id, name: input.value, number: point.number, at: point.at });
        } else if (state) render();
      }
      input.onblur = () => finish(true);
      input.onkeydown = e => {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); finish(true); name.focus(); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); name.focus(); }
      };
      name.replaceWith(input);
      input.focus();
      input.select();
    };
    return li;
  }
  function render(previous = state) {
    const phase = store.phase(state?.active);
    document.body.dataset.phase = phase;
    $('state').textContent = { idle: 'Ready', running: 'Running', paused: 'Paused' }[phase];
    $('transport-label').textContent = { idle: 'Start', running: 'Stop', paused: 'Continue' }[phase];
    $('transport').disabled = !state;
    $('point-label').textContent = phase === 'paused' ? 'Restart' : 'Point';
    $('point').disabled = !state || phase === 'idle';
    $('color-toggle').disabled = !state;
    applyColor(state?.color || colors[0][1]);
    const points = state?.active?.points || [];
    const key = JSON.stringify([state?.active?.id, points]);
    if (key !== drawnPoints && !editing) {
      const rows = points.slice().reverse().map(p => rowFor(p, true));
      if (previous?.active && previous.active.id === state?.active?.id && points.length > previous.active.points.length) {
        rows[0].classList.add('just-recorded');
      }
      $('points').replaceChildren(...rows);
      drawnPoints = key;
    }
    $('point-count').textContent = pad(points.length);
    show('empty-points', !points.length);
    tick();
  }
  async function loadWatch() {
    const version = ++loadVersion;
    try {
      const value = await store.getWatch(owner);
      if (version !== loadVersion) return;
      const previous = state;
      state = value;
      render(previous);
    } catch { notice('Device storage is unavailable. Allow site storage and reload to record.'); }
  }
  async function change(command, data = {}) {
    if (!state) return;
    const atOwner = owner;
    try {
      await store.act(atOwner, command, { id: state.active?.id ?? null, ...data });
      channel?.postMessage({ owner: atOwner });
      if (atOwner !== owner) return;
      await loadWatch();
      if (command === 'restart') {
        if (historyOpen) await loadHistory();
        if (owner !== guest) requestSync();
        else updateAccount();
      }
    } catch { notice('Could not save this change on this device. Your previous recording is still available.'); }
  }
  const reboundCurve = 'cubic-bezier(.22, .61, .36, 1)';
  function bindKey(button, press) {
    const face = button.querySelector('.face');
    const flash = button.querySelector('.flash');
    let feedback = [];
    let pointer = null, handledTouch = false, releaseTimer;
    function clearFeedback() {
      for (const animation of feedback) animation.cancel();
      feedback = [];
    }
    function strike() {
      press();
      if (reducedMotion.matches || !face.animate) return;
      clearFeedback();
      flash.style.backgroundColor = state.color;
      // The original tracking pad has a shorter rebound than its light decay.
      // Only the face moves, so another hit can immediately retrigger both.
      feedback = [
        face.animate([
          { transform: 'translateY(3px) scale(.988)', filter: 'brightness(1)', easing: reboundCurve },
          { transform: 'scale(.96)', filter: 'brightness(1.6)', offset: .3, easing: reboundCurve },
          { transform: 'scale(1)', filter: 'brightness(1.05)' }
        ], 1200),
        flash.animate([
          { opacity: 1, easing: 'ease-out' },
          { opacity: .95, offset: .1, easing: 'ease-out' },
          { opacity: .7, offset: .3, easing: 'ease-out' },
          { opacity: 0 }
        ], 1500),
        // A lit key can become the dark Stop key while the flash is still bright.
        face.animate({ color: ['#0c100b', '#0c100b'] }, 680)
      ];
    }
    reducedMotion.addEventListener('change', clearFeedback);
    function release() {
      pointer = null;
      clearTimeout(releaseTimer);
      button.classList.remove('pressed');
    }
    button.onpointerdown = e => {
      if (button.disabled || !e.isPrimary || e.button !== 0) return;
      clearFeedback();
      clearTimeout(releaseTimer);
      handledTouch = false;
      pointer = e.pointerId;
      button.classList.add('pressed');
    };
    button.onpointercancel = release;
    button.onpointerleave = e => {
      if (pointer === e.pointerId && e.pointerType !== 'touch') release();
    };
    window.addEventListener('blur', release);
    button.onpointerup = e => {
      if (pointer !== e.pointerId) return;
      pointer = null;
      // Suppress the synthetic click even if a touch ends outside the key.
      handledTouch = e.pointerType === 'touch';
      if (button.disabled || !button.contains(document.elementFromPoint(e.clientX, e.clientY))) {
        release();
        return;
      }
      // Make even a down/up pair in one frame visible. Recording never waits for the light.
      releaseTimer = setTimeout(release, 45);
      if (!handledTouch) return;
      strike();
      if (!reducedMotion.matches) {
        try { navigator.vibrate?.(10); } catch { /* Optional hardware feedback. */ }
      }
    };
    button.onclick = e => {
      if (e.detail === 0) press();
      else if (!handledTouch) strike();
    };
  }
  bindKey($('transport'), () => change({ idle: 'start', running: 'stop', paused: 'continue' }[store.phase(state?.active)]));
  bindKey($('point'), () => change(store.phase(state?.active) === 'paused' ? 'restart' : 'point'));

  function palette(open) {
    togglePanel('palette', 'color-toggle', open);
    if (!open && state) applyColor(state.color);
  }
  $('color-toggle').onclick = () => palette($('palette').hidden);
  for (const [label, color] of colors) {
    const button = document.createElement('button');
    button.dataset.color = color;
    button.setAttribute('aria-label', label);
    button.style.setProperty('--swatch', color);
    button.onclick = () => { palette(false); change('color', { color }); $('color-toggle').focus(); };
    $('palette').append(button);
  }
  const paletteEl = $('palette');
  let drag = null;
  const swatchAt = e => document.elementFromPoint(e.clientX, e.clientY)?.closest('#palette button');
  paletteEl.onpointerdown = e => {
    const swatch = swatchAt(e);
    if (!swatch || e.button !== 0 || !e.isPrimary) return;
    drag = e.pointerId;
    paletteEl.setPointerCapture(drag);
    applyColor(swatch.dataset.color);
    e.preventDefault();
  };
  paletteEl.onpointermove = e => {
    const swatch = swatchAt(e);
    if (drag === e.pointerId && swatch) applyColor(swatch.dataset.color);
  };
  paletteEl.onpointerup = e => {
    if (e.pointerId !== drag) return;
    const swatch = swatchAt(e);
    drag = null;
    palette(false);
    if (swatch) change('color', { color: swatch.dataset.color });
  };
  paletteEl.onpointercancel = () => { drag = null; palette(false); };
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.color-control') && !paletteEl.hidden) palette(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !paletteEl.hidden) { palette(false); $('color-toggle').focus(); }
  });

  function historyRow(row, atOwner) {
    const detail = document.createElement('details');
    detail.dataset.id = row.id;
    const summary = document.createElement('summary');
    summary.className = 'session-row';
    const title = document.createElement('span');
    title.className = 'session-title';
    title.textContent = dateFormat.format(row.start);
    const meta = document.createElement('span');
    meta.className = 'session-meta';
    meta.textContent = row.count + (row.count === 1 ? ' point' : ' points');
    title.append(meta);
    const elapsed = document.createElement('span');
    elapsed.className = 'elapsed';
    elapsed.textContent = time(row.duration);
    summary.append(title, elapsed);
    const content = document.createElement('div');
    detail.append(summary, content);
    let loaded = false;
    detail.ontoggle = async () => {
      if (!detail.open || loaded) return;
      content.textContent = 'Loading points…';
      try {
        const points = await WatchCloud.points(atOwner, row);
        if (owner !== atOwner || !detail.isConnected) return;
        const list = document.createElement('ul');
        list.append(...points.slice().reverse().map(p => rowFor(p, false)));
        content.replaceChildren(list);
        if (!points.length) content.textContent = 'No points in this session.';
        loaded = true;
      } catch { content.textContent = 'Points are unavailable. Reopen this session when connected.'; }
    };
    return detail;
  }
  async function loadHistory() {
    const version = ++historyVersion, atOwner = owner;
    try {
      const rows = await store.history(atOwner);
      if (version !== historyVersion || atOwner !== owner || !historyOpen) return;
      const open = new Set(Array.from($('sessions').querySelectorAll('details[open]'), el => el.dataset.id));
      $('sessions').replaceChildren(...rows.map(row => {
        const detail = historyRow(row, atOwner);
        detail.open = open.has(row.id);
        return detail;
      }));
      $('history-count').textContent = pad(rows.length);
      show('empty-history', !rows.length);
    } catch { notice('Could not read history from this device.'); }
  }
  $('history-toggle').onclick = () => {
    historyOpen = !historyOpen;
    togglePanel('history', 'history-toggle', historyOpen);
    $('history-toggle').textContent = historyOpen ? 'Stopwatch' : 'History';
    show('watch', !historyOpen);
    palette(false);
    if (historyOpen) { loadHistory(); if (owner !== guest) requestSync(); }
    tick();
  };

  function drawAccount() {
    const personal = owner !== guest;
    $('account-toggle').textContent = personal ? (syncStatus || 'Account') : 'On this device';
    $('account-info').textContent = personal ? 'Your completed sessions use your Tracking System account.'
      : 'Recordings in this view are stored on this device.';
    show('sign-in', !user && cloudAvailable);
    show('switch-space', Boolean(user));
    $('switch-space').textContent = personal ? 'View local recordings' : 'View account recordings';
    show('sync', personal);
  }
  async function updateAccount() {
    drawAccount();
    const account = user;
    show('review-import', false);
    if (!account || owner !== account) { show('transfer', false); return; }
    try {
      const [local, rows] = await Promise.all([store.getWatch(guest), store.history(guest)]);
      if (account === user && owner === account) {
        const available = Boolean(local.active || rows.length);
        show('transfer', available && !skipImport.has(account));
        show('review-import', available && skipImport.has(account));
      }
    } catch { /* Device storage errors are reported by the active watch. */ }
  }
  function setOwner(next) {
    owner = next;
    state = null;
    editing = null;
    drawnPoints = '';
    $('points').replaceChildren();
    $('sessions').replaceChildren();
    $('history-count').textContent = '';
    show('empty-history', true);
    show('transfer', false);
    notice('');
    render();
    loadWatch();
    if (historyOpen) loadHistory();
    updateAccount();
  }
  function onAccount(next) {
    if (user === next) return;
    user = next;
    syncStatus = '';
    syncAgain = false;
    setOwner(user || guest);
    if (user) requestSync();
  }
  async function requestSync() {
    const account = user;
    if (!account) return;
    if (syncJob) { syncAgain = true; return; }
    syncStatus = 'Syncing…';
    drawAccount();
    syncJob = WatchCloud.sync(account);
    try {
      await syncJob;
      if (account === user) syncStatus = 'Account · Synced';
    } catch {
      if (account === user) syncStatus = 'Account · Sync pending';
    } finally {
      syncJob = null;
      if (account === owner && historyOpen) await loadHistory();
      drawAccount();
      if (syncAgain) { syncAgain = false; requestSync(); }
    }
  }
  $('account-toggle').onclick = () => togglePanel('account', 'account-toggle', $('account').hidden);
  $('switch-space').onclick = () => setOwner(owner === guest && user ? user : guest);
  $('sync').onclick = () => requestSync();
  $('review-import').onclick = () => { show('transfer', true); show('review-import', false); };
  $('keep').onclick = () => {
    if (!user) return;
    skipImport.add(user);
    try { localStorage.setItem('pointwatch-keep-device:' + user, '1'); } catch {}
    show('transfer', false);
    updateAccount();
  };
  $('import').onclick = async () => {
    const account = user;
    if (!account || owner !== account) return;
    try {
      const keptActive = await store.importGuest(account);
      channel?.postMessage({ imported: true });
      if (user !== account) return;
      if (keptActive) notice('Both watches are active. Your local watch is still in local recordings.');
      await loadWatch();
      if (historyOpen) await loadHistory();
      updateAccount();
      requestSync();
    } catch { notice('Could not add these recordings. The originals are still on this device.'); }
  };
  if (channel) channel.onmessage = ({ data }) => {
    if (data.owner === owner || data.imported) { loadWatch(); if (historyOpen) loadHistory(); }
    updateAccount();
  };
  document.addEventListener('visibilitychange', () => {
    updateWallClock();
    tick();
    if (!document.hidden) { loadWatch(); if (owner !== guest) requestSync(); }
  });
  window.addEventListener('online', requestSync);
  updateWallClock();
  loadWatch();
  try {
    cloudAvailable = WatchCloud.connect(account => {
      try { if (account && localStorage.getItem('pointwatch-keep-device:' + account)) skipImport.add(account); } catch {}
      onAccount(account);
    });
  } catch { cloudAvailable = false; }
  drawAccount();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
})();
