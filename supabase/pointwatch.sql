-- PointWatch 0.1.0: immutable sessions, local recording, owner-scoped cloud history.
create table public.pointwatch_sessions (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  started_at timestamptz not null,
  ended_at timestamptz not null check (ended_at >= started_at),
  duration_ms bigint not null check (duration_ms >= 0),
  point_count integer not null check (point_count >= 0),
  primary key (user_id, id)
);
create index pointwatch_history_order on public.pointwatch_sessions (user_id, started_at desc, id);
create table public.pointwatch_points (
  user_id uuid not null default auth.uid(),
  session_id uuid not null,
  ordinal integer not null check (ordinal > 0),
  name text not null check (char_length(name) between 1 and 160),
  color text not null check (color ~ '^#[a-fA-F0-9]{6}$'),
  elapsed_ms bigint not null check (elapsed_ms >= 0),
  marked_at timestamptz not null,
  primary key (user_id, session_id, ordinal),
  foreign key (user_id, session_id) references public.pointwatch_sessions(user_id,id) on delete cascade
);
alter table public.pointwatch_sessions enable row level security;
alter table public.pointwatch_points enable row level security;
revoke all on public.pointwatch_sessions, public.pointwatch_points from public, anon, authenticated;
grant select, insert on public.pointwatch_sessions, public.pointwatch_points to authenticated;
create policy pointwatch_sessions_read on public.pointwatch_sessions for select to authenticated using (user_id = (select auth.uid()));
create policy pointwatch_sessions_add on public.pointwatch_sessions for insert to authenticated with check (user_id = (select auth.uid()));
create policy pointwatch_points_read on public.pointwatch_points for select to authenticated using (user_id = (select auth.uid()));
create policy pointwatch_points_add on public.pointwatch_points for insert to authenticated with check (user_id = (select auth.uid()));

create function public.pointwatch_archive(
  p_owner uuid, p_id uuid, p_start timestamptz, p_end timestamptz, p_duration bigint, p_points jsonb
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null or p_owner is distinct from auth.uid() then
    raise exception 'Account changed' using errcode = '42501';
  end if;
  if p_points is null or jsonb_typeof(p_points) <> 'array' then
    raise exception 'Expected point list' using errcode = '22023';
  end if;
  insert into public.pointwatch_sessions(user_id,id,started_at,ended_at,duration_ms,point_count)
    values(p_owner,p_id,p_start,p_end,p_duration,jsonb_array_length(p_points))
    on conflict (user_id,id) do nothing;
  if not found then return; end if;
  insert into public.pointwatch_points(user_id,session_id,ordinal,name,color,elapsed_ms,marked_at)
    select p_owner,p_id,n,item->>'name',item->>'color',(item->>'elapsed')::bigint,(item->>'at')::timestamptz
    from jsonb_array_elements(p_points) with ordinality as points(item,n);
end;
$$;
revoke all on function public.pointwatch_archive(uuid,uuid,timestamptz,timestamptz,bigint,jsonb) from public, anon;
grant execute on function public.pointwatch_archive(uuid,uuid,timestamptz,timestamptz,bigint,jsonb) to authenticated;
