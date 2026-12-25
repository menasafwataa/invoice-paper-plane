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
-- **الشكل زي التحويلات الموجودة بالحرف** (`transfer_stock` في 20261209100000_branch_scope.sql:171-174):
-- سطر لكل صنف، `branch_id` = **الفرع اللي البضاعة خرجت منه**. وبناءً على كده **نقل الفرع بيتكتب
-- **سطر واحد**، `branch_id` = الفرع القديم، و`request_id` واحد لكل عملية (العمود من
-- 20261209120000_sync_live_functions.sql:11). «الداخل» مش سطر: زي التحويل العادي بالحرف، بيتسجل في
-- `product_stock.branch_id` بالترigger.
-- `from_warehouse` و`to_warehouse` الاتنين = عربية المندوب: البضاعة ما اتنقلتش بين مخازن، العربية
-- نفسها غيّرت فرع.

CREATE OR REPLACE FUNCTION public.assign_member_branch(p_user uuid, p_branch uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_old uuid;
  v_move uuid;
  r record;
BEGIN
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'admins only'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch AND company_id = cid) THEN RAISE EXCEPTION 'branch is not in this company'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE user_id = p_user AND company_id = cid) THEN RAISE EXCEPTION 'not a member of this company'; END IF;

  /**
   * **`branch_id = NULL` = الفرع الرئيسي** (٢٥ ديسمبر ٢٠٢٦): العمود بيتضاف من غير default، و`join_company`
   * مش بيكتبه — فكل مندوب انضم بكود انضمام عنده NULL. والكود كان بيشترط `v_old IS NOT NULL`، يعني
   * **الحالة الأكثر شيوعًا كانت بتفوّت من غير أي سطر تحويل** والترigger لسه بينقل `product_stock.branch_id`
   * — نفس العيب اللي الميجريشن جاي يصلحه. والدليل إن NULL = الرئيسي: `my_branch_id()` بيرجّع الفرع
   * الافتراضي للحالة دي، و`_warehouse_default_branch` بيسجّل عربية المندوب على الرئيسي.
   */
  SELECT coalesce(m.branch_id, (SELECT b.id FROM public.branches b
                                 WHERE b.company_id = cid AND b.is_default LIMIT 1))
    INTO v_old
    FROM public.company_members m
   WHERE m.user_id = p_user AND m.company_id = cid;

  /**
   * **كل عربياته، مش واحدة** (٢٥ ديسمبر ٢٠٢٦): `LIMIT 1` كان بيمسك عربية واحدة، لكن آخر الدالة بيعمل
   * `UPDATE warehouses` على كل عربياته — فبضاعة العربية التانية كانت بتتنقل من غير سطر. مفيش UNIQUE
   * بيمنع مندوب من أكتر من عربية، فاللوب على الكل هو الصح.
   */
  IF v_old IS NOT NULL AND v_old IS DISTINCT FROM p_branch THEN
    v_move := gen_random_uuid();
    FOR r IN
      SELECT ps.product_id, p.name, ps.qty, ps.warehouse_id
        FROM public.product_stock ps
        JOIN public.products p ON p.id = ps.product_id
        JOIN public.warehouses w ON w.id = ps.warehouse_id
       WHERE w.company_id = cid AND w.kind = 'vehicle' AND w.member_id = p_user
         AND coalesce(ps.qty, 0) <> 0
    LOOP
      -- سطر واحد، `branch_id` = الفرع اللي البضاعة خرجت منه — نفس شكل `transfer_stock` بالحرف.
      -- «الداخل» بيتسجل في `product_stock.branch_id` بالترigger، مش كسطر تاني.
      INSERT INTO public.stock_transfers
        (company_id, created_by, from_warehouse, to_warehouse, product_id, product_name, qty, branch_id, request_id)
      VALUES
        (cid, auth.uid(), r.warehouse_id, r.warehouse_id, r.product_id, r.name, abs(r.qty), v_old, v_move);
    END LOOP;
  END IF;

  UPDATE public.company_members SET branch_id = p_branch WHERE user_id = p_user AND company_id = cid;
  UPDATE public.warehouses SET branch_id = p_branch WHERE company_id = cid AND kind = 'vehicle' AND member_id = p_user;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.assign_member_branch(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_member_branch(uuid, uuid) TO authenticated;
