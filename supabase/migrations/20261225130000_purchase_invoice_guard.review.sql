-- REPLACES withdrawn 130000: additive purchase-only RLS; existing edit, supplier and tenant guards stay intact.
-- Apply after verifying the target schema and existing named policies. No data migration.
-- Restrictive policies add a requirement; they do not replace existing tenant, branch,
-- supplier, ownership, or invoice_edit_delete rules, or grant any new table access.
-- UPDATE checks both the old and resulting rows to cover invoice-type changes.

begin;
create policy "purchase invoice permission select" on public.invoices
  as restrictive for select to authenticated
  using (invoice_type not in ('purchase','purchase_return')
         or coalesce(public.can('purchase_invoices'), false));
create policy "purchase invoice permission insert" on public.invoices
  as restrictive for insert to authenticated
  with check (invoice_type not in ('purchase','purchase_return')
              or coalesce(public.can('purchase_invoices'), false));
create policy "purchase invoice permission update" on public.invoices
  as restrictive for update to authenticated
  using (invoice_type not in ('purchase','purchase_return')
         or coalesce(public.can('purchase_invoices'), false))
  with check (invoice_type not in ('purchase','purchase_return')
              or coalesce(public.can('purchase_invoices'), false));
create policy "purchase invoice permission delete" on public.invoices
  as restrictive for delete to authenticated
  using (invoice_type not in ('purchase','purchase_return')
         or coalesce(public.can('purchase_invoices'), false));
commit;

-- This covers RLS-bound invoice header queries only. Review invoice-line access and
-- any privileged RPCs separately before signing off. Keep ordinary sales available.
-- Rollback: drop only the four new policies, without changing the existing policies.
