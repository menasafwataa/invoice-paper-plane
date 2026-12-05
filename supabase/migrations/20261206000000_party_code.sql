-- كود الحساب: خانة اختيارية بيكتبها بنفسه (زي 13136) وبتظهر جنب الاسم في هيدر شاشة الطلبية.
-- شغّل الملف مرة واحدة في Supabase SQL editor، وآمن لو اتشغّل تاني.
alter table public.parties add column if not exists code text;

comment on column public.parties.code is 'كود الحساب اللي بيتكتب بإيده (مثال 13136)؛ فاضي يعني مفيش كود.';
