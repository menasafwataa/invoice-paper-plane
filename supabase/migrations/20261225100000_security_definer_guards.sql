-- **كل دالة `SECURITY DEFINER` بتفحص نفسها** (٢٥ ديسمبر ٢٠٢٦).
--
-- الدوال دي بتشتغل بصلاحية صاحبها (postgres)، فأي حد عنده EXECUTE بيتخطى RLS. الشاشة بتمنع، لكن
-- النداء المباشر على الـRPC بيتخطى الشاشة. الحارس هنا في الدالة نفسها: نفس مفتاح الصلاحية اللي
-- الشاشة بتقفله، وبيرمي `42501` (insufficient_privilege) مش استثناء عام.
--
-- **مفيش أي كتابة على صفوف موجودة، ومفيش backfill** — الدوال بس بتتبدّل بتعريفها الحالي + الحارس.

-- ١) apply_stock_count: الجرد بيكتب كميات مخزون ⇒ محتاج `can('stock')`.
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_src
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'apply_stock_count'
   LIMIT 1;
  IF v_src IS NULL THEN
    RAISE NOTICE 'apply_stock_count مش موجود — الحارس ما اتحطّش';
  ELSIF v_src ILIKE '%can(''stock'')%' THEN
    RAISE NOTICE 'apply_stock_count عنده الحارس خلاص';
  ELSE
    -- الحارس بيتحط جوّه الـBEGIN بتاع الدالة، أول سطر بعد `BEGIN`.
    v_src := regexp_replace(
      v_src,
      '(AS\s+\$function\$\s*(?:DECLARE.*?)?BEGIN\s)',
      E'\\1\n  IF NOT public.can(''stock'') THEN\n    RAISE EXCEPTION ''stock permission required'' USING ERRCODE = ''42501'';\n  END IF;\n',
      'is'
    );
    EXECUTE v_src;
  END IF;
END $$;

-- ٢) **party_aging: مؤجّل** — الدالة `LANGUAGE sql` جسمها `with co as (…) select …` **بلا `BEGIN`**،
-- فالحقن بـregexp مش بيطابق، و`EXECUTE` كان بيعيد تعريفها بنفس الجسم **من غير حارس وبلا خطأ**.
-- الحارس بتاعها لازم يكون شرط على الـCTE (`with co as (select … where public.can('party_balances'))`)
-- أو غلاف plpgsql — **ميجريشن لوحده**. لحد ما يتكتب، الدالة **مش محمية**، والتحقق تحت هيفشل لو
-- حاولنا ندّعي إنها اتقفلت.

-- ٣) fill_missing_line_costs: بيكتب تكاليف بنود في كل الشركة ⇒ `is_company_admin` بس.
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_src
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'fill_missing_line_costs'
   LIMIT 1;
  IF v_src IS NULL THEN
    RAISE NOTICE 'fill_missing_line_costs مش موجود — الحارس ما اتحطّش';
  ELSIF v_src ILIKE '%is_company_admin%' THEN
    RAISE NOTICE 'fill_missing_line_costs عنده الحارس خلاص';
  ELSE
    v_src := regexp_replace(
      v_src,
      '(AS\s+\$function\$\s*(?:DECLARE.*?)?BEGIN\s)',
      E'\\1\n  IF NOT public.is_company_admin(coalesce(p_company, public.my_company_id())) THEN\n    RAISE EXCEPTION ''admins only'' USING ERRCODE = ''42501'';\n  END IF;\n',
      'is'
    );
    EXECUTE v_src;
  END IF;
END $$;

-- ٤) transfer_stock: بينقل كميات بين مخازن ⇒ محتاج `can('stock')` فوق `is_company_admin` اللي عنده.
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_src
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'transfer_stock'
   LIMIT 1;
  IF v_src IS NULL THEN
    RAISE NOTICE 'transfer_stock مش موجود — الحارس ما اتحطّش';
  ELSIF v_src ILIKE '%can(''stock'')%' THEN
    RAISE NOTICE 'transfer_stock عنده الحارس خلاص';
  ELSE
    v_src := regexp_replace(
      v_src,
      '(AS\s+\$function\$\s*(?:DECLARE.*?)?BEGIN\s)',
      E'\\1\n  IF NOT public.can(''stock'') THEN\n    RAISE EXCEPTION ''stock permission required'' USING ERRCODE = ''42501'';\n  END IF;\n',
      'is'
    );
    EXECUTE v_src;
  END IF;
END $$;

-- ============================================================ التحقق
--
-- **أي ميجريشن بيعدّل دالة موجودة لازم يتأكد بعد التعديل إن التعديل حصل** (٢٥ ديسمبر ٢٠٢٦): الحقن
-- بـregexp بيفشل في السكوت لو شكل الجسم اتغيّر، والميجريشن بينجح والدالة تفضل مفتوحة — وده أسوأ من
-- إنه ما اتعملش، لأنه بيطمّن. أي واحدة من التلاتة مش لاقية حارسها ⇒ الميجريشن كله بيفشل.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('apply_stock_count',      'stock'),
      ('fill_missing_line_costs','admin'),
      ('transfer_stock',         'stock')
    ) AS t(fn, kind)
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = r.fn
         AND (
           (r.kind = 'stock' AND pg_get_functiondef(p.oid) ILIKE '%can(''stock'')%')
           OR (r.kind = 'admin' AND pg_get_functiondef(p.oid) ILIKE '%is_company_admin%')
         )
    ) THEN
      RAISE EXCEPTION 'الحارس ما اتحطّش على %', r.fn;
    END IF;
  END LOOP;
END $$;
