-- سجل دائم لكل استيراد: كام دفعة كان متوقع، وكام واحدة اتثبتت فعلاً.
--
-- المشكلة: لو الاستيراد وقف في النص، الأثر الوحيد كان صفوف import_staging، وبتتمسح مع كل دفعة
-- بتتثبت، فمفيش حاجة تفضل تقول بعدها إن الاستيراد ناقص ولا كام واحد ناقص.
--
-- الملف ده بيضيف جدول ودالتين جداد بس. **مش بيلمس** commit_legacy_chunk ولا commit_legacy_finalize
-- ولا أي دالة موجودة، فالنسخة اللي شغالة على القاعدة ما بتتغيرش.
--
-- إزاي بيتحسب «اتثبت كام» من غير ما نلمس دالة التثبيت: المتوقع بيتسجل مرة واحدة عند البداية،
-- والباقي = صفوف import_staging اللي لسه ما اتكتبتش لنفس الدفعة. يعني
--     اتثبت = المتوقع − الباقي
-- وده بيتحسب وقت القراءة، فمستحيل يختلف عن الواقع ومستحيل يتنسى تحديثه.
--
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

create table if not exists public.import_ledger (
  batch_id uuid primary key,
  company_id uuid not null,
  user_id uuid not null,
  kind text not null default 'legacy',
  -- الدفعات المتوقعة لكل نوع: { "invoices": 18, "invoice_items": 44 }
  expected_chunks jsonb not null default '{}'::jsonb,
  -- الصفوف المتوقعة لكل نوع: { "invoices": 6858 }
  expected_rows jsonb not null default '{}'::jsonb,
  total_chunks integer not null default 0,
  -- running | finished | failed | abandoned
  status text not null default 'running',
  last_error text,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);

comment on table public.import_ledger is 'سجل كل استيراد: المتوقع من الدفعات، وحالته، وآخر خطأ. الباقي بيتقرأ من import_staging وقت الطلب.';

alter table public.import_ledger enable row level security;

drop policy if exists import_ledger_read on public.import_ledger;
create policy import_ledger_read on public.import_ledger
  for select to authenticated
  using (user_id = auth.uid() or public.is_company_admin(company_id));

drop policy if exists import_ledger_admin_write on public.import_ledger;
create policy import_ledger_admin_write on public.import_ledger
  for all to authenticated
  using (public.is_company_admin(company_id))
  with check (public.is_company_admin(company_id));

grant select on public.import_ledger to authenticated;
revoke insert, update, delete on public.import_ledger from anon;

-- بيتنادى مرة واحدة عند بداية التثبيت، بالمتوقع من الدفعات والصفوف.
create or replace function public.import_ledger_start(
  p_batch uuid,
  p_kind text,
  p_expected_chunks jsonb,
  p_expected_rows jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_total integer;
begin
  if v_uid is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;
  if v_company is null or not public.is_company_admin(v_company) then
    raise exception 'السجل ده لصاحب الحساب أو المدير بس';
  end if;
  select coalesce(sum(value::int), 0) into v_total from jsonb_each_text(coalesce(p_expected_chunks, '{}'::jsonb));

  insert into public.import_ledger (batch_id, company_id, user_id, kind, expected_chunks, expected_rows, total_chunks, status, started_at, updated_at)
  values (p_batch, v_company, v_uid, coalesce(p_kind, 'legacy'), coalesce(p_expected_chunks, '{}'::jsonb),
          coalesce(p_expected_rows, '{}'::jsonb), v_total, 'running', now(), now())
  on conflict (batch_id) do update
     set expected_chunks = excluded.expected_chunks,
         expected_rows = excluded.expected_rows,
         total_chunks = excluded.total_chunks,
         status = case when public.import_ledger.status = 'finished' then public.import_ledger.status else 'running' end,
         updated_at = now()
   where public.import_ledger.company_id = v_company;

  return jsonb_build_object('batch_id', p_batch, 'total_chunks', v_total, 'status', 'running');
end;
$$;

-- بيتنادى في الآخر: نجح، فشل، أو اتساب.
create or replace function public.import_ledger_finish(
  p_batch uuid,
  p_status text,
  p_error text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_status text := case when p_status in ('finished', 'failed', 'abandoned') then p_status else 'failed' end;
begin
  if v_uid is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;
  if v_company is null or not public.is_company_admin(v_company) then
    raise exception 'السجل ده لصاحب الحساب أو المدير بس';
  end if;

  update public.import_ledger
     set status = v_status,
         last_error = left(coalesce(p_error, ''), 300),
         finished_at = now(),
         updated_at = now()
   where batch_id = p_batch and company_id = v_company;

  return jsonb_build_object('batch_id', p_batch, 'status', v_status);
end;
$$;

-- اللي بيتقرأ بعدين: المتوقع، الباقي في الـstaging، والمتثبت = الفرق.
create or replace function public.import_ledger_report(p_batch uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_row public.import_ledger;
  v_remaining jsonb;
  v_committed jsonb;
begin
  if v_uid is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;
  if v_company is null or not public.is_company_admin(v_company) then
    raise exception 'السجل ده لصاحب الحساب أو المدير بس';
  end if;

  select * into v_row from public.import_ledger where batch_id = p_batch and company_id = v_company;
  if v_row.batch_id is null then
    return jsonb_build_object('found', false, 'batch_id', p_batch);
  end if;

  select coalesce(jsonb_object_agg(s.target, s.chunks), '{}'::jsonb) into v_remaining
    from (select target, count(*)::int as chunks
            from public.import_staging
           where batch_id = p_batch and company_id = v_company
           group by target) s;

  select coalesce(jsonb_object_agg(e.key, greatest(0, (e.value)::int - coalesce((v_remaining ->> e.key)::int, 0))), '{}'::jsonb)
    into v_committed
    from jsonb_each_text(v_row.expected_chunks) e;

  return jsonb_build_object(
    'found', true,
    'batch_id', v_row.batch_id,
    'kind', v_row.kind,
    'status', v_row.status,
    'total_chunks', v_row.total_chunks,
    'expected_chunks', v_row.expected_chunks,
    'expected_rows', v_row.expected_rows,
    'remaining_chunks', v_remaining,
    'committed_chunks', v_committed,
    'started_at', v_row.started_at,
    'finished_at', v_row.finished_at,
    'last_error', v_row.last_error
  );
end;
$$;

revoke all on function public.import_ledger_start(uuid, text, jsonb, jsonb) from public, anon;
revoke all on function public.import_ledger_finish(uuid, text, text) from public, anon;
revoke all on function public.import_ledger_report(uuid) from public, anon;
grant execute on function public.import_ledger_start(uuid, text, jsonb, jsonb) to authenticated;
grant execute on function public.import_ledger_finish(uuid, text, text) to authenticated;
grant execute on function public.import_ledger_report(uuid) to authenticated;
