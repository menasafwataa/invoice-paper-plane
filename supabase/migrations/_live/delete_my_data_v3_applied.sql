-- ملاحظة معروفة (مش عيب دلوقتي، مفيش مستخدم كده): الدالة بتاخد **أول عضوية** بس
-- (ORDER BY created_at, company_id LIMIT 1). عضو في أكتر من شركة ⇒ الشركات التانية بتفضل.
CREATE OR REPLACE FUNCTION public.delete_my_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid;
  v_role text;
  v_others int;
  v_counts jsonb := '{}'::jsonb;
  v_total bigint := 0;
  v_rows integer;
  v_remaining text[];
  t text;
  v_progress boolean;
  v_settings int := 0;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));

  SELECT company_id, role INTO cid, v_role
    FROM public.company_members
   WHERE user_id = uid
   ORDER BY created_at, company_id
   LIMIT 1;

  -- (٣) مش مالك (أو مش عضو): صفوفه الشخصية بس. فواتير الشركة تفضل مكانها.
  IF cid IS NULL OR v_role <> 'owner' THEN
    DELETE FROM public.user_scope WHERE user_id = uid;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('user_scope', v_rows);
    v_total := v_total + v_rows;

    DELETE FROM public.company_members WHERE user_id = uid;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('company_members', v_rows);
    v_total := v_total + v_rows;

    FOR t IN
      SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'user_id' AND NOT a.attisdropped
       WHERE n.nspname = 'public' AND c.relkind = 'r'
         AND NOT EXISTS (SELECT 1 FROM pg_attribute b
                          WHERE b.attrelid = c.oid AND b.attname = 'company_id' AND NOT b.attisdropped)
       ORDER BY 1
    LOOP
      EXECUTE format('delete from public.%I where user_id = $1', t) USING uid;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_counts := v_counts || jsonb_build_object(t, v_rows);
      v_total := v_total + v_rows;
    END LOOP;

    DELETE FROM public.app_settings WHERE user_id = uid;
    GET DIAGNOSTICS v_rows = ROW_COUNT;

    RETURN jsonb_build_object('ok', true, 'deleted', v_counts,
                              'settings_cleared', v_rows, 'total', v_total);
  END IF;

  -- (٢) مالك مش لوحده: رفض صريح، والمعاملة كلها بترجع.
  SELECT count(*) INTO v_others
    FROM public.company_members WHERE company_id = cid AND user_id <> uid;
  IF v_others > 0 THEN
    RAISE EXCEPTION 'انت مش لوحدك على الشركة — حذف حسابك هيمسح شغل ناس تانية. انقل ملكية الشركة أو احذف الأعضاء الأول.'
      USING ERRCODE = '42501';
  END IF;

  -- (١) مالك لوحده: مسح الشركة كلها.
  PERFORM set_config('app.company_wipe', '1', true);

  SELECT array_agg(c.relname ORDER BY c.relname) INTO v_remaining
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'companies';

  -- الأطفال الأول: الجدول اللي لسه جدول تاني بيشاور عليه بيتأجل.
  LOOP
    EXIT WHEN v_remaining IS NULL OR coalesce(array_length(v_remaining, 1), 0) = 0;
    v_progress := false;
    FOREACH t IN ARRAY v_remaining LOOP
      IF EXISTS (
        SELECT 1
          FROM pg_constraint con
          JOIN pg_class ch ON ch.oid = con.conrelid
          JOIN pg_class pa ON pa.oid = con.confrelid
          JOIN pg_namespace n2 ON n2.oid = pa.relnamespace
         WHERE con.contype = 'f' AND n2.nspname = 'public'
           AND pa.relname = t AND ch.relname = ANY(v_remaining) AND ch.relname <> t
      ) THEN
        CONTINUE;
      END IF;
      EXECUTE format('delete from public.%I where company_id = $1', t) USING cid;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_counts := v_counts || jsonb_build_object(t, v_rows);
      v_total := v_total + v_rows;
      v_remaining := array_remove(v_remaining, t);
      v_progress := true;
    END LOOP;
    IF NOT v_progress THEN
      FOREACH t IN ARRAY v_remaining LOOP
        EXECUTE format('delete from public.%I where company_id = $1', t) USING cid;
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object(t, v_rows);
        v_total := v_total + v_rows;
      END LOOP;
      EXIT;
    END IF;
  END LOOP;

  DELETE FROM public.company_members WHERE company_id = cid;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('company_members', v_rows);
  v_total := v_total + v_rows;

  DELETE FROM public.user_scope WHERE user_id = uid;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('user_scope', v_rows);
  v_total := v_total + v_rows;

  DELETE FROM public.companies WHERE id = cid;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('companies', v_rows);
  v_total := v_total + v_rows;

  DELETE FROM public.app_settings WHERE user_id = uid;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_settings := v_rows;
  v_total := v_total + v_rows;

  PERFORM set_config('app.company_wipe', '0', true);

  RETURN jsonb_build_object('ok', true, 'deleted', v_counts,
                            'settings_cleared', v_settings, 'total', v_total);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.delete_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_data() TO authenticated;
