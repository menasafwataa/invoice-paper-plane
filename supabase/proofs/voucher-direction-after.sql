-- Snapshot for the voucher-direction migration: AFTER.
--
-- Read-only. Nothing here writes. Run it on the live database before the migration, save the output,
-- run the AFTER file once the migration is applied, and diff the two files. Every line must match.
--
-- The payments term here is the new one: the generated column carries the sign. Every row that
-- existed before the migration holds its party type's normal direction, so it still subtracts.

with party as (
  select party_type, party_id, round(sum(delta), 2) as balance
  from (
    select case
             when invoice_type in ('credit_sale', 'cash_sale', 'sale_return') then 'customer'
             else 'supplier'
           end as party_type,
           party_id,
           case
             when invoice_type in ('credit_sale', 'cash_sale') then total - paid_amount
             when invoice_type = 'sale_return' then -total
             when invoice_type = 'purchase' then total - paid_amount
             when invoice_type = 'purchase_return' then -total
             else 0
           end as delta
    from public.invoices
    where party_id is not null
      and invoice_type in ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    union all
    select p.party_type, p.party_id, p.balance_effect
    from public.payments p
    where p.party_id is not null
  ) d
  group by 1, 2
)
select 'grand' as section, 'payments_count' as key, count(*)::text as value from public.payments
union all
select 'grand', 'payments_sum', round(coalesce(sum(amount), 0), 2)::text from public.payments
union all
select 'grand', 'invoices_count', count(*)::text from public.invoices
union all
select 'grand', 'invoices_sum', round(coalesce(sum(total), 0), 2)::text from public.invoices
union all
select 'grand', 'invoices_paid_sum', round(coalesce(sum(paid_amount), 0), 2)::text from public.invoices
union all
select 'grand', 'parties_count', count(*)::text from party
union all
select 'grand', 'parties_with_nonzero_balance', count(*)::text from party where balance <> 0
union all
select 'grand', 'sum_of_all_balances', round(coalesce(sum(balance), 0), 2)::text from party
union all
select 'payments_by_type', party_type, round(sum(amount), 2)::text from public.payments group by 2
union all
select 'payments_count_by_type', party_type, count(*)::text from public.payments group by 2
union all
select 'invoices_by_type', invoice_type, round(sum(total), 2)::text from public.invoices group by 2
union all
select 'invoices_paid_by_type', invoice_type, round(sum(paid_amount), 2)::text from public.invoices group by 2
union all
select 'party_balance', party_type || ':' || party_id, balance::text from party
order by 1, 2;
