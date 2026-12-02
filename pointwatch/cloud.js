'use strict';

const WatchCloud = (() => {
  let client;
  function connect(onAccount) {
    const config = window.TrackingAuthConfig;
    if (!config || !window.supabase) return false;
    client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: false }
    });
    client.auth.onAuthStateChange((event, session) => {
      // Supabase holds its Auth lock until this callback has returned.
      setTimeout(() => onAccount(session?.user.id || null), 0);
    });
    return true;
  }
  async function checked(request) {
    const { data, error } = await request;
    if (error) throw new Error(error.message);
    return data;
  }
  async function pages(query, receive) {
    const size = 200;
    for (let offset = 0; ; offset += size) {
      const rows = await checked(query().range(offset, offset + size - 1));
      await receive(rows);
      if (rows.length < size) return;
    }
  }
  const iso = ms => new Date(ms).toISOString();
  async function sync(owner) {
    for (const row of await WatchStore.history(owner)) {
      if (!row.pending) continue;
      await checked(client.rpc('pointwatch_archive', {
        p_owner: owner, p_id: row.id, p_start: iso(row.start), p_end: iso(row.end), p_duration: row.duration,
        p_points: row.points.map(p => ({ name: p.name, color: p.color, elapsed: p.elapsed, at: iso(p.at) }))
      }));
      await WatchStore.markSent(owner, row.id);
    }
    await pages(() => client.from('pointwatch_sessions').select('id,started_at,ended_at,duration_ms,point_count')
      .eq('user_id', owner).order('started_at', { ascending: false }).order('id'),
    rows => WatchStore.putRemote(owner, rows.map(r => ({
      id: r.id, start: Date.parse(r.started_at), end: Date.parse(r.ended_at),
      duration: r.duration_ms, count: r.point_count, points: r.point_count ? null : []
    }))));
  }
  async function points(owner, row) {
    if (row.points !== null) return row.points;
    const all = [];
    await pages(() => client.from('pointwatch_points').select('ordinal,name,color,elapsed_ms,marked_at')
      .eq('user_id', owner).eq('session_id', row.id).order('ordinal'), rows => {
      all.push(...rows.map(p => ({ number: p.ordinal, name: p.name, color: p.color, elapsed: p.elapsed_ms, at: Date.parse(p.marked_at) })));
    });
    if (all.length !== row.count) throw new Error('Incomplete point list.');
    await WatchStore.putRemote(owner, [{ ...row, points: all }]);
    return all;
  }
  return { connect, sync, points };
})();
