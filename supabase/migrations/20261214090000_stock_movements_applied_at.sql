-- وقت التطبيق (applied_at): الحركة بتتكتب على الجهاز في لحظة، وبتتطبق على القاعدة في لحظة تانية.
--
-- المشكلة: الجرد اللي بيتكتب أوفلاين الساعة ٠٨:٣٩ بيوصل القاعدة الساعة ١٠:٠٥. الشاشة كانت بترتب
-- وبتعرض created_at، فالسطر كان بيطلع فوق فاتورة ١٠:٠٠ وهو متطبق بعدها، والعمود الزمني كان بيقرا
-- مقلوب (١٠:٠٠ → ٠٨:٣٩ → ١٠:٣٠) والسلسلة مكسورة.
--
-- العمود nullable من غير default على مستوى القاعدة: القيمة بتيجي من التطبيق صراحةً وقت التنفيذ
-- الفعلي (وقت الـflush للأوفلاين)، مش من ساعة السيرفر.
--
-- **قبل تشغيل الملف ده لازم باكنب للسطور الموجودة**: select * from public.stock_movements;
-- (الباكنب مسؤولية من بيشغّل الميجريشن، مش الملف ده.)

alter table public.stock_movements add column if not exists applied_at timestamptz;

-- السطور القديمة: مفيش وقت تطبيق مسجل، وأفضل تقدير متاح هو وقت الكتابة. الحركات اللي بتتعمل
-- أونلاين الاتنين فيها متساويين فعلاً، فالتقدير ده دقيق في أغلب الحالات ومعلوم في الباقي.
update public.stock_movements set applied_at = created_at where applied_at is null;

comment on column public.stock_movements.applied_at is
  'وقت ما الحركة اتنفذت على القاعدة فعلاً. للحركات الأوفلاين مختلف عن created_at (وقت الكتابة على الجهاز).';

create index if not exists stock_movements_applied_at_idx
  on public.stock_movements (product_id, applied_at);
