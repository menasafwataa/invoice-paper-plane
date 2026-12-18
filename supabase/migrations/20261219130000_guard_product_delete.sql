-- حذف صنف فيه بضاعة: الكمية وقيمتها كانوا بيختفوا من غير تحذير ومن غير حركة مخزون.
--
-- `product_stock ... ON DELETE CASCADE` (batch7) بيشيل صفوف المخزون مع الصنف، ومفيش أي `BEFORE
-- DELETE` على `products` — الوحيد الموجود `guard_warehouse_delete`. فصنف «شاي ٢٥٠جم» بكمية ١٢٠ ×
-- تكلفة ٤٥ = ٥٤٠٠ ج كان بيتحذف من شاشة الأصناف بتأكيد «حذف "الصنف"؟» وبس: الـ٥٤٠٠ يخرجوا من
-- «قيمة المخزون»، والـ١٢٠ من `product_stock`، و**صفر سطر** في سجل الحركات. والورق القديم فيه الصنف.
--
-- الحراسة هنا بنفس شكل `guard_warehouse_delete`: السيرفر بيرفض، وبالرسالة رقم الكمية والقيمة —
-- مش الشاشة بس. الحذف مسموح لما الكمية صفر، وساعتها مفيش حركة تتسجّل لأن مفيش حاجة اتغيّرت.
CREATE OR REPLACE FUNCTION public.guard_product_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_qty numeric;
  v_value numeric;
BEGIN
  -- مجموع القيم المطلقة: صنف +٥ في مخزن و−٥ في تاني إجماليه صفر، لكن صفوف المخزون بتتشال بالحذف.
  SELECT coalesce(sum(abs(qty)), 0) INTO v_qty FROM public.product_stock WHERE product_id = OLD.id;
  IF v_qty = 0 THEN v_qty := abs(coalesce(OLD.qty, 0)); END IF;
  IF v_qty > 0 THEN
    v_value := round(v_qty * coalesce(OLD.cost_price, 0), 2);
    RAISE EXCEPTION 'الصنف فيه % وحدة بقيمة % — صفّر الكمية أو وقّفه بدل ما تحذفه',
      round(v_qty, 3), v_value
      USING errcode = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS guard_product_delete ON public.products;
CREATE TRIGGER guard_product_delete BEFORE DELETE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.guard_product_delete();
