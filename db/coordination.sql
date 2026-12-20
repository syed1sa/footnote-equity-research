-- Run as the database owner on a dedicated Supabase project.
-- No browser role has access to the stored credential digest.
begin;
create schema if not exists footnote_private;
revoke all on schema footnote_private from public, anon, authenticated;
grant usage on schema footnote_private to anon;

create table if not exists footnote_private.access (
  singleton boolean primary key default true check(singleton),
  digest bytea not null
);
create table if not exists footnote_private.state (
  k text primary key,
  v text not null,
  expires timestamptz not null
);
create index if not exists state_expiry on footnote_private.state (expires);
alter table footnote_private.access enable row level security;
drop policy if exists deny_direct_access on footnote_private.access;
create policy deny_direct_access on footnote_private.access for all
  using (false) with check (false);
alter table footnote_private.state enable row level security;
revoke all on all tables in schema footnote_private from public, anon, authenticated;

-- This one private function can read the digest. Only server calls with
-- the dedicated random token and the publishable project key may pass.
create or replace function footnote_private.permitted()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is null and exists (
    select 1 from footnote_private.access
    where digest = sha256(convert_to(
      current_setting('request.headers',true)::jsonb ->> 'x-footnote-token', 'UTF8'))
  )
$$;
revoke all on function footnote_private.permitted() from public, anon, authenticated;
grant execute on function footnote_private.permitted() to anon;
grant select, insert, update, delete on footnote_private.state to anon;
drop policy if exists server_only on footnote_private.state;
create policy server_only on footnote_private.state for all to anon
  using ((select footnote_private.permitted()))
  with check ((select footnote_private.permitted()));

-- Keep the API a small set of fixed operations. A conflicting INSERT takes
-- a row lock and rechecks expiration and allowance against the latest value.
create or replace function public.footnote_coordinate(
  op text, bucket text, payload text default null, lifetime bigint default null,
  amount bigint default null, ceiling_value bigint default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  result text;
  duration interval;
begin
  if not footnote_private.permitted() then
    raise insufficient_privilege using message = 'Server authorization required';
  end if;
  if bucket is null or bucket not like 'footnote:%' or length(bucket)>256 then
    raise invalid_parameter_value;
  end if;
  if op = 'read' then
    select v into result from footnote_private.state where k=bucket and expires>clock_timestamp();
    return jsonb_build_object('value',result);
  elsif op in ('delete','release') then
    delete from footnote_private.state where k=bucket and (op='delete' or v=payload);
    return jsonb_build_object('value',found);
  elsif lifetime is null or lifetime < 1 or lifetime > 172800000 then
    raise invalid_parameter_value;
  end if;
  duration := lifetime * interval '1 millisecond';

  -- Sweep expired entries in small batches without blocking active requests.
  delete from footnote_private.state where k in (
    select k from footnote_private.state where expires <= statement_timestamp()
    order by expires limit 24 for update skip locked
  );

  if op = 'reserve' then
    if amount is null or ceiling_value is null or amount<1 or amount>ceiling_value then
      return jsonb_build_object('value',false);
    end if;
    insert into footnote_private.state as s (k,v,expires)
      values (bucket,amount::text,clock_timestamp()+duration)
      on conflict(k) do update set
        v = (case when s.expires<=statement_timestamp() then amount else s.v::bigint+amount end)::text,
        expires = case when s.expires<=statement_timestamp() then clock_timestamp()+duration else s.expires end
      where s.expires<=statement_timestamp() or s.v::bigint+amount<=ceiling_value;
    return jsonb_build_object('value',found);
  elsif op in ('write','acquire') and payload is not null and octet_length(payload)<=4000000 then
    -- Bound only provider data. Never evict sessions, leases, or counters.
    if op='write' and bucket like 'footnote:data:%' then
      perform pg_advisory_xact_lock(763412);
      if (select coalesce(sum(pg_column_size(v)),0) from footnote_private.state
          where k like 'footnote:data:%' and k not like '%:lock') + octet_length(payload) > 100000000 then
        return jsonb_build_object('value',false);
      end if;
    end if;
    insert into footnote_private.state as s (k,v,expires)
      values (bucket,payload,clock_timestamp()+duration)
      on conflict(k) do update set v=excluded.v,expires=excluded.expires
      where op='write' or s.expires<=statement_timestamp();
    return jsonb_build_object('value',found);
  else
    raise invalid_parameter_value;
  end if;
end
$$;
revoke all on function public.footnote_coordinate(text,text,text,bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function public.footnote_coordinate(text,text,text,bigint,bigint,bigint) to anon;
notify pgrst, 'reload schema';
commit;
