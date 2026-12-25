-- Review draft: keeps existing RLS policies; adds restrictive checks and masks product cost without dropping product rows.
-- No backfill or production execution. Verify the live grants and exercise each scoped path before release.
begin;

-- Cost: preserve the existing view's exact column list and types; do not expand p.* again.
-- Prior view denied all rows to reps. New view keeps the same tenant filter, keeps ordinary
-- rows available, and returns cost_price = NULL unless both keys are granted. NULL is not zero.
-- If the base table can still expose cost through an inherited/table-level SELECT, stop here.
do $$
declare
  v_role text;
  v_projection text;
begin
  foreach v_role in array array['anon','authenticated'] loop
    if has_column_privilege(v_role, 'public.products', 'cost_price', 'SELECT') then
      raise exception 'Unsafe products.cost_price privilege for %; audit table and inherited grants before deployment', v_role;
    end if;
  end loop;
  select string_agg(
    case when a.attname = 'cost_price' then format(
      '(case when public.can(''purchase_cost'') and public.can(''profits'') then p.%1$I else null end)::%2$s as %1$I',
      a.attname, format_type(a.atttypid,a.atttypmod))
    else format('p.%I',a.attname) end, ', ' order by a.attnum)
  into v_projection from pg_attribute a
  where a.attrelid = 'public.products_with_cost'::regclass and a.attnum > 0 and not a.attisdropped;
  if v_projection is null or not exists (select 1 from pg_attribute a
    where a.attrelid = 'public.products_with_cost'::regclass and a.attname = 'cost_price' and not a.attisdropped) then
    raise exception 'Expected products_with_cost projection not found';
  end if;
  execute format('create or replace view public.products_with_cost with (security_invoker = false) as
    select %s from public.products p where p.company_id = public.my_company_id()
    and public.my_role() in (''owner'',''manager'',''rep'')', v_projection);
end $$;
revoke all on public.products_with_cost from public, anon;
comment on view public.products_with_cost is
  'Catalog rows in the active company; cost_price requires both purchase_cost and profits. NULL means cost was not returned, not zero.';

-- Price-list reads stay available for calculating sale prices; enforce the key on maintenance only.
create policy "price lists maintenance permission insert" on public.price_lists
  as restrictive for insert to authenticated with check (coalesce(public.can('price_lists'),false));
create policy "price lists maintenance permission update" on public.price_lists
  as restrictive for update to authenticated using (coalesce(public.can('price_lists'),false))
  with check (coalesce(public.can('price_lists'),false));
create policy "price lists maintenance permission delete" on public.price_lists
  as restrictive for delete to authenticated using (coalesce(public.can('price_lists'),false));
create policy "price list prices maintenance permission insert" on public.price_list_prices
  as restrictive for insert to authenticated with check (coalesce(public.can('price_lists'),false));
create policy "price list prices maintenance permission update" on public.price_list_prices
  as restrictive for update to authenticated using (coalesce(public.can('price_lists'),false))
  with check (coalesce(public.can('price_lists'),false));
create policy "price list prices maintenance permission delete" on public.price_list_prices
  as restrictive for delete to authenticated using (coalesce(public.can('price_lists'),false));

-- Keep the existing own/admin/branch visibility rules. The new rule cannot grant a new operation.
create policy "customer visits permission" on public.customer_visits
  as restrictive for all to authenticated using (coalesce(public.can('visits'),false))
  with check (coalesce(public.can('visits'),false));

-- The key resolves against the active company; never borrow that company's grant for another one.
-- Company settings remain readable by existing callers such as currency and pricing.
create policy "company settings permission insert" on public.company_settings
  as restrictive for insert to authenticated
  with check (company_id = public.my_company_id() and coalesce(public.can('settings'),false));
create policy "company settings permission update" on public.company_settings
  as restrictive for update to authenticated
  using (company_id = public.my_company_id() and coalesce(public.can('settings'),false))
  with check (company_id = public.my_company_id() and coalesce(public.can('settings'),false));
create policy "company record settings permission update" on public.companies
  as restrictive for update to authenticated
  using (id = public.my_company_id() and coalesce(public.can('settings'),false))
  with check (id = public.my_company_id() and coalesce(public.can('settings'),false));

-- Existing owner-only administration stays in force. This changes DEFAULT only, not explicit rows.
-- Mirror it in permissionDefault on the client. An explicit users=true still cannot grant owner-only
-- operations; remove that ineffective control from the manager UI rather than suggesting it can.
create or replace function public.permission_default(p_role text,p_key text)
returns boolean language sql immutable set search_path = public as $$
  select case
    when p_role = 'owner' then true
    when p_role = 'manager' and p_key = 'users' then false
    when p_role = 'rep' and p_key in ('suppliers','purchase_cost','purchase_invoices','other_reps_invoices') then false
    else true end
$$;

comment on function public.permission_keys() is
  'reports controls navigation and the reports screen, not access to the source data on other screens. Cost requires purchase_cost and profits. Requesting activation for oneself is distinct from managing activation requests.';

commit;

-- Integration checks: a rep sees the catalog with both keys on, either off, and both off;
-- only the first case returns cost. In the client treat NULL as unavailable, revalidate product
-- data on permission changes, and strip stale cached costs whenever either key is denied or unknown.
-- Check that non-admins still cannot maintain price lists when the key is enabled; invoice pricing
-- can still read list prices. A denied optional visit write must not fail an invoice save.
-- This file does not claim to cover existing privileged RPCs or other cost sources (invoice lines,
-- backup exports). Test those separately. Do not bypass the privilege assertion to force deployment.
