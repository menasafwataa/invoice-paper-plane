-- 20261225120000_credit_limit_and_alert_dedupe.sql
--
-- **تنبيه تجاوز حد الائتمان على السيرفر + تنبيه واحد لكل فاتورة** (٢٥ ديسمبر ٢٠٢٦).
--
-- ١) تجاوز حد الائتمان: كان على الجهاز بس (`new-invoice.tsx:3414,3676`) بـ`.catch(() => undefined)`
--    على نداء سيرفر مباشر — يعني **أوفلاين بيضيع في صمت**، والمدير ما بيعرفش أبدًا إن مندوب عدّى
--    حد عميل. دلوقتي بيتحسب وقت الكتابة جوه التريجر، في نفس معاملة الحفظ، على السيرفر.
--
-- ٢) «فاتورة كبيرة» و«خصم مرتفع»: التريجر `notify_invoice` شغال `AFTER INSERT OR UPDATE OF total,
--    discount` (20261201170000_batch7.sql:513)، و`update_invoice_v2` بتكتب `total` و`discount` في
--    كل تعديل (20261219480000:151). السطرين مالهمش `not EXISTS` — بخلاف `below_cost` — فكل تعديل
--    لفاتورة كبيرة بيضيف تنبيه جديد. دلوقتي التلاتة ليهم نفس الحارس.
--
-- قاعدة حد الائتمان (مطابقة للشاشة، `new-invoice.tsx:3056-3096`): بيع آجل بس (`credit_sale`)،
-- `limit > 0`، والزيادة لما `projected > limit + 0.004`. وصيغة الرصيد هي صيغة `customer_credit_status`
-- (20261210040000:214-240): افتتاحي + (بيع/آجل: total − paid_amount، مرتجع: −total) + payments.balance_effect،
-- وبعدها `balance_after_vouchers` وتقريب لقرشين. التريجر AFTER ⇒ الفاتورة الجديدة داخلة في الجمع
-- خلاص، فالرصيد المحسوب **هو** الرصيد المتوقّع بعد الفاتورة.
--
-- ROLLBACK: أعِد تعريف `_notify_on_invoice` من 20261219460000_below_cost_alert_on_server.sql كما هو،
-- وأعِد إنشاء التريجر `after insert or update of total, discount`.

create or replace function public._notify_on_invoice()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_over numeric; v_pct numeric;
  v_lines text;
  v_cur text;
  v_limit numeric; v_open numeric; v_proj numeric; v_name text;
begin
  -- استرجاع نسخة احتياطية: ما نولّدش تنبيهات عن فواتير قديمة (ولا جمع رصيد لكل صف)
  if coalesce(current_setting('app.restoring', true), '') = 'on' then return new; end if;

  select notify_invoice_over, notify_discount_pct into v_over, v_pct
    from public.companies where id = new.company_id;
  select coalesce(nullif(btrim(currency), ''), 'ج.م') into v_cur
    from public.company_settings where company_id = new.company_id;
  v_cur := coalesce(v_cur, 'ج.م');

  -- ١) فاتورة كبيرة: تنبيه واحد لكل فاتورة
  if new.invoice_type in ('cash_sale','credit_sale')
     and coalesce(v_over, 5000) > 0 and new.total >= coalesce(v_over, 5000)
     and not exists (select 1 from public.notifications n
                      where n.entity_id = new.id and n.kind = 'large_invoice') then
    insert into public.notifications (company_id, kind, message, actor, entity_id)
    values (new.company_id, 'large_invoice',
            'فاتورة كبيرة: ' || coalesce(new.number, '') || ' بقيمة ' || round(new.total, 2) || ' ' || v_cur,
            new.created_by, new.id);
  end if;

  -- ٢) خصم مرتفع: تنبيه واحد لكل فاتورة
  if new.subtotal > 0 and coalesce(v_pct, 3) > 0
     and new.discount / new.subtotal * 100 >= coalesce(v_pct, 3)
     and not exists (select 1 from public.notifications n
                      where n.entity_id = new.id and n.kind = 'high_discount') then
    insert into public.notifications (company_id, kind, message, actor, entity_id)
    values (new.company_id, 'high_discount',
            'خصم مرتفع (' || round(new.discount / new.subtotal * 100, 1) || '%) على فاتورة ' || coalesce(new.number, ''),
            new.created_by, new.id);
  end if;

  -- ٣) بيع بأقل من التكلفة: زي ما هو بالحرف (20261219460000:46-63)
  if new.invoice_type in ('cash_sale','credit_sale') then
    if not exists (select 1 from public.notifications n
                    where n.entity_id = new.id and n.kind = 'below_cost') then
      select string_agg(
               'بيع بأقل من التكلفة: ' || it.product_name ||
               ' — البيع ' || round(it.price, 2) || ' والشراء ' || round(it.unit_cost, 2) ||
               ' (فرق ' || round(it.unit_cost - it.price, 2) || ')',
               ' • ' order by it.id)
        into v_lines
        from public.invoice_items it
       where it.invoice_id = new.id
         and coalesce(it.unit_cost, 0) > 0
         and coalesce(it.price, 0) < it.unit_cost;
      if v_lines is not null then
        insert into public.notifications (company_id, kind, message, actor, entity_id)
        values (new.company_id, 'below_cost',
                v_lines
                || case when new.number is not null then ' • فاتورة ' || new.number else '' end
                || case when new.party_name is not null then ' • العميل: ' || new.party_name else '' end,
                new.created_by, new.id);
      end if;
    end if;
  end if;

  -- ٤) تجاوز حد الائتمان: على السيرفر، مش على الجهاز
  if new.invoice_type = 'credit_sale' and new.party_id is not null then
    select c.credit_limit, c.opening_balance, c.name into v_limit, v_open, v_name
      from public.customers c
     where c.id = new.party_id and c.company_id = new.company_id;
    if coalesce(v_limit, 0) > 0 then
      select round(public.balance_after_vouchers(
               coalesce(v_open, 0)
               + coalesce((select sum(case
                     when i.invoice_type in ('credit_sale','cash_sale') then i.total - i.paid_amount
                     when i.invoice_type = 'sale_return' then -i.total
                     else 0 end)
                   from public.invoices i
                  where i.company_id = new.company_id and i.party_id = new.party_id), 0)
               + coalesce((select sum(p.balance_effect) from public.payments p
                            where p.company_id = new.company_id and p.party_type = 'customer'
                              and p.party_id = new.party_id), 0)
             ), 2) into v_proj;
      if v_proj > v_limit + 0.004
         and not exists (select 1 from public.notifications n
                          where n.entity_id = new.id and n.kind = 'credit_limit') then
        insert into public.notifications (company_id, kind, message, actor, entity_id)
        values (new.company_id, 'credit_limit',
                'تجاوز حد الائتمان: ' || coalesce(v_name, new.party_name, '') ||
                ' — رصيده ' || round(v_proj, 2) || ' ' || v_cur ||
                ' (الحد ' || round(v_limit, 2) || ' ' || v_cur || ')' ||
                case when new.number is not null then ' • فاتورة ' || new.number else '' end,
                new.created_by, new.id);
      end if;
    end if;
  end if;

  return new;
end $$;

drop trigger if exists notify_invoice on public.invoices;
create trigger notify_invoice
  after insert or update of total, discount, paid_amount, party_id, invoice_type
  on public.invoices for each row execute function public._notify_on_invoice();

-- حارس: التلاتة لازم يكون فيهم not exists، والعلامة والائتمان موجودين — وإلا الميجريشن بيفشل
do $$
declare
  v_src text;
  v_guards integer;
begin
  select pg_get_functiondef(p.oid) into v_src from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_notify_on_invoice'
   order by p.oid desc limit 1;
  if v_src is null then raise exception '_notify_on_invoice مش موجودة'; end if;
  if v_src not ilike '%credit_limit%' then raise exception 'تنبيه حد الائتمان مش في التريجر'; end if;
  if v_src not ilike '%app.restoring%' then
    raise exception 'التريجر مش بيسأل عن app.restoring — شغّل 20261225110000 الأول';
  end if;
  v_guards := (length(v_src) - length(replace(v_src, 'not exists', ''))) / 10;
  if v_guards < 3 then
    raise exception 'ناقص not exists: في التريجر % بس من ٣', v_guards;
  end if;
end $$;
