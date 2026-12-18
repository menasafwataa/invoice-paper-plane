-- بصمة البيانات: وقت بيتغير لما البيانات تتغير من أساسها (استيراد من برنامج تاني، أو مسح البيانات).
--
-- ليه: نسخة محفوظة على الموبايل قبل الاستيراد فيها أرقام قديمة (أرصدة افتتاحية، فواتير)، ولما
-- بترجع للشاشة بتتعرض كإنها حالية. الشاشة بتخزّن البصمة اللي النسخة اتكتبت تحتها، ولو البصمة
-- اللي على السيرفر مختلفة، النسخة بتترمي بدل ما تتعرض.
--
-- الملف ده بيضيف بس: عمود ودالتين جداد، ومش بيعيد كتابة أي دالة موجودة عندك.
-- (النسخة اللي قبله كانت بتعيد كتابة دالتين موجودتين، وواحدة منهم نوع الإرجاع بتاعها عندك مختلف،
--  فالسكربت وقف كله. دوالك بتاعة الاستيراد والمسح بتفضل زي ما هي بالظبط.)
--
-- مين بيبصم: التطبيق نفسه بينادي public.bump_data_epoch() بعد ما الاستيراد يخلص وبعد مسح البيانات.
--
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني أو لو نصّه اتشغّل قبل كده.

alter table public.companies add column if not exists data_epoch timestamptz not null default now();

create or replace function public.data_epoch()
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select c.data_epoch from public.companies c where c.id = public.my_company_id()),
    now()
  );
$$;

create or replace function public.bump_data_epoch()
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  cid uuid := public.my_company_id();
begin
  if cid is null then
    return;
  end if;
  update public.companies set data_epoch = now() where id = cid;
end;
$$;

revoke execute on function public.data_epoch() from public, anon;
grant execute on function public.data_epoch() to authenticated;
revoke execute on function public.bump_data_epoch() from public, anon;
grant execute on function public.bump_data_epoch() to authenticated;
