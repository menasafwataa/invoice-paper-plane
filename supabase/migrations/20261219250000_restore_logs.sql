-- 20261219250000_restore_logs.sql
-- ١٩ ديسمبر ٢٠٢٦ — سجل الحركة والإشعارات عمرهم ما رجعوا في أي استرجاع، والسبب RLS:
--
-- • `activity_log`: مالهاش سياسة إدخال ولا صلاحية `insert` للمستخدم (القراءة بس للمالك والمدير)،
--   فإدخال الصفوف من دالة `security invoker` بيترفض. النتيجة `lost: activity_log` في كل استرجاع.
-- • `notifications`: سياسة الإدخال بتشترط `actor = auth.uid()`، والصف الجاي من الملف شايل فاعل
--   من حساب تاني، فبيترفض هو كمان. (`restore_extra_v2` بتحاول تكتبهم، والصفوف ما بتوصلش.)
--
-- الدالة دي بتكتبهم بصلاحية definer، بعد ما تتأكد إن اللي بيستدعيها مالك أو مدير الشركة، وبتاخد
-- `company_id` و`actor` من الجلسة مش من الملف — يعني ملف مشي على واتساب ما يقدرش يزوّر سجل حركة
-- باسم حد تاني ولا يكتب في شركة مش بتاعته. الصفوف المتطابقة الموجودة بالفعل ما تتكتبش تاني،
-- فإعادة نفس الاسترجاع ما بتضاعفش السجل.
--
-- تعريف دالة وصلاحيات بس: مفيش داتا بتتغيّر، وآمن لو اتشغّل أكتر من مرة.

-- ============================================================
-- ٢) سجل الحركة والإشعارات
-- ============================================================
create or replace function public.restore_logs(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_in integer := 0;
  v_done integer := 0;
  v_err text;
  applied jsonb := '{}'::jsonb;
  lost jsonb := '{}'::jsonb;
  reasons jsonb := '{}'::jsonb;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  -- definer: الصلاحية دي هي السبب إن السجل عمره ما رجع، فالحارس هنا هو الشرط الوحيد اللي بيمنع
  -- أي حد يكتب سجل شركة مش بتاعته.
  if cid is null or not public.is_company_admin(cid) then
    raise exception 'only the owner or a manager can restore a backup';
  end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'invalid backup'; end if;

  -- سجل الحركة: مين عمل إيه وامتى. الصفوف اللي بالفعل على الحساب (نفس الحركة ونفس اللحظة) ما تتكتبش.
  begin
    select count(*) into v_in
      from jsonb_populate_recordset(null::public.activity_log, coalesce(p_data -> 'activity_log', '[]'::jsonb)) r
     where coalesce(btrim(r.entity), '') <> '';
    if v_in > 0 then
      insert into public.activity_log (company_id, actor, action, entity, entity_label, created_at)
      select cid, uid,
             case when r.action in ('create', 'update', 'delete') then r.action else 'create' end,
             btrim(r.entity),
             r.entity_label,
             coalesce(r.created_at, now())
        from jsonb_populate_recordset(null::public.activity_log, coalesce(p_data -> 'activity_log', '[]'::jsonb)) r
       where coalesce(btrim(r.entity), '') <> ''
         and not exists (
           select 1 from public.activity_log a
            where a.company_id = cid
              and a.created_at = coalesce(r.created_at, a.created_at)
              and a.entity = btrim(r.entity)
              and a.action = case when r.action in ('create', 'update', 'delete') then r.action else 'create' end
              and coalesce(a.entity_label, '') = coalesce(r.entity_label, '')
         );
      get diagnostics v_done = row_count;
      applied := applied || jsonb_build_object('activity_log', v_done);
      if v_done < v_in then lost := lost || jsonb_build_object('activity_log', v_in - v_done); end if;
    end if;
  exception when others then
    v_err := sqlerrm;
    lost := lost || jsonb_build_object('activity_log', v_in);
    reasons := reasons || jsonb_build_object('activity_log', v_err);
  end;

  -- الإشعارات: نفس الحكاية — التنبيه اللي بالفعل موجود ما يتكتبش تاني.
  begin
    select count(*) into v_in
      from jsonb_populate_recordset(null::public.notifications, coalesce(p_data -> 'notifications', '[]'::jsonb)) r
     where coalesce(btrim(r.message), '') <> '';
    if v_in > 0 then
      insert into public.notifications (company_id, kind, message, actor, entity_id, read_by, created_at)
      select cid,
             coalesce(nullif(btrim(r.kind), ''), 'general'),
             btrim(r.message),
             uid,
             r.entity_id,
             '{}'::uuid[],
             coalesce(r.created_at, now())
        from jsonb_populate_recordset(null::public.notifications, coalesce(p_data -> 'notifications', '[]'::jsonb)) r
       where coalesce(btrim(r.message), '') <> ''
         and not exists (
           select 1 from public.notifications n
            where n.company_id = cid
              and n.created_at = coalesce(r.created_at, n.created_at)
              and n.message = btrim(r.message)
              and n.kind = coalesce(nullif(btrim(r.kind), ''), 'general')
         );
      get diagnostics v_done = row_count;
      applied := applied || jsonb_build_object('notifications', v_done);
      if v_done < v_in then lost := lost || jsonb_build_object('notifications', v_in - v_done); end if;
    end if;
  exception when others then
    v_err := sqlerrm;
    lost := lost || jsonb_build_object('notifications', v_in);
    reasons := reasons || jsonb_build_object('notifications', v_err);
  end;

  return jsonb_build_object('applied', applied, 'lost', lost, 'reasons', reasons);
end;
$$;
revoke all on function public.restore_logs(jsonb) from public, anon;
grant execute on function public.restore_logs(jsonb) to authenticated;
