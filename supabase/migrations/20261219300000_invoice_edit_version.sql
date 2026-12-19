-- **تعديل نفس الفاتورة من جهازين: آخر واحد يكسب بلا إشعار** (مراجعة الأوفلاين، ١٩ ديسمبر ٢٠٢٦).
--
-- جهازين فتحوا نفس الفاتورة، كل واحد عدّل وحفظ: التاني بيمسح شغل الأول في صمت، والشاشة بتقول
-- «اتحفظت». القرار (المنسّق، ١٩ ديسمبر ٢٠٢٦): **الرفض الواضح** — مش دمج. الدمج في فاتورة فلوس
-- بيخلّي المستخدم مش متأكد هو شاف إيه.
--
-- الطريقة: عمود `updated_at` على الفاتورة (بيتحدّث مع كل تعديل)، ودالة `update_invoice_v2` بتقارن
-- اللي الجهاز فتحه باللي على السيرفر قبل ما تنادي `update_invoice` الأصلية — يعني **مفيش نسخة
-- تانية من جسم التعديل**، مجرد بوابة قبله.
alter table public.invoices add column if not exists updated_at timestamptz;
update public.invoices set updated_at = created_at where updated_at is null;
alter table public.invoices alter column updated_at set default now();

create or replace function public.touch_invoice_updated_at()
returns trigger language plpgsql as $$
begin
  NEW.updated_at := now();
  return NEW;
end $$;

drop trigger if exists touch_invoice_updated_at on public.invoices;
create trigger touch_invoice_updated_at before update on public.invoices
  for each row execute function public.touch_invoice_updated_at();

/**
 * تعديل فاتورة بشرط إنها ما اتغيّرتش من ساعة ما الجهاز فتحها.
 * `p_expected` = `updated_at` اللي الجهاز شايفه. `null` = نسخة قديمة من التطبيق ما بتبعتش
 * النسخة، فبنعدّي (مفيش حماية، ومفيش رفض كاذب).
 */
create or replace function public.update_invoice_v2(p_id uuid, p_invoice jsonb, p_items jsonb, p_expected timestamptz)
returns public.invoices
language plpgsql security invoker set search_path = public as $$
declare
  cid uuid := public.my_company_id();
  v_now timestamptz;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if cid is null then raise exception 'no company'; end if;
  select updated_at into v_now from public.invoices where id = p_id and company_id = cid;
  if not found then raise exception 'invoice not found'; end if;
  if p_expected is not null and v_now is not null and v_now > p_expected + interval '1 millisecond' then
    raise exception 'الفاتورة دي اتعدلت على جهاز تاني بعد ما فتحتها. افتحها من جديد وشوف آخر نسخة قبل ما تعدل.'
      using errcode = 'serialization_failure';
  end if;
  return public.update_invoice(p_id, p_invoice, p_items);
end $$;
revoke all on function public.update_invoice_v2(uuid, jsonb, jsonb, timestamptz) from public, anon;
grant execute on function public.update_invoice_v2(uuid, jsonb, jsonb, timestamptz) to authenticated;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='invoices' and column_name='updated_at') then
    raise exception 'عمود updated_at مش موجود';
  end if;
  if not exists (select 1 from pg_trigger where tgname='touch_invoice_updated_at') then
    raise exception 'trigger تحديث الوقت مش متثبت';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='update_invoice_v2') then
    raise exception 'update_invoice_v2 مش موجودة';
  end if;
end $$;
