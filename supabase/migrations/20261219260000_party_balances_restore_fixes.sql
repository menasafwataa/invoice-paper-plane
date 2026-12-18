-- **رجوع إصلاحين ضاعوا في `20261219200000_suppliers_owner_only`** (١٩ ديسمبر ٢٠٢٦).
--
-- الميجريشن بتاعت «الموردين للمالك بس» أعادت كتابة `party_balances()` من نسخة أقدم، فشالت تلات
-- حاجات كانوا اتصلحوا قبلها بساعة في `20261219190000_party_balances_company_wide`:
--   ١. `sale_return` رجع يتصنّف «مورد» — عميل عليه ١,٠٠٠ ومرتجع ٣٠٠: الكشف ٧٠٠ والدالة
--      ١,٠٠٠ + صف مورد وهمي −٣٠٠. (**أهمهم**: الرقم اللي بيتحسب في الأرصدة.)
--   ٢. `-coalesce(p.amount,0)` بدل `p.balance_effect` — مورد عليه شراء ٢,٠٠٠ وسند «تحصيل من
--      المورد» ١٠٠: الجهاز ٢,١٠٠ والدالة ١,٩٠٠.
--   ٣. `round(sum(...),2)` بدل `round(public.balance_after_vouchers(sum(...)),2)` — تصحيح إشارة
--      السندات (عهدة/سند) اللي اتعمل في `079f4f4`.
--
-- القاعدة اللي بنمشي عليها: **آخر نسخة من جسم الدالة هي اللي بتتحسب**. فالإصلاح هنا ميجريشن جديد
-- بياخد جسم `19190000` (اللي فيه التلاتة) ويزوّد عليه فلتر المالك من `200000` — مش تعديل للأقدم،
-- عشان أي قاعدة اتشغّلت خلاص تاخد التصحيح.
CREATE OR REPLACE FUNCTION public.party_balances()
RETURNS TABLE(party_type text, party_id uuid, balance numeric)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public'
AS $function$
  WITH cid AS (SELECT public.my_company_id() AS id),
  deltas AS (
    -- **مرتجع البيع على العميل مش على المورد**.
    SELECT CASE WHEN i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return') THEN 'customer' ELSE 'supplier' END AS ptype,
           i.party_id AS pid,
           CASE
             WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN coalesce(i.total, 0) - coalesce(i.paid_amount, 0)
             WHEN i.invoice_type = 'sale_return' THEN -coalesce(i.total, 0)
             WHEN i.invoice_type = 'purchase' THEN coalesce(i.total, 0) - coalesce(i.paid_amount, 0)
             WHEN i.invoice_type = 'purchase_return' THEN -coalesce(i.total, 0)
             ELSE 0
           END AS delta
    FROM public.invoices i, cid
    WHERE i.company_id = cid.id
      AND i.party_id IS NOT NULL
      AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    UNION ALL
    -- أثر السند الموقّع: سالب في اتجاه الطرف، موجب في العكس. `balance_effect` هو العمود اللي
    -- بيفرّق «تحصيل من المورد» عن «دفعة لمورد».
    SELECT p.party_type, p.party_id, coalesce(p.balance_effect, -coalesce(p.amount, 0))
    FROM public.payments p, cid
    WHERE p.company_id = cid.id AND p.party_id IS NOT NULL
  )
  SELECT d.ptype, d.pid, round(public.balance_after_vouchers(sum(d.delta)), 2)
  FROM deltas d
  -- **الدالة DEFINER** (قرار D1: رصيد العميل رصيد الشركة لكل الأعضاء)، فالفلتر ده هو اللي بيمنع
  -- رصيد المورد من غير المالك — الـRLS مش شغالة جوه DEFINER.
  WHERE d.ptype = 'customer' OR public.my_role() = 'owner'
  GROUP BY d.ptype, d.pid;
$function$;
REVOKE EXECUTE ON FUNCTION public.party_balances() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.party_balances() TO authenticated;

-- حارس: التلاتة رجعوا في الجسم اللي اتنفّذ.
DO $$
DECLARE v_src text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'party_balances';
  IF v_src IS NULL THEN RAISE EXCEPTION 'party_balances مش موجودة'; END IF;
  IF v_src NOT ILIKE '%sale_return%''customer''%' AND v_src NOT ILIKE '%''sale_return'') THEN ''customer''%' THEN
    RAISE EXCEPTION 'مرتجع البيع رجع يتصنّف مورد';
  END IF;
  IF v_src NOT ILIKE '%balance_effect%' THEN RAISE EXCEPTION 'أثر السند الموقّع ضاع'; END IF;
  IF v_src NOT ILIKE '%balance_after_vouchers%' THEN RAISE EXCEPTION 'تصحيح إشارة السندات ضاع'; END IF;
  IF v_src NOT ILIKE '%owner%' THEN RAISE EXCEPTION 'فلتر المالك ضاع'; END IF;
END $$;
