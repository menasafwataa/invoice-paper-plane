-- A brand-new account had no company.
--
-- handle_new_user_settings() was written to give every signup a one-person company, but nothing ever
-- attached it to auth.users: the repo has the function and no CREATE TRIGGER. So a fresh signup got
-- no companies row and no company_members row, my_company_id() answered null, and every screen that
-- needs the company either refused («لا توجد شركة مرتبطة بالحساب») or failed on a NOT NULL company_id.
--
-- Two things here: attach the trigger that was missing, and a function the app can call to heal an
-- account that signed up while it was missing.

-- 1. The trigger. On a hosted database this can need privileges the editor does not have; a failure
--    here must not take the rest of the file with it, because part 2 covers new accounts anyway.
do $$
begin
  drop trigger if exists on_auth_user_created on auth.users;
  create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user_settings();
exception
  when insufficient_privilege then
    raise notice 'could not attach on_auth_user_created; ensure_my_company() covers new accounts';
end $$;

-- 2. Self-heal for the account that is already stuck, and for anyone whose company row is missing.
--    Returns the caller's company id, creating whatever is absent. Safe to call on every app open:
--    it reads first and writes only when something is missing.
create or replace function public.ensure_my_company()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
  cid uuid;
begin
  -- auth.uid() can throw instead of returning null outside a real session; that must not be an error.
  begin
    uid := auth.uid();
  exception
    when others then
      uid := null;
  end;
  if uid is null then
    raise exception 'no session' using errcode = '42501';
  end if;

  select company_id into cid from public.company_members where user_id = uid limit 1;
  if cid is not null then
    return cid;
  end if;

  insert into public.companies (owner_id) values (uid)
    on conflict (owner_id) do nothing
    returning id into cid;
  if cid is null then
    select id into cid from public.companies where owner_id = uid;
  end if;

  insert into public.company_members (company_id, user_id, role) values (cid, uid, 'owner')
    on conflict (user_id) do nothing;
  insert into public.company_join_codes (company_id) values (cid)
    on conflict (company_id) do nothing;
  insert into public.app_settings (user_id) values (uid)
    on conflict (user_id) do nothing;

  return cid;
end;
$$;

revoke execute on function public.ensure_my_company() from public, anon;
grant execute on function public.ensure_my_company() to authenticated;

-- Not called here: the SQL editor has no signed-in session, and the function is for the app.
-- Once the app opens, it calls select public.ensure_my_company() as the signed-in user and gets a uuid.
