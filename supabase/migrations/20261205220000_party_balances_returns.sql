-- أرصدة الحسابات على السيرفر: نسخة كاملة بتخصم مرتجعات البيع والمشتريات وبتقرأ paid_amount الفاضي كصفر.
-- المشكلة اللي الملف ده بيقفلها: الدالة القديمة كانت بتحسب فاتورة البيع والسندات بس، فعميل عنده
-- فاتورة 85 ومرتجع 25 كان بيظهر في قايمة العملاء 85 وفي كشف حسابه 60.

CREATE OR REPLACE FUNCTION public.party_balances()
RETURNS TABLE (party_type text, party_id uuid, balance numeric)
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public
AS $$
  WITH cid AS (SELECT public.my_company_id() AS id),
  deltas AS (
    SELECT CASE WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN 'customer' ELSE 'supplier' END AS ptype,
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
    SELECT p.party_type, p.party_id, -coalesce(p.amount, 0)
    FROM public.payments p, cid
    WHERE p.company_id = cid.id AND p.party_id IS NOT NULL
  )
  SELECT d.ptype, d.pid, round(sum(d.delta), 2)
  FROM deltas d
  GROUP BY d.ptype, d.pid;
$$;

REVOKE EXECUTE ON FUNCTION public.party_balances() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.party_balances() TO authenticated;
