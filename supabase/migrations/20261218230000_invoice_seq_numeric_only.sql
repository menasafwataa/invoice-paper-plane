-- `_next_invoice_seq` كانت بتاخد `max(number::integer)` على كل الأرقام. أي رقم فيه حروف (ترحيل من
-- برنامج قديم، أو رقم اتكتب بإيده) بيرمي `22P02` — **وكل حفظ فاتورة جديد في الشركة بيفشل** برسالة
-- قاعدة بيانات خام.
--
-- الإصلاح: ناخد الأرقام اللي **آخر جزء منها أرقام بس**، ونحوّله لـ`bigint` (مش `integer`: أرقام
-- طويلة كانت هتطفح). أي رقم مش على الشكل ده بيتخطى بدل ما يوقف الشركة.
--
-- آمنة تتشغّل أكتر من مرة.

CREATE OR REPLACE FUNCTION public._next_invoice_seq(cid uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  UPDATE public.companies
    SET invoice_counter = greatest(invoice_counter,
      coalesce((
        SELECT max((regexp_replace(number, '^.*-', '', 'g'))::bigint)
          FROM public.invoices
         WHERE company_id = cid
           AND number ~ '-[0-9]+$'
           AND length(regexp_replace(number, '^.*-', '', 'g')) < 19
      ), 0)::integer) + 1
    WHERE id = cid
    RETURNING invoice_counter INTO v;
  RETURN v;
END;
$$;

-- حارس: الدالة لازم تفضل بتستبعد الأرقام غير الرقمية قبل التحويل.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = '_next_invoice_seq';
  IF v_src IS NULL THEN RAISE EXCEPTION '_next_invoice_seq مش موجودة'; END IF;
  IF v_src NOT ILIKE '%number ~ ''-[0-9]+$''%' THEN
    RAISE EXCEPTION '_next_invoice_seq بتحوّل أي رقم لـinteger — رقم فيه حروف هيوقف الحفظ';
  END IF;
END $$;
