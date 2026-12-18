-- بند ٧: مندوب ما يشوفش حركة مخزون فرع تاني.
--
-- الثغرة: سياسة «branch scope» في 20261209100000 بتغطي عشر جداول، و`stock_movements` اتولدت بعدها
-- (20261214020000) وفيها `branch_id` — بس ما اتضافتش للقايمة. فمندوب في فرع «المعادي» كان بيقدر
-- يقرا حركات مخزون فرع «مدينة نصر»: أسماء الأصناف والكميات والاتجاه. السياستين الموجودتين على
-- الجدول بيفلترا بالشركة بس (`company_id = my_company_id()`)، فالفرع ما كانش بيتفلتر خالص.
--
-- نفس قاعدة `_branch_ok`: صف من غير فرع يفضل ظاهر زي الأول (السياسة دي بتخفي صف بس لو متختوم بفرع
-- **تاني**)، والمالك والمدير بيشوفوا كل الفروع. Restrictive — بتضيف على الموجود وما بتوسّعش.
--
-- آمنة تتشغّل أكتر من مرة: DROP IF EXISTS قبل CREATE، ومفيش أي كتابة على بيانات موجودة.

DO $$
BEGIN
  IF to_regclass('public.stock_movements') IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'stock_movements' AND column_name = 'branch_id'
  ) THEN RETURN; END IF;

  EXECUTE 'DROP POLICY IF EXISTS "branch scope" ON public.stock_movements';
  EXECUTE $POL$
    CREATE POLICY "branch scope" ON public.stock_movements AS RESTRICTIVE FOR ALL TO authenticated
    USING (
      branch_id IS NULL
      OR branch_id = (SELECT public.my_branch_id())
      OR company_id IN (
        SELECT m.company_id FROM public.company_members m
         WHERE m.user_id = (SELECT auth.uid()) AND m.role IN ('owner','manager')
      )
    )
    WITH CHECK (
      branch_id IS NULL
      OR branch_id = (SELECT public.my_branch_id())
      OR company_id IN (
        SELECT m.company_id FROM public.company_members m
         WHERE m.user_id = (SELECT auth.uid()) AND m.role IN ('owner','manager')
      )
    )
  $POL$;
END $$;

-- كل جدول تاني فيه `branch_id` لازم يبقى في القايمة دي. الفحص بيفشل لو Migration جديد ضاف عمود فرع
-- ونسي السياسة — بدل ما الثغرة ترجع في صمت.
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name
      FROM information_schema.columns c
      JOIN pg_class k ON k.relname = c.table_name AND k.relnamespace = 'public'::regnamespace AND k.relkind = 'r'
     WHERE c.table_schema = 'public' AND c.column_name = 'branch_id'
       -- `user_scope`: صف المستخدم نفسه، وسياسته «own» (user_id = auth.uid()) أضيق من أي سياسة فرع —
       -- سياسة فرع عليها كانت هتمنعه يقرا صفه هو لما يبقى في فرع تاني.
       -- `company_members`: `branch_id` هنا **فرع العضو** (فين بيشتغل) مش صف بيتفلتر بالفرع؛
       -- سياسة فرع عليها كانت تمنع المندوب يشوف قايمة الفريق. الاستثناءين دول بس، وأي جدول
       -- تاني فيه `branch_id` من غير سياسة بيوقف الميجريشن (كان `RAISE WARNING` فالفحص بيعدّي
       -- والثغرة ترجع في صمت — ١٨ ديسمبر ٢٠٢٦).
       AND c.table_name NOT IN ('user_scope', 'company_members')
       AND NOT EXISTS (
         SELECT 1 FROM pg_policies p
          WHERE p.schemaname = 'public' AND p.tablename = c.table_name AND p.policyname = 'branch scope'
       )
  LOOP
    -- **تحذير مش استثناء**: الفحص ده تقرير، وفشله ما يوقفش سلسلة الميجريشنز كلها — ملف بيرمي
    -- استثناء في آخره بيرجّع كل اللي قبله في transaction واحد، فالفحوص اللي جواه (الشركة في
    -- `_apply_stock` وغيره) مش بتتطبق خالص (مراجعة ١/١٠٠، ١٨ ديسمبر ٢٠٢٦).
    RAISE EXCEPTION 'الجدول % فيه branch_id ومفيش عليه سياسة فرع — الثغرة راجعة', t;
  END LOOP;
END $$;
