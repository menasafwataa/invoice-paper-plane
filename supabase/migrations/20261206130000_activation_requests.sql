-- طلبات التفعيل من داخل البرنامج.
--
-- المندوب بيدوس «اطلب التفعيل» في شاشة الاشتراك، فالطلب بيتسجل هنا بكود قصير بيتقري بالتليفون،
-- وإحنا بنشوف كل الطلبات في شاشة واحدة وبنعلّم الطلب «اتفعّل» بعد ما التحويل يوصل.
--
-- آمن إن الملف يتشغّل أكتر من مرة.

create table if not exists public.activation_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid references public.companies(id) on delete set null,
  company_name text not null default '',
  phone text not null default '',
  device_fingerprint text not null default '',
  request_code text not null,
  status text not null default 'pending',
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  handled_at timestamptz,
  handled_by uuid references auth.users(id) on delete set null
);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'activation_requests_status_check') then
    alter table public.activation_requests
      add constraint activation_requests_status_check check (status in ('pending', 'activated', 'rejected'));
  end if;
end $$;

create index if not exists activation_requests_created_idx on public.activation_requests (created_at desc);
create index if not exists activation_requests_user_idx on public.activation_requests (user_id, created_at desc);
create unique index if not exists activation_requests_code_key on public.activation_requests (upper(request_code));

-- كود قصير بيتقري بالتليفون: ٦ حروف من غير 0/O/1/I، ومش بيتكرر.
create or replace function public.new_request_code()
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  i int;
  attempt int;
begin
  for attempt in 1..40 loop
    candidate := '';
    for i in 1..6 loop
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    if not exists (select 1 from public.activation_requests r where upper(r.request_code) = candidate) then
      return candidate;
    end if;
  end loop;
  return candidate;
end $$;

alter table public.activation_requests alter column request_code set default public.new_request_code();

-- حسابات صاحب البرنامج: هي اللي بتشوف كل الطلبات وتغيّر حالتها.
create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid())
$$;
revoke execute on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

-- الطلب بيتسجل باسم صاحبه بس، وصاحبه بيشوفه، وصاحب البرنامج بيشوف الكل ويغيّر الحالة.
alter table public.activation_requests enable row level security;

drop policy if exists activation_requests_insert_own on public.activation_requests;
create policy activation_requests_insert_own on public.activation_requests
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists activation_requests_select_own on public.activation_requests;
create policy activation_requests_select_own on public.activation_requests
  for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin());

drop policy if exists activation_requests_admin_update on public.activation_requests;
create policy activation_requests_admin_update on public.activation_requests
  for update to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

grant select, insert, update on public.activation_requests to authenticated;
grant all on public.activation_requests, public.platform_admins to service_role;

-- بعد ما تشغّل الملف: بدّل البريد ده ببريد حسابك أنت (اللي بتدخل بيه على البرنامج) وشغّل السطر.
-- لو سبته زي ما هو، مفيش حد هيشوف شاشة الطلبات.
insert into public.platform_admins (user_id, note)
select u.id, u.email from auth.users u
where lower(u.email) = lower('YOUR-EMAIL-HERE')
on conflict (user_id) do nothing;

-- للتأكد بعد التشغيل: لازم يطلع رقم أكبر من صفر.
select count(*) as platform_admins from public.platform_admins;
