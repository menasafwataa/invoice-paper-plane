-- REPLACES withdrawn 150000: private rate-limited trim, verified owner receipts, and personal hide only. Review and test before deploy; no backfill.
-- Deploy with client support for the RPCs. Existing legacy read_by data is not proof for shared deletion.
-- Applies 90-day expiry on the next eligible notification insert, not on quiet companies with no new alerts.
begin;

create schema if not exists notification_private;
revoke all on schema notification_private from public, anon, authenticated;

create table notification_private.receipts (
  notification_id bigint not null references public.notifications(id) on delete cascade,
  user_id uuid not null,
  read_at timestamptz not null default statement_timestamp(),
  hidden_at timestamptz,
  primary key (notification_id, user_id)
);
create table notification_private.trim_gate (
  company_id uuid primary key references public.companies(id) on delete cascade,
  checked_at timestamptz not null
);
create index if not exists notifications_company_created_idx
  on public.notifications (company_id, created_at desc, id desc);
create index if not exists notifications_entity_kind_idx
  on public.notifications (entity_id, kind);

-- The client supplies only the notification ID. Identity, tenant and role come from the server.
create function public.mark_notification_read(p_id bigint)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_uid uuid := auth.uid(); v_co uuid := public.my_company_id();
begin
  if v_uid is null or v_co is null or coalesce(public.my_role(),'') not in ('owner','manager') then
    raise insufficient_privilege;
  end if;
  update public.notifications n
     set read_by = case when v_uid = any(n.read_by) then n.read_by else array_append(n.read_by, v_uid) end
   where n.id = p_id and n.company_id = v_co;
  if not found then return; end if;
  insert into notification_private.receipts(notification_id,user_id) values(p_id,v_uid)
  on conflict (notification_id,user_id) do nothing;
end $$;

-- Exact IDs form the preview. Client shows their count and passes back the same IDs on confirmation.
-- IDs are text in the preview so JSON/JavaScript cannot round a bigint ID.
create function public.preview_hide_read_notifications()
returns table(id text) language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select n.id::text from public.notifications n
  join notification_private.receipts r on r.notification_id = n.id and r.user_id = auth.uid()
  where n.company_id = public.my_company_id() and public.my_role() in ('owner','manager')
    and r.hidden_at is null
  order by n.created_at desc, n.id desc limit 500
$$;

create function public.hide_read_notifications(p_ids bigint[])
returns integer language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_uid uuid := auth.uid(); v_co uuid := public.my_company_id(); v_changed integer;
begin
  if v_uid is null or v_co is null or coalesce(public.my_role(),'') not in ('owner','manager') then
    raise insufficient_privilege;
  end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 500 then
    raise invalid_parameter_value;
  end if;
  update notification_private.receipts r set hidden_at = statement_timestamp()
   from public.notifications n
  where r.notification_id = n.id and n.company_id = v_co and r.user_id = v_uid
    and r.hidden_at is null and n.id = any(p_ids);
  get diagnostics v_changed = row_count;
  return v_changed;
end $$;

-- Replace the notifications query with this RPC for server mode; filter before LIMIT, not after.
create function public.visible_notifications()
returns setof public.notifications language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select n.* from public.notifications n
  where n.company_id = public.my_company_id() and public.my_role() in ('owner','manager')
    and not exists (select 1 from notification_private.receipts r
      where r.notification_id = n.id and r.user_id = auth.uid() and r.hidden_at is not null)
  order by n.created_at desc, n.id desc limit 100
$$;

revoke all on function public.mark_notification_read(bigint), public.preview_hide_read_notifications(),
  public.hide_read_notifications(bigint[]), public.visible_notifications() from public, anon, authenticated;
grant execute on function public.mark_notification_read(bigint), public.preview_hide_read_notifications(),
  public.hide_read_notifications(bigint[]), public.visible_notifications() to authenticated;

-- Do not prune during copying historical notifications back from a backup. A function-scoped
-- GUC is restored on exit. This signature must exist; missing restore_extra_v2 stops the migration.
alter function public.restore_extra_v2(jsonb) set app.restoring to 'on';

create function notification_private.trim_after_insert()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_now timestamptz := statement_timestamp();
begin
  if coalesce(current_setting('app.restoring',true),'') = 'on' then return new; end if;
  -- Normally stop at an indexed read. ON CONFLICT handles competing due inserts once per company.
  if exists (select 1 from notification_private.trim_gate g where g.company_id = new.company_id
       and g.checked_at > v_now - interval '1 day') then return new; end if;
  insert into notification_private.trim_gate as g(company_id,checked_at) values (new.company_id,v_now)
  on conflict (company_id) do update set checked_at = excluded.checked_at
    where g.checked_at <= v_now - interval '1 day';
  if not found then return new; end if;

  -- Keep 30 days for everything. Before 90 days, remove only outside the latest 200 and
  -- only for known owner alerts with a trusted receipt from that company's current owner.
  -- Unclassified alert kinds are conservatively retained until 90 days.
  with ranked as (
    select id, row_number() over(order by created_at desc,id desc) as rn
    from public.notifications where company_id = new.company_id
  ), candidates as (
    select n.id from public.notifications n join ranked x on x.id = n.id
    join public.companies c on c.id = n.company_id
    where n.company_id = new.company_id and n.created_at <= v_now - interval '30 days'
      and (n.created_at <= v_now - interval '90 days' or (
        x.rn > 200 and n.kind in ('large_invoice','high_discount','below_cost','credit_limit')
        and exists(select 1 from notification_private.receipts r
                   where r.notification_id = n.id and r.user_id = c.owner_id)))
    order by n.created_at,n.id limit 500
  ) delete from public.notifications n using candidates d
    where n.id = d.id and n.company_id = new.company_id;
  return new;
end $$;
revoke all on function notification_private.trim_after_insert() from public, anon, authenticated;
create trigger trim_notifications_after_insert after insert on public.notifications
  for each row execute function notification_private.trim_after_insert();
commit;

-- Once the new client is in use, remove old direct UPDATE access to notifications in a separate
-- compatibility migration; this file deliberately does not break legacy clients on deployment.
-- Receipt-backed hide and retention never trust read_by, including any pre-existing legacy data.
-- Confirm how long the archive should persist in existing backup files, which this does not touch.
