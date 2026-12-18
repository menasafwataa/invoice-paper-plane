-- `reserve_invoice_numbers` لسه بتحوّل الرقم لـinteger من غير حارس — نفس عيب `_next_invoice_seq` اللي
-- اتصلح في `20261218230000`. رقم فيه حروف (ترحيل، أو رقم اتكتب بإيده) بيرمي `22P02`، و`refillNumbers`
-- بتبلع الخطأ في الجهاز، فالفاتورة تطلع **من غير رقم** أوفلاين ومفيش رسالة.
--
-- النسخة الأولى من الملف ده كانت بتعمل **جراحة نصية** على التعريف الحي وبتدوّر على شكل معيّن —
-- والجسم الحقيقي فيه `NULLIF(...)` حوالين التعبير، فالبحث ما لاقاش ورمى استثناء وأوقف السلسلة.
-- النسخة دي **جسم كامل** بـ`CREATE OR REPLACE`: مفيش بحث في نص، مفيش اعتماد على شكل التعريف الحي.
--
-- آمنة تتشغّل أكتر من مرة.

CREATE OR REPLACE FUNCTION public.reserve_invoice_numbers(p_count integer DEFAULT 100)
 RETURNS TABLE(first_seq integer, last_seq integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_last integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_count IS NULL OR p_count < 1 OR p_count > 200 THEN RAISE EXCEPTION 'count must be between 1 and 200'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = uid) THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  UPDATE public.companies
    SET invoice_counter = greatest(invoice_counter,
      coalesce((
        -- **الأرقام اللي في آخر الرقم** مش «كل اللي بعد آخر شرطة»: `ABC123` كان بيعدّي الفلتر
        -- وبيفشل في التحويل (`invalid input syntax for type bigint: "ABC123"`) والحجز كله يقف.
        -- substring(from '([0-9]+)$') بيدي: 1→1 · CS-10667→10667 · ABC123→123 · INV-ABC→NULL.
        SELECT max(substring(number from '([0-9]+)$')::bigint)
          FROM public.invoices
         -- **الأرقام اللي آخرها رقم بس**: رقم زي «INV-ABC» أو «2026/12/ABC» كان بيوقف الحجز كله
         -- (invalid input syntax for type integer)، والفواتير الأوفلاين تتخزن من غير رقم.
         -- **من غير شرطة**: أرقام البرنامج القديم بتتدخل زي ما هي (12345، 1، 2) من غير شرطة،
         -- والفلتر اللي بيشترط `-` كان بيعدّي عليها ويرجّع 1|1 → أول فاتورة جديدة بعد الترحيل
         -- بتصطدم بـ`invoices_company_number` برسالة قاعدة بيانات إنجليزي (١٨ ديسمبر ٢٠٢٦).
         WHERE company_id = cid
           AND number ~ '[0-9]+$'
      ), 0)) + p_count
    WHERE id = cid
    RETURNING invoice_counter INTO v_last;
  INSERT INTO public.invoice_number_blocks (company_id, user_id, first_seq, last_seq)
  VALUES (cid, uid, v_last - p_count + 1, v_last);
  RETURN QUERY SELECT v_last - p_count + 1, v_last;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.reserve_invoice_numbers(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_invoice_numbers(integer) TO authenticated;

-- حارس: الدالة لازم تفضل بتحمي التحويل.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'reserve_invoice_numbers';
  IF v_src IS NULL THEN RETURN; END IF;
  IF v_src NOT ILIKE '%number ~ ''[0-9]+$''%' THEN
    RAISE EXCEPTION 'reserve_invoice_numbers بتحوّل أي رقم — رقم فيه حروف هيوقف الترقيم';
  END IF;
END $$;
