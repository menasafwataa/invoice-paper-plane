-- =====================================================================
-- المرتجع: كاش ولا إشعار دائن
--
-- المشكلة: member_cash بتخصم قيمة كل مرتجع من خزنة المندوب. على فاتورة آجل مدفوعة جزئيًا،
-- المرتجع بيخصم من رصيد العميل كمان، فالفلوس بتتخصم مرتين (الخزنة تنقص، والدين ينقص).
-- مثال: آجل ١٠٠٠ مدفوع ٣٠٠، مرتجع ٢٠٠ → الخزنة ١٠٠ والدين ٥٠٠، والبضاعة اللي معاه ٨٠٠.
--
-- الحل: عمود refund_kind بيقول المرتجع رجّع كاش ولا إشعار دائن.
--   • إشعار دائن: الدين ينقص، والخزنة ما تتلمسش.
--   • إرجاع كاش: الدين ينقص (المرتجع) وترجعله دفعة سالبة بقيمته، فالخزنة تنقص والدين يفضل زي ما هو.
-- المرتجعات القديمة (refund_kind فاضي) بتفضل بنفس حسابها القديم بالحرف — مفيش رقم قديم بيتغير.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني. الرجوع في آخر الملف.
-- =====================================================================

-- ١) العمود
alter table public.invoices add column if not exists refund_kind text;
-- الكاش اللي اترد فعلاً على المرتجع ده (بيتحسب مرة واحدة، واللي بعده بياخد الباقي)
alter table public.invoices add column if not exists refund_cash numeric;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_refund_kind_check') then
    alter table public.invoices
      add constraint invoices_refund_kind_check
      check (refund_kind is null or refund_kind in ('cash', 'account'));
  end if;
end $$;

comment on column public.invoices.refund_kind is
  'للمرتجعات بس: cash = رجع كاش للعميل، account = إشعار دائن على حسابه، null = مرتجع قديم أو فاتورة عادية';

create index if not exists invoices_sale_return_idx
  on public.invoices (company_id, refund_kind)
  where invoice_type = 'sale_return';

-- ٢) دالة كاش المندوب: المرتجع الجديد ما يلمسش الخزنة هنا، والقديم زي ما هو
create or replace function public.member_cash(p_day date default null)
returns table (
  member_id uuid,
  cash_sales numeric,
  collected numeric,
  spent numeric,
  handed numeric
)
language sql
security invoker
stable
set search_path = public
as $$
  with co as (select public.my_company_id() as id),
  -- كل أعضاء الشركة، حتى اللي ملهوش حركة: صف بصفر أوضح من صف ناقص.
  members as (
    select cm.user_id
    from public.company_members cm, co
    where cm.company_id = co.id
  ),
  inv as (
    select i.created_by as uid,
           sum(case
                 when i.invoice_type in ('cash_sale', 'credit_sale') then coalesce(i.paid_amount, 0)
                 when i.invoice_type = 'sale_return' and i.refund_kind is null then -coalesce(i.total, 0)
                 when i.invoice_type = 'sale_return' then 0
                 else 0
               end) as amount
    from public.invoices i, co
    where i.company_id = co.id
      and i.created_by is not null
      and (p_day is null or (i.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  ),
  pay as (
    select p.created_by as uid, sum(coalesce(p.amount, 0)) as amount
    from public.payments p, co
    where p.company_id = co.id
      and p.party_type = 'customer'
      and p.created_by is not null
      and (p_day is null or (p.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  ),
  exp as (
    select e.created_by as uid, sum(coalesce(e.amount, 0)) as amount
    from public.expenses e, co
    where e.company_id = co.id
      and e.created_by is not null
      and (p_day is null or (e.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  ),
  adv as (
    select a.member_id as uid,
           sum(case when a.kind = 'give' then coalesce(a.amount, 0) else -coalesce(a.amount, 0) end) as amount
    from public.rep_advances a, co
    where a.company_id = co.id
      and (p_day is null or (a.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  )
  select m.user_id,
         round(coalesce(inv.amount, 0), 2),
         round(coalesce(pay.amount, 0), 2),
         round(coalesce(exp.amount, 0), 2),
         round(coalesce(adv.amount, 0), 2)
  from members m
  left join inv on inv.uid = m.user_id
  left join pay on pay.uid = m.user_id
  left join exp on exp.uid = m.user_id
  left join adv on adv.uid = m.user_id;
$$;
revoke execute on function public.member_cash(date) from public, anon;
grant execute on function public.member_cash(date) to authenticated;

-- ٣) حفظ الفاتورة: بيكتب refund_kind، ولو كاش بيسجل الدفعة السالبة في نفس الحفظ
CREATE OR REPLACE FUNCTION public.save_invoice_once(p_client_id text, p_invoice jsonb, p_items jsonb, p_payment jsonb DEFAULT NULL::jsonb)
 RETURNS invoices
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_id uuid;
  v_inv public.invoices;
  v_paid_left numeric;
  v_refund numeric;
  v_kind text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_client_id IS NULL OR btrim(p_client_id) = '' THEN
    v_inv := public.save_invoice(p_invoice, p_items);
    IF NULLIF(btrim(coalesce(p_invoice->>'number', '')), '') IS NOT NULL THEN
      PERFORM public._claim_device_number(v_inv.id, btrim(p_invoice->>'number'));
      SELECT * INTO v_inv FROM public.invoices WHERE id = v_inv.id;
    END IF;
    RETURN v_inv;
  END IF;

  INSERT INTO public.invoice_saves (company_id, client_id, created_by)
  VALUES (cid, p_client_id, uid)
  ON CONFLICT (company_id, client_id) DO NOTHING
  RETURNING invoice_id INTO v_id;

  IF NOT FOUND THEN
    SELECT i.* INTO v_inv
    FROM public.invoices i
    JOIN public.invoice_saves s ON s.invoice_id = i.id
    WHERE s.company_id = cid AND s.client_id = p_client_id;
    IF FOUND THEN RETURN v_inv; END IF;
    IF EXISTS (SELECT 1 FROM public.invoice_saves s
               WHERE s.company_id = cid AND s.client_id = p_client_id
                 AND s.invoice_id IS NOT NULL) THEN
      RAISE EXCEPTION 'INVOICE_DELETED: %', p_client_id USING ERRCODE = 'IN001';
    END IF;
    UPDATE public.invoice_saves SET created_by = uid, created_at = now()
    WHERE company_id = cid AND client_id = p_client_id;
  END IF;

  v_inv := public.save_invoice(p_invoice, p_items);
  IF NULLIF(btrim(coalesce(p_invoice->>'number', '')), '') IS NOT NULL THEN
    PERFORM public._claim_device_number(v_inv.id, btrim(p_invoice->>'number'));
    SELECT * INTO v_inv FROM public.invoices WHERE id = v_inv.id;
  END IF;
  UPDATE public.invoice_saves SET invoice_id = v_inv.id WHERE company_id = cid AND client_id = p_client_id;

  IF p_payment IS NOT NULL AND jsonb_typeof(p_payment) = 'object' THEN
    INSERT INTO public.payments (user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, method, reference)
    VALUES (uid, cid, uid,
      CASE WHEN p_payment->>'party_type' IN ('customer','supplier') THEN p_payment->>'party_type' ELSE 'customer' END,
      NULLIF(p_payment->>'party_id','')::uuid,
      NULLIF(btrim(coalesce(p_payment->>'party_name','')), ''),
      coalesce((p_payment->>'amount')::numeric, 0),
      p_payment->>'notes', p_payment->>'method', p_payment->>'reference');
  END IF;


  -- المرتجع: الكاش اللي رجع للعميل (أو من المورد) بيتسجل حركة في payments،
  -- والخزنة/الحساب بيتحركوا من السطر ده وحده. الحد: اللي اتدفع فعلاً في الفاتورة الأصلية
  -- ناقص أي كاش اترد قبل كده عليها (متسجل في refund_cash على المرتجعات السابقة).
  IF v_inv.invoice_type IN ('sale_return', 'purchase_return') THEN
    v_kind := nullif(btrim(coalesce(p_invoice->>'refund_kind', '')), '');
    IF v_kind = 'cash' AND v_inv.ref_invoice_id IS NOT NULL THEN
      SELECT round(coalesce(s.paid_amount, 0) - coalesce((
               SELECT sum(coalesce(r.refund_cash, 0)) FROM public.invoices r
               WHERE r.company_id = cid AND r.ref_invoice_id = s.id
                 AND r.invoice_type = v_inv.invoice_type
             ), 0), 2)
        INTO v_paid_left
        FROM public.invoices s WHERE s.id = v_inv.ref_invoice_id;
      v_refund := round(least(coalesce(v_inv.total, 0), greatest(coalesce(v_paid_left, 0), 0)), 2);
      IF v_refund > 0 THEN
        IF v_inv.invoice_type = 'sale_return' THEN
          -- فلوس خرجت من الخزنة للعميل: دفعة سالبة على حسابه.
          INSERT INTO public.payments (user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, method)
          VALUES (uid, cid, uid, 'customer', v_inv.party_id, v_inv.party_name, -v_refund,
                  'إرجاع كاش مرتجع ' || coalesce(v_inv.number, ''), 'cash');
        ELSE
          -- فلوس دخلت الخزنة من المورد: دفعة بالموجب في الاتجاه المعاكس.
          INSERT INTO public.payments (user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, method, direction)
          VALUES (uid, cid, uid, 'supplier', v_inv.party_id, v_inv.party_name, v_refund,
                  'إرجاع كاش مرتجع شراء ' || coalesce(v_inv.number, ''), 'cash', 'in');
        END IF;
      END IF;
      UPDATE public.invoices SET refund_kind = 'cash', refund_cash = v_refund WHERE id = v_inv.id;
    ELSIF v_kind = 'account' THEN
      -- «إشعار دائن» بيقولها العميل صراحةً.
      UPDATE public.invoices SET refund_kind = 'account' WHERE id = v_inv.id;
    END IF;
    -- المفتاح غايب (نسخة قديمة من التطبيق): مفيش UPDATE خالص، فالمرتجع يفضل refund_kind فاضي
    -- وmember_cash تعامله بالطريقة القديمة بالحرف — خزنة تنقص ورصيد ينقص. لو ختمناه 'account'
    -- هنا، الخزنة ما كانتش هتنقص والفلوس اللي خرجت مش هتبان.
  END IF;

  RETURN v_inv;
END;
$function$;
grant execute on function public.save_invoice_once(text, jsonb, jsonb, jsonb) to authenticated;

-- =====================================================================
-- الرجوع لو حصلت مشكلة
--   ١) رجّع دالة كاش المندوب من 20261206190000_member_cash.sql
--   ٢) رجّع save_invoice_once من 20261209120000_sync_live_functions.sql
--   ٣) drop index if exists public.invoices_sale_return_idx;
--      alter table public.invoices drop constraint if exists invoices_refund_kind_check;
--      alter table public.invoices drop column if exists refund_cash;
--      alter table public.invoices drop column if exists refund_kind;
--   البيانات اللي اتكتبت في العمود بتضيع، لكن الأرقام ترجع لطريقة حسابها القديمة.
--   الدفعات السالبة اللي اتسجلت للمرتجعات الكاش تفضل في payments — امسحها لو رجعت:
--      delete from public.payments where notes like 'إرجاع كاش مرتجع%';
-- =====================================================================
