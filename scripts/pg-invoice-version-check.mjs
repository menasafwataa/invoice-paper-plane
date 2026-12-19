#!/usr/bin/env node
/** تعديل نفس الفاتورة من جهازين: نسخة قديمة بتترفض قبل أي كتابة (١٩ ديسمبر ٢٠٢٦). */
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
grant usage on schema auth to anon, authenticated; grant execute on all functions in schema auth to anon, authenticated;
`);
for (const f of files) { try { await db.exec(readFileSync(join(root, f), "utf8").replace(/-->\s*statement-breakpoint/g, "")); } catch (e) { console.error(`فشل عند ${f}\n${String(e.message).split("\n")[0]}`); process.exit(1); } }
const owner = "eeeeeeee-0000-0000-0000-000000000001";
await db.exec(`set test.uid = '${owner}'`);
await db.exec(`insert into auth.users (id, email) values ('${owner}','o@example.com')`);
const cid = (await db.query(`select id from public.companies where owner_id = '${owner}'`)).rows[0].id;
await db.exec(`insert into public.products (company_id, user_id, created_by, name, qty, cost_price, sale_price) values ('${cid}','${owner}','${owner}','صنف',100,10,20)`);
const pid = (await db.query(`select id from public.products where company_id = '${cid}' limit 1`)).rows[0].id;
const inv = (await db.query(`insert into public.invoices (company_id, user_id, created_by, invoice_type, party_name, total, paid_amount)
   values ('${cid}','${owner}','${owner}','credit_sale','عميل',200,0) returning id, updated_at`)).rows[0];
await db.exec(`insert into public.invoice_items (invoice_id, product_id, product_name, qty, unit_factor, total) values ('${inv.id}','${pid}','صنف',10,1,200)`);
const payload = (total) => JSON.stringify({ invoice_type: "credit_sale", party_name: "عميل", total, paid_amount: 0, discount: 0, notes: null });
const items = JSON.stringify([{ product_id: pid, product_name: "صنف", qty: 10, unit_factor: 1, price: 20, discount: 0, total: 200 }]);
const edit = async (expected, total) => {
  try {
    await db.query(`select public.update_invoice_v2($1,$2::jsonb,$3::jsonb,$4)`, [inv.id, payload(total), items, expected]);
    return "اتقبل";
  } catch (e) { return String(e.message).split("\n")[0]; }
};
const out = {};
// الجهاز الأول: النسخة اللي فتحها = نسخة الصف الحالية.
out["١ الجهاز الأول (نسخته صح)"] = await edit(inv.updated_at, 200);
// الجهاز التاني عدّل بعد كده (تعديل مباشر = سيرفر تاني بيحفظ).
await db.exec(`update public.invoices set notes = 'تعديل الجهاز التاني' where id = '${inv.id}'`);
const after = (await db.query(`select updated_at from public.invoices where id = '${inv.id}'`)).rows[0].updated_at;
out["٢ الوقت اتغيّر بعد تعديل الجهاز التاني"] = after > inv.updated_at;
// نفس الجهاز الأول بيحفظ بنسخته القديمة → لازم يترفض.
out["٣ الجهاز الأول (نسخة قديمة)"] = await edit(inv.updated_at, 200);
out["٤ الفاتورة ما اتلمستش"] = (await db.query(`select notes, total from public.invoices where id = '${inv.id}'`)).rows[0];
// بعد ما فتح النسخة الجديدة → يعدّل عادي.
out["٥ الجهاز الأول (بعد ما فتح النسخة الجديدة)"] = await edit(after, 200);
// نداء من غير نسخة (تعديل خارج من طابور أوفلاين) بيعدّي.
out["٦ نداء من غير نسخة (أوفلاين)"] = await edit(null, 200);
console.log(JSON.stringify(out, null, 2));
