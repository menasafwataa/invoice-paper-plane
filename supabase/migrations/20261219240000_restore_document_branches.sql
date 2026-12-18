-- 20261219240000_restore_document_branches.sql
-- ١٩ ديسمبر ٢٠٢٦ — الاسترجاع كان بيضيّع فرع كل مستند.
--
-- `restore_backup_v2` بتكتب الفواتير والسندات من غير `branch_id`، فالعمود بياخد `my_branch_id()` —
-- يعني الفرع النشط على جهاز اللي بيعمل الاسترجاع. ملف فيه مستندات على فرعين (٤ + ٢) بيرجع كله
-- على فرع واحد (٦ + ٠)، وتقارير الفروع بتطلع غلط من أول استرجاع.
--
-- `restore_extra_v2` بتعمل الفروع بالاسم، فالدالة اللي تحت بتستخدم نفس المطابقة (بالاسم) وترجّع
-- كل فاتورة وسند لفرعه. بتتنادى **بعد** `restore_extra_v2` لأن الفروع بتتكتب هناك.
--
-- تعريف دالة وصلاحيات بس: مفيش داتا بتتغيّر، وآمن لو اتشغّل أكتر من مرة.

-- ============================================================
-- ١) فرع كل مستند بيرجع بالاسم
-- ============================================================
create or replace function public.restore_document_branches(p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  n_inv integer := 0;
  n_pay integer := 0;
  v_unmapped integer := 0;
  v_map integer := 0;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if cid is null or not public.is_company_admin(cid) then
    raise exception 'only the owner or a manager can restore a backup';
  end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'invalid backup'; end if;
  if to_regclass('public.branches') is null then
    return jsonb_build_object('invoices', 0, 'payments', 0, 'unmapped', 0, 'mapped', 0);
  end if;

  -- فرع الملف ← فرع الحساب ده، بالاسم. الاسم المتكرر بياخد الأقدم.
  update public.invoices i
     set branch_id = m.branch_id
    from jsonb_populate_recordset(null::public.invoices, coalesce(p_data -> 'invoices', '[]'::jsonb)) r
    join (
      select distinct on (s.id) s.id as file_id, d.id as branch_id
        from jsonb_populate_recordset(null::public.branches, coalesce(p_data -> 'branches', '[]'::jsonb)) s
        join public.branches d on d.company_id = cid and btrim(d.name) = btrim(s.name)
       where s.id is not null and coalesce(btrim(s.name), '') <> ''
       order by s.id, d.created_at, d.id
    ) m on m.file_id = r.branch_id
   where i.id = r.id and i.company_id = cid and i.branch_id is distinct from m.branch_id;
  get diagnostics n_inv = row_count;

  update public.payments p
     set branch_id = m.branch_id
    from jsonb_populate_recordset(null::public.payments, coalesce(p_data -> 'payments', '[]'::jsonb)) r
    join (
      select distinct on (s.id) s.id as file_id, d.id as branch_id
        from jsonb_populate_recordset(null::public.branches, coalesce(p_data -> 'branches', '[]'::jsonb)) s
        join public.branches d on d.company_id = cid and btrim(d.name) = btrim(s.name)
       where s.id is not null and coalesce(btrim(s.name), '') <> ''
       order by s.id, d.created_at, d.id
    ) m on m.file_id = r.branch_id
   where p.id = r.id and p.company_id = cid and p.branch_id is distinct from m.branch_id;
  get diagnostics n_pay = row_count;

  select count(*) into v_map
    from (
      select distinct on (s.id) s.id
        from jsonb_populate_recordset(null::public.branches, coalesce(p_data -> 'branches', '[]'::jsonb)) s
        join public.branches d on d.company_id = cid and btrim(d.name) = btrim(s.name)
       where s.id is not null and coalesce(btrim(s.name), '') <> ''
       order by s.id, d.created_at, d.id
    ) mapped;

  -- مستندات على فرع مش موجود في الحساب ده ومفيش فرع بنفس الاسم: بتفضل على فرع الحساب الافتراضي،
  -- والعدد بيترجع عشان الشاشة تقوله بدل ما الفرع يضيع في صمت.
  select count(*) into v_unmapped
    from (
      select r.branch_id from jsonb_populate_recordset(null::public.invoices, coalesce(p_data -> 'invoices', '[]'::jsonb)) r
      union all
      select r.branch_id from jsonb_populate_recordset(null::public.payments, coalesce(p_data -> 'payments', '[]'::jsonb)) r
    ) docs
   where docs.branch_id is not null
     and not exists (
       select 1
         from jsonb_populate_recordset(null::public.branches, coalesce(p_data -> 'branches', '[]'::jsonb)) s
         join public.branches d on d.company_id = cid and btrim(d.name) = btrim(s.name)
        where s.id = docs.branch_id
     );

  return jsonb_build_object('invoices', n_inv, 'payments', n_pay, 'unmapped', v_unmapped, 'mapped', v_map);
end;
$$;
revoke all on function public.restore_document_branches(jsonb) from public, anon;
grant execute on function public.restore_document_branches(jsonb) to authenticated;
