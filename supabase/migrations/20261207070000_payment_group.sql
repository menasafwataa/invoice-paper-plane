-- سند تحصيل واحد ممكن يتقسم على أكتر من طريقة دفع: جزء نقدي، جزء إنستا باي، جزء محفظة.
--
-- الطريقة اللي اتختارت: كل جزء صف في public.payments بطريقته ومبلغه ومرجعه، وكل الأجزاء بتشترك في
-- group_id واحد، فالسند يفضل مستند واحد — بيتطبع ويتعدل ويتحذف كوحدة واحدة، ومجموع أجزائه هو مبلغه.
-- المجموع اللي بينزل على رصيد العميل هو مجموع الصفوف زي ما هو، فمفيش أي حساب جديد.
--
-- الأعمدة القديمة ما بتتغيّرش: الصفوف القديمة group_id بتاعها null، وكل واحد فيها سند لوحده زي الأول.
-- شغّله مرة واحدة في محرر SQL. آمن لو اتشغّل تاني.

alter table public.payments add column if not exists group_id uuid;

comment on column public.payments.group_id is
  'The voucher this part belongs to. Parts of one split collection share it; null means the row is a whole voucher by itself.';

-- البحث عن أجزاء السند الواحد بيروح على الفهرس ده مباشرة.
create index if not exists payments_group_id_idx on public.payments (group_id) where group_id is not null;
