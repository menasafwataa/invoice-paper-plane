-- **نقل المندوب بين فرعين بيسيب أثر في حركات المخزون** (٢٥ ديسمبر ٢٠٢٦).
--
-- `assign_member_branch` (20261209100000_branch_scope.sql:30-40) بتحدّث `company_members.branch_id`
-- و`warehouses.branch_id` لعربية المندوب، والترigger `_warehouse_branch_follow` (نفس الملف:75-86)
-- بيحدّث `product_stock.branch_id` لكل صفوف العربية. **النتيجة: إجمالي مخزون الفرع القديم ينقص
-- والجديد يزيد من غير أي سطر في `stock_transfers` ولا `stock_movements`** — وده يخالف قاعدة مينا:
-- «رصيد المخزون = مجموع الحركات المسجّلة».
--
-- الإصلاح: قبل ما الفرع يتغيّر، كل بند في العربية كميته ≠ ٠ بيتكتب له سطر تحويل بالفرع الجديد.
-- **مفيش أي كتابة على كميات ولا على صفوف موجودة** — السطور بتتضاف، والكميات بتتحرك بالترigger
-- زي ما كانت. عربية فاضية = صفر سطور (مفيش حركات وهمية). والانتقال ورجوع في نفس اليوم = سطرين،
-- لأن البضاعة اتحركت مرتين فعلًا؛ إلغاء واحد منهم بيخلّي مجموع الحركات ما يساويش الرصيد.
--
-- **ملاحظة تصميم:** `from_warehouse` و`to_warehouse` الاتنين = عربية المندوب، لأن البضاعة ما
-- اتنقلتش بين مخازن — العربية نفسها غيّرت فرع. `branch_id` في السطر = الفرع الجديد.

CREATE OR REPLACE FUNCTION public.assign_member_branch(p_user uuid, p_branch uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_old uuid;
  v_wh uuid;
  r record;
BEGIN
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'admins only'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch AND company_id = cid) THEN RAISE EXCEPTION 'branch is not in this company'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE user_id = p_user AND company_id = cid) THEN RAISE EXCEPTION 'not a member of this company'; END IF;

  SELECT branch_id INTO v_old FROM public.company_members WHERE user_id = p_user AND company_id = cid;
  SELECT id INTO v_wh FROM public.warehouses WHERE company_id = cid AND kind = 'vehicle' AND member_id = p_user LIMIT 1;

  -- البضاعة اللي في العربية بتتحرك معاها: سطر لكل صنف كميته مش صفر.
  IF v_wh IS NOT NULL AND v_old IS DISTINCT FROM p_branch THEN
    FOR r IN
      SELECT ps.product_id, p.name, ps.qty
        FROM public.product_stock ps
        JOIN public.products p ON p.id = ps.product_id
       WHERE ps.warehouse_id = v_wh AND coalesce(ps.qty, 0) <> 0
    LOOP
      INSERT INTO public.stock_transfers
        (company_id, created_by, from_warehouse, to_warehouse, product_id, product_name, qty, branch_id)
      VALUES
        (cid, auth.uid(), v_wh, v_wh, r.product_id, r.name, abs(r.qty), p_branch);
    END LOOP;
  END IF;

  UPDATE public.company_members SET branch_id = p_branch WHERE user_id = p_user AND company_id = cid;
  UPDATE public.warehouses SET branch_id = p_branch WHERE company_id = cid AND kind = 'vehicle' AND member_id = p_user;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.assign_member_branch(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_member_branch(uuid, uuid) TO authenticated;
