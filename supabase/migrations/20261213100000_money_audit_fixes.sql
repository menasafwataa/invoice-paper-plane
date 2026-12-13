-- =====================================================================
-- مراجعة الأرقام (13 ديسمبر 2026): تلات حاجات في الداتابيز كانت بتغلّط حساب.
--
-- ١) حذف فاتورة عليها مرتجعات كان مسموح. الحماية اللي في 0011_delete_invoice_guard.sql اتشالت
--    لما دالة delete_invoice اتكتبت تاني في 20261209120000_sync_live_functions.sql: النسخة الحية
--    بقت تمسح الفاتورة وترجّع كل كمياتها للمخزن، والمرتجعات اللي عليها تفضل مطبَّقة — المخزن
--    بيزيد بالغلط، ورصيد العميل بيتغير بالمرتجع لوحده من غير الفاتورة الأصلية.
--    مثال: بيع ١٠ كراتين، اترجع منهم ١، وبعدين مسحت الفاتورة → المخزن +١٠ (المفروض ٠)
--    والعميل عليه ١ كرتونة مرتجع لوحده. الرقم ده ما يتصلحش لوحده بعد كده.
--
-- ٢) party_balances() كانت بتحط مرتجع البيع على المورد بدل العميل (نفس الغلطة اللي اتصلحت في
--    party_balances_full بس ما اتصلحتش هنا). التطبيق بيقرأ _full، لكن الفرع الاحتياطي (قاعدة
--    لسه ما فيهاش _full) كان بيرجّع رقم غلط: العميل من غير مرتجعاته، والمورد عليه مرتجعات بيع.
--
-- ٣) party_aging() كانت ما بتعملش صف خالص للطرف اللي رصيده سالب بسبب دفع زيادة: الفاتورة
--    المدفوعة أكتر من إجماليها ما بتدخلش لا ديون ولا دائن، فالطرف يختفي من الشاشة والعميل ليه
--    فلوس يبان كأنه مالوش حاجة. الحساب على الجهاز (agingBuckets في accounting.ts) بيعملها صح،
--    فالسيرفر والجهاز كانوا بيقولوا رقمين مختلفين لنفس العميل.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.
-- =====================================================================

-- ٠) جدول بلوكات أرقام الفواتير: الدوال الحية (reserve_invoice_numbers و _claim_device_number)
--    بتقرأ وتكتب فيه، وهو مش موجود في أي ملف في الريبو — اتعمل على القاعدة الحية بس. أي قاعدة
--    تتبني من الملفات كانت هتفشل في حجز الأرقام، فالفاتورة تاخد رقمها من السيرفر بدل رقم الجهاز
--    (والرقم المحفوظ على الموبايل يتغيّر). هنا بقى له تعريف مطابق للاستخدام.
create table if not exists public.invoice_number_blocks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  user_id uuid not null,
  first_seq integer not null,
  last_seq integer not null,
  created_at timestamptz not null default now()
);
create index if not exists invoice_number_blocks_member_idx
  on public.invoice_number_blocks (company_id, user_id, first_seq, last_seq);
alter table public.invoice_number_blocks enable row level security;
drop policy if exists invoice_number_blocks_mine on public.invoice_number_blocks;
create policy invoice_number_blocks_mine on public.invoice_number_blocks
  for select to authenticated
  using (company_id = public.my_company_id() and user_id = auth.uid());
grant select on public.invoice_number_blocks to authenticated;
grant all on public.invoice_number_blocks to service_role;

-- ١) حذف فاتورة عليها مرتجعات: مرفوض، امسح المرتجعات الأول.
CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_gone integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  -- مرتجع على الفاتورة: مسحها بيرجّع كل كمياتها للمخزن والمرتجعات تفضل مطبَّقة.
  IF EXISTS (SELECT 1 FROM public.invoices r WHERE r.ref_invoice_id = p_id AND r.company_id = cid) THEN
    RAISE EXCEPTION 'invoice has returns - delete its returns first';
  END IF;
  IF v_inv.stock_applied THEN
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  DELETE FROM public.invoices WHERE id = p_id AND company_id = cid;
  -- الحماية اللي كانت في 20261203240000_delete_invoice_fix.sql واتشالت في النسخة الحية:
  -- لو الـRLS منعت المسح (صف واحد اتمسح = صفر) الكميات كانت هترجع للمخزن والفاتورة تفضل مكانها.
  -- الرفع هنا بيرجّع الحركة كلها (الاستثناء بيلغي المعاملة).
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  IF v_gone = 0 THEN RAISE EXCEPTION 'delete refused'; END IF;
END;
$function$;

-- ٢) party_balances(): مرتجع البيع على العميل.
CREATE OR REPLACE FUNCTION public.party_balances()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH cid AS (SELECT public.my_company_id() AS id),
  deltas AS (
    -- مرتجع البيع بيخص العميل، مش المورد (زي party_balances_full).
    SELECT CASE WHEN i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return') THEN 'customer' ELSE 'supplier' END AS ptype,
           i.party_id AS pid,
           CASE
             WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
             WHEN i.invoice_type = 'sale_return' THEN -i.total
             WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
             WHEN i.invoice_type = 'purchase_return' THEN -i.total
             ELSE 0
           END AS delta
    FROM public.invoices i, cid
    WHERE i.company_id = cid.id
      AND i.party_id IS NOT NULL
      AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    UNION ALL
    SELECT p.party_type, p.party_id, p.balance_effect
    FROM public.payments p, cid
    WHERE p.company_id = cid.id AND p.party_id IS NOT NULL
  )
  SELECT d.ptype, d.pid, round(public.balance_after_vouchers(sum(d.delta)), 2)
  FROM deltas d
  GROUP BY d.ptype, d.pid;
$function$;

-- ٣) party_aging(): الفاتورة المدفوعة أكتر من إجماليها دائن للطرف، زي الحساب على الجهاز.
CREATE OR REPLACE FUNCTION public.party_aging()
returns table (
  party_type text,
  party_id uuid,
  d0_30 numeric,
  d31_60 numeric,
  d61_90 numeric,
  over90 numeric,
  owed numeric,
  credit numeric,
  oldest_days integer
)
language sql
security invoker
stable
set search_path = public
as $$
  with co as (select public.my_company_id() as id),
  raw_debts as (
    select 'customer'::text as ptype, c.id as pid, null::timestamptz as at,
           coalesce(c.opening_balance, 0)::numeric as amount
    from public.customers c, co
    where c.company_id = co.id and coalesce(c.opening_balance, 0) > 0
    union all
    select 'supplier', s.id, null, coalesce(s.opening_balance, 0)::numeric
    from public.suppliers s, co
    where s.company_id = co.id and coalesce(s.opening_balance, 0) > 0
    union all
    select case when i.invoice_type in ('credit_sale', 'cash_sale') then 'customer' else 'supplier' end,
           i.party_id, i.created_at,
           round(coalesce(i.total, 0) - coalesce(i.paid_amount, 0), 2)
    from public.invoices i, co
    where i.company_id = co.id
      and i.party_id is not null
      and i.invoice_type in ('credit_sale', 'cash_sale', 'purchase')
      and coalesce(i.total, 0) - coalesce(i.paid_amount, 0) > 0
    union all
    select p.party_type, p.party_id, p.created_at, p.balance_effect
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null and p.balance_effect > 0
  ),
  raw_credits as (
    select 'customer'::text as ptype, c.id as pid, -coalesce(c.opening_balance, 0)::numeric as amount
    from public.customers c, co
    where c.company_id = co.id and coalesce(c.opening_balance, 0) < 0
    union all
    select 'supplier', s.id, -coalesce(s.opening_balance, 0)::numeric
    from public.suppliers s, co
    where s.company_id = co.id and coalesce(s.opening_balance, 0) < 0
    union all
    select case when i.invoice_type = 'sale_return' then 'customer' else 'supplier' end,
           i.party_id, coalesce(i.total, 0)
    from public.invoices i, co
    where i.company_id = co.id and i.party_id is not null
      and i.invoice_type in ('sale_return', 'purchase_return')
    union all
    -- فاتورة اتدفع عليها أكتر من إجماليها: الزيادة دائن للطرف في يوم الفاتورة.
    select case when i.invoice_type in ('credit_sale', 'cash_sale') then 'customer' else 'supplier' end,
           i.party_id,
           -round(coalesce(i.total, 0) - coalesce(i.paid_amount, 0), 2)
    from public.invoices i, co
    where i.company_id = co.id
      and i.party_id is not null
      and i.invoice_type in ('credit_sale', 'cash_sale', 'purchase')
      and coalesce(i.total, 0) - coalesce(i.paid_amount, 0) < 0
    union all
    select p.party_type, p.party_id, -p.balance_effect
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null and p.balance_effect < 0
  ),
  credits as (
    select ptype, pid, sum(amount) as amount from raw_credits group by 1, 2
  ),
  ordered as (
    select d.ptype, d.pid, d.at, d.amount,
           coalesce(sum(d.amount) over (
             partition by d.ptype, d.pid
             order by d.at nulls first, d.amount
             rows between unbounded preceding and 1 preceding
           ), 0) as before_sum
    from raw_debts d
  ),
  settled as (
    select o.ptype, o.pid, o.at,
           greatest(o.amount - greatest(coalesce(c.amount, 0) - o.before_sum, 0), 0) as left_amount
    from ordered o
    left join credits c on c.ptype = o.ptype and c.pid = o.pid
  ),
  debts_by_party as (
    select ptype, pid, sum(amount) as amount from raw_debts group by 1, 2
  ),
  bucketed as (
    select s.ptype, s.pid, s.left_amount,
           case when s.at is null then 9999
                else greatest(floor(extract(epoch from (now() - s.at)) / 86400)::integer, 0)
           end as days
    from settled s
    where s.left_amount > 0
  ),
  parties as (
    select ptype, pid from debts_by_party
    union
    select ptype, pid from credits
  )
  select p.ptype,
         p.pid,
         round(coalesce(sum(b.left_amount) filter (where b.days <= 30), 0), 2),
         round(coalesce(sum(b.left_amount) filter (where b.days between 31 and 60), 0), 2),
         round(coalesce(sum(b.left_amount) filter (where b.days between 61 and 90), 0), 2),
         round(coalesce(sum(b.left_amount) filter (where b.days > 90), 0), 2),
         round(coalesce(sum(b.left_amount), 0), 2),
         round(greatest(coalesce(cr.amount, 0) - coalesce(db.amount, 0), 0), 2),
         coalesce(max(case when b.days = 9999 then 91 else b.days end), 0)
  from parties p
  left join bucketed b on b.ptype = p.ptype and b.pid = p.pid
  left join credits cr on cr.ptype = p.ptype and cr.pid = p.pid
  left join debts_by_party db on db.ptype = p.ptype and db.pid = p.pid
  group by p.ptype, p.pid, cr.amount, db.amount;
$$;

-- ٤) _claim_device_number: save_invoice_once بتناديها وهي SECURITY INVOKER، والملف اللي كتبها
--    عمل REVOKE من public وما عملش GRANT لـauthenticated — فأي فاتورة بترسل رقمها من الموبايل
--    (وكل فاتورة محفوظة أوفلاين بترسل رقم) كانت هتترفض بـpermission denied. الدالة نفسها بتتحقق
--    إن الرقم جوه بلوك المستخدم، فمفيش خطر في إن المسجل يدخلها.
grant execute on function public._claim_device_number(uuid, text) to authenticated;

revoke execute on function public.delete_invoice(uuid) from public, anon;
grant execute on function public.delete_invoice(uuid) to authenticated;
revoke execute on function public.party_balances() from public, anon;
grant execute on function public.party_balances() to authenticated;
revoke execute on function public.party_aging() from public, anon;
grant execute on function public.party_aging() to authenticated;
