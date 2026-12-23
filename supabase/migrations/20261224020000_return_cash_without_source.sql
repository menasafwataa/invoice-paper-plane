-- **مرتجع كاش من غير فاتورة أصل: الخزنة تتحرك** (٢٤ ديسمبر ٢٠٢٦، ٣٤٥).
--
-- `save_invoice_once` كان بيقفل حركة الكاش كلها ورا شرط `v_kind = 'cash' AND v_inv.ref_invoice_id
-- IS NOT NULL`. يعني مرتجع بيع كاش مش مربوط بفاتورة أصل: مفيش سند صرف بيتكتب (الخزنة ٠) ورصيد
-- العميل بيتخصم — فلوس اختفت من غير أثر.
--
-- الإصلاح: الشرط بقى «كاش» بس. السقف (`paid_left`) بيتحسب من الفاتورة الأصلية لو موجودة، ولو مش
-- موجودة السقف هو إجمالي المرتجع. **تعريف دالة بس** — مفيش أي صف بيتعدّل.
--
-- التحقق بعد التطبيق (مرتجع بيع كاش ٢٣ من غير فاتورة أصل، عميل رصيده ٠):
--   • صف جديد في `payments` بمبلغ −٢٣ وملاحظته «إرجاع كاش مرتجع …».
--   • الخزنة −٢٣ (كانت ٠).
--   • رصيد العميل زي ما هو (المرتجع بيخصم والكاش بيرجّعه).
--
-- ROLLBACK: أعِد تعريف الدالة من `20261212120000_return_refund_kind.sql`.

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
    -- **الكاش بيرجع حتى لو المرتجع مش مربوط بفاتورة أصل** (٢٤ ديسمبر ٢٠٢٦، ٣٤٥): الشرط كان
    -- `v_kind = 'cash' AND v_inv.ref_invoice_id IS NOT NULL` بيلف الحركة والتحديث مع بعض، فمرتجع
    -- كاش من غير فاتورة أصل ما كانش بيسجّل خروج فلوس من الخزنة (الخزنة ٠) بينما رصيد العميل
    -- بيتخصم (‎-٢٣). الفصل: الحركة بتتحقق من «كاش»، والسقف بيتحقق من وجود الفاتورة الأصلية.
    IF v_kind = 'cash' THEN
      IF v_inv.ref_invoice_id IS NOT NULL THEN
        SELECT round(coalesce(s.paid_amount, 0) - coalesce((
                 SELECT sum(coalesce(r.refund_cash, 0)) FROM public.invoices r
                 WHERE r.company_id = cid AND r.ref_invoice_id = s.id
                   AND r.invoice_type = v_inv.invoice_type
               ), 0), 2)
          INTO v_paid_left
          FROM public.invoices s WHERE s.id = v_inv.ref_invoice_id;
        v_refund := round(least(coalesce(v_inv.total, 0), greatest(coalesce(v_paid_left, 0), 0)), 2);
      ELSE
        -- من غير فاتورة أصل: مفيش «مدفوع» نحسب عليه، فالسقف هو إجمالي المرتجع نفسه.
        v_refund := round(greatest(coalesce(v_inv.total, 0), 0), 2);
      END IF;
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
-- الرجوع لو حصلت مشكلة: أعِد تعريف `save_invoice_once` من
-- `20261212120000_return_refund_kind.sql` بالحرف.
-- مفيش صف اتغيّر في التطبيق، فالرجوع بيرجّع السلوك القديم بس.
-- =====================================================================
