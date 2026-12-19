-- **المرتجع بلا سقف على السيرفر** (مراجعة الصلاحيات/النسخ، ١٩ ديسمبر ٢٠٢٦): جهازين أوفلاين يرجّعوا
-- نفس الكمية والاتنين يتقبلوا. الشاشة بتمنع، والسيرفر لأ — فأي نداءين متزامنين (أو جهازين) بيعدّوا.
--
-- الحارس trigger على **بند المرتجع** نفسه، مش على الفاتورة: البنود بتتكتب بعد الفاتورة، والسقف
-- بيتقاس على الكمية بالوحدة الأساسية (كرتونة × معاملها) عشان «٢ كراتين» و«٢٤ قطعة» يتقارنوا صح.
-- الأصل بيتقرا من `ref_invoice_id`، واللي اترجع قبل كده من كل المرتجعات التانية لنفس الأصل.
CREATE OR REPLACE FUNCTION public.guard_return_quantity()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_type text;
  v_ref uuid;
  cid uuid;
  v_orig numeric := 0;
  v_done numeric := 0;
  v_new numeric := 0;
BEGIN
  SELECT i.invoice_type, i.ref_invoice_id, i.company_id INTO v_type, v_ref, cid
  FROM public.invoices i WHERE i.id = NEW.invoice_id;
  IF v_type IS NULL OR v_type NOT IN ('sale_return', 'purchase_return') OR v_ref IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.product_id IS NULL THEN RETURN NEW; END IF;
  v_new := coalesce(NEW.qty, 0) * greatest(coalesce(NEW.unit_factor, 1), 1);
  IF v_new <= 0 THEN RETURN NEW; END IF;
  -- كمية الصنف في الفاتورة الأصلية، بالوحدة الأساسية.
  SELECT coalesce(sum(coalesce(oi.qty, 0) * greatest(coalesce(oi.unit_factor, 1), 1)), 0) INTO v_orig
  FROM public.invoice_items oi
  WHERE oi.invoice_id = v_ref AND oi.product_id = NEW.product_id;
  -- الصنف مش في الأصل خالص: مفيش سقف يتحسب (الشاشة بتمنع، ومش هنخترع قاعدة هنا).
  IF v_orig <= 0 THEN RETURN NEW; END IF;
  -- اللي اترجع بالفعل لنفس الصنف من كل المرتجعات التانية لنفس الفاتورة.
  SELECT coalesce(sum(coalesce(ri.qty, 0) * greatest(coalesce(ri.unit_factor, 1), 1)), 0) INTO v_done
  FROM public.invoice_items ri
  JOIN public.invoices r ON r.id = ri.invoice_id
  WHERE r.company_id = cid AND r.ref_invoice_id = v_ref AND r.invoice_type = v_type
    AND ri.product_id = NEW.product_id AND r.id <> NEW.invoice_id;
  IF v_done + v_new > v_orig + 0.0001 THEN
    RAISE EXCEPTION 'المرتجع أكتر من الكمية اللي في الفاتورة الأصلية (المتاح %)',
      round(greatest(v_orig - v_done, 0), 3) USING errcode = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_return_quantity ON public.invoice_items;
CREATE TRIGGER guard_return_quantity BEFORE INSERT ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_return_quantity();

DO $$
DECLARE v_src text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'guard_return_quantity';
  IF v_src IS NULL THEN RAISE EXCEPTION 'حارس كمية المرتجع مش موجود'; END IF;
  IF v_src NOT ILIKE '%ref_invoice_id = v_ref%' THEN RAISE EXCEPTION 'الحارس مش بيقرا الأصل'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'guard_return_quantity') THEN
    RAISE EXCEPTION 'الtrigger مش متثبت';
  END IF;
END $$;
