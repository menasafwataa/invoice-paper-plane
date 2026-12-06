-- كود الحساب: خانة اختيارية بيكتبها بنفسه (زي 13136) وبتظهر جنب الاسم في هيدر شاشة الطلبية.
-- العملاء والموردين جدولين منفصلين اسمهم customers و suppliers — مفيش جدول اسمه parties.
-- شغّل الملف مرة واحدة في Supabase SQL editor، وآمن لو اتشغّل تاني.
alter table if exists public.customers add column if not exists code text;
alter table if exists public.suppliers add column if not exists code text;

comment on column public.customers.code is 'كود الحساب اللي بيتكتب بإيده (مثال 13136)؛ فاضي يعني مفيش كود.';
comment on column public.suppliers.code is 'كود الحساب اللي بيتكتب بإيده (مثال 13136)؛ فاضي يعني مفيش كود.';
