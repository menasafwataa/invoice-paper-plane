#!/usr/bin/env node
/**
 * **حارس المدفوع بيتخطّى بتغيير نوع الفاتورة؟** (مراجعة الفلوس، ١٩ ديسمبر ٢٠٢٦)
 *
 * الحارس كان بيرجع `NEW` قبل فحص المدفوع لما النوع يتغيّر، فمندوب كان يصفّر المدفوع ويغيّر الرقم
 * بتحديث واحد. السكربت ده بيعمل الهجوم فعلًا: بيبني قاعدة كاملة بالميجريشنز، بيعمل شركة ومندوب
 * وفاتورة آجل مدفوعة، وبعدين **بينفّذ التحديث كـ`authenticated`** (مش superuser) وبيقيس النتيجة.
 *
 *   node scripts/pg-paid-guard-check.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = process.cwd();
const files = readFileSync(join(root, "migrations.order"), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
const db = await PGlite.create();
await db.exec(`
create schema if not exists auth; create schema if not exists storage;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
create table if not exists storage.buckets (id text primary key, name text, public boolean default false);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.buckets enable row level security; alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
create or replace function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create or replace function storage.extension(name text) returns text language sql immutable as $$ select split_part((string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)],'.',2) $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'authenticated'::text $$;
create or replace function auth.email() returns text language sql stable as $$ select null::text $$;
grant usage on schema public to anon, authenticated;
-- في Supabase الدور authenticated عنده usage على auth (عشان auth.uid() تشتغل).
grant usage on schema auth to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;
`);
for (const f of files) {
  try { await db.exec(readFileSync(join(root, f), "utf8").replace(/-->\s*statement-breakpoint/g, "")); }
  catch (e) { console.error(`فشل عند ${f}\n${String(e.message).split("\n")[0]}`); process.exit(1); }
}

const owner = "bbbbbbbb-0000-0000-0000-000000000001";
const rep = "bbbbbbbb-0000-0000-0000-000000000002";
await db.exec(`set test.uid = '${owner}'`);
await db.exec(`insert into auth.users (id, email) values ('${owner}','o@example.com')`);
await db.exec(`set test.uid = '${rep}'`);
await db.exec(`insert into auth.users (id, email) values ('${rep}','r@example.com')`);
await db.exec(`set test.uid = '${owner}'`);
const cid = (await db.query(`select id from public.companies where owner_id = '${owner}'`)).rows[0].id;
await db.exec(`
delete from public.company_members where user_id = '${rep}';
delete from public.companies where owner_id = '${rep}';
insert into public.company_members (company_id, user_id, role) values ('${cid}','${rep}','rep') on conflict do nothing;
`);
// فاتورة آجل ١٠٠٠ مدفوعة ٦٠٠، عملها المندوب نفسه (يعني الحارس بيشتغل عليها — مش admin).
await db.exec(`set test.uid = '${rep}'`);
const inv = (await db.query(
  `insert into public.invoices (company_id, user_id, created_by, invoice_type, party_name, total, paid_amount, number)
   values ('${cid}','${rep}','${rep}','credit_sale','عميل',1000,600,'ق-50001') returning id`,
)).rows[0].id;

/** محاولة تحديث **كـauthenticated** جوه معاملة بتترجع: النتيجة "اتقبلت" أو نص الرفض. */
const attempt = async (sql) => {
  await db.exec("begin");
  try {
    await db.exec("set local role authenticated");
    await db.exec(`set local test.uid = '${rep}'`);
    await db.exec(sql);
    const row = (await db.query(`select paid_amount, number, invoice_type from public.invoices where id = '${inv}'`)).rows[0];
    return { accepted: true, row };
  } catch (e) {
    return { accepted: false, error: String(e.message).split("\n")[0] };
  } finally {
    await db.exec("rollback");
  }
};

const out = {
  // ١) تصفير المدفوع لوحده — لازم يترفض
  zeroPaidAlone: await attempt(`update public.invoices set paid_amount = 0 where id = '${inv}'`),
  // ٢) الهجوم: تصفير المدفوع + تغيير النوع + رقم جديد في تحديث واحد — لازم يترفض
  zeroPaidWithTypeAndNumber: await attempt(
    `update public.invoices set paid_amount = 0, invoice_type = 'cash_sale', number = 'ق-149999' where id = '${inv}'`,
  ),
  // ٣) الهجوم بدون تغيير النوع: تصفير + رقم جديد — لازم يترفض
  zeroPaidWithNumber: await attempt(`update public.invoices set paid_amount = 0, number = 'ق-149999' where id = '${inv}'`),
  // ٤) تغيير الرقم لوحده — لازم يترفض
  numberAlone: await attempt(`update public.invoices set number = 'ق-149999' where id = '${inv}'`),
  // ٥) تحويل النوع بالطريقة الشرعية (المدفوع صفر) — لازم يتقبل
  legalKindChange: await attempt(`update public.invoices set invoice_type = 'cash_sale', paid_amount = 1000 where id = '${inv}'`),
  // ٦) تحويل لكاش بمدفوع صفر — لازم يترفض (تصفير المدفوع بثوب تاني)
  cashWithZeroPaid: await attempt(`update public.invoices set invoice_type = 'cash_sale', paid_amount = 0 where id = '${inv}'`),
  // ٧) زيادة المدفوع — مسموحة (مش تقليل)
  raisePaid: await attempt(`update public.invoices set paid_amount = 900 where id = '${inv}'`),
};
const refused = (r) => r.accepted === false;
console.log(JSON.stringify({
  ...out,
  verdict: {
    zeroPaidAloneRefused: refused(out.zeroPaidAlone),
    exploitRefused: refused(out.zeroPaidWithTypeAndNumber),
    zeroWithNumberRefused: refused(out.zeroPaidWithNumber),
    numberAloneRefused: refused(out.numberAlone),
    legalKindChangeAccepted: out.legalKindChange.accepted === true,
    cashWithZeroPaidRefused: refused(out.cashWithZeroPaid),
    raisePaidAccepted: out.raisePaid.accepted === true,
  },
}, null, 2));
