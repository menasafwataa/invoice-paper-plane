-- جلسة واحدة لكل حساب: أي جهاز يسجّل الدخول بيستولي على الصف، والجهاز القديم بيعرف إنه اتطرد لما يقرأ الصف.

create table if not exists public.user_active_session (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_id text not null,
  device_label text,
  claimed_at timestamptz not null default now()
);

alter table public.user_active_session enable row level security;

drop policy if exists "read own active session" on public.user_active_session;
create policy "read own active session" on public.user_active_session
  for select to authenticated
  using (user_id = auth.uid());

grant select on public.user_active_session to authenticated;

-- الكتابة من الجهاز نفسه، ومن غير service-role: الدالة بتاخد auth.uid() من الجلسة.
create or replace function public.claim_session(p_session_id text, p_device text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if p_session_id is null or length(p_session_id) = 0 then
    raise exception 'session id is required';
  end if;
  insert into public.user_active_session (user_id, session_id, device_label, claimed_at)
  values (auth.uid(), p_session_id, left(coalesce(p_device, ''), 60), now())
  on conflict (user_id) do update
    set session_id = excluded.session_id,
        device_label = excluded.device_label,
        claimed_at = now();
end;
$$;

revoke all on function public.claim_session(text, text) from public;
grant execute on function public.claim_session(text, text) to authenticated;
