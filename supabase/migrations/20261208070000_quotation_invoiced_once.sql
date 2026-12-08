-- عرض السعر بيتحوّل لفاتورة مرة واحدة.
--
-- ليه: عرض السعر ما كانش بيسجّل إنه اتحوّل، فالزر بيفضل زي ما هو، ودوسة تانية بتعمل فاتورة
-- تانية لنفس البيعة — والعميل يتسجل عليه المبلغ مرتين. نفس اللي اتعمل في الطلبية.
--
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

alter table public.quotations add column if not exists invoice_id uuid references public.invoices(id) on delete set null;

comment on column public.quotations.invoice_id is 'الفاتورة اللي العرض اتحوّل لها، عشان ما يتحوّلش مرتين.';
