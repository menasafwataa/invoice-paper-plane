#!/usr/bin/env node
/**
 * يثبت إصلاحين في المخزون على قاعدة حقيقية (PGlite):
 *
 * ١) **حذف صنف فيه بضاعة** — كان بيمسح الكمية وقيمتها بصمت (`product_stock ... on delete cascade`
 *    بلا أي حارس على `products`). دلوقتي السيرفر بيرفض برسالة فيها الكمية والقيمة.
 *
 * ٢) **فرق الجرد** — كان بيتحمّل على المخزن الرئيسي مهما كان اللي اتعدّ فيه. دلوقتي الجرد بيروح
 *    المخزن اللي اتعدّ فيه، وجرد الشركة (أكثر من مخزن) بيروح دلو «من غير مخزن» — والكمية والحركة
 *    في نداء واحد، فإعادة الإرسال ما بتطبّقش الجرد تاني.
 *
 *   node scripts/pg-stock-count-check.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = process.cwd();
const files = readFileSync(join(root, "migrations.order"), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
const db = await PGlite.create();
await db.exec(`
create schema if not exists auth;
create schema if not exists storage;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
create table if not exists storage.buckets (id text primary key, name text, public boolean default false);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
create or replace function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create or replace function storage.extension(name text) returns text language sql immutable as $$ select split_part((string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)],'.',2) $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'authenticated'::text $$;
create or replace function auth.email() returns text language sql stable as $$ select null::text $$;
grant usage on schema public to anon, authenticated;
`);
for (const [i, f] of files.entries()) {
  try { await db.exec(readFileSync(join(root, f), "utf8").replace(/-->\s*statement-breakpoint/g, "")); }
  catch (e) { console.error(`فشل عند ${i + 1}/${files.length}: ${f}\n${String(e?.message ?? e).split("\n")[0]}`); process.exit(1); }
}

const uid = "77777777-7777-7777-7777-777777777777";
await db.exec(`set test.uid = '${uid}'`);
await db.exec(`insert into auth.users (id, email) values ('${uid}','stock@example.com')`);
const cid = (await db.query(`select id from public.companies where owner_id = '${uid}'`)).rows[0].id;
const main = (await db.query(`select id from public.warehouses where company_id = '${cid}' and kind = 'main'`)).rows[0].id;
const branch = (await db.query(`insert into public.branches (company_id, name) values ('${cid}','فرع أ') returning id`)).rows[0].id;
const shelf = (await db.query(`insert into public.warehouses (company_id, name, kind, branch_id) values ('${cid}','رفّ فرع أ','vehicle','${branch}') returning id`)).rows[0].id;
// الرئيسي ١٠٠، رفّ فرع أ ٥٠، والإجمالي ١٥٠.
const pid = (await db.query(`insert into public.products (company_id, user_id, created_by, name, qty, cost_price) values ('${cid}','${uid}','${uid}','شاي ٢٥٠جم',0,45) returning id`)).rows[0].id;
await db.exec(`select public._apply_stock('${pid}','${main}',100)`);
await db.exec(`select public._apply_stock('${pid}','${shelf}',50)`);
await db.exec(`update public.products set qty = 150 where id = '${pid}'`);

const stockOf = async () => {
  const r = await db.query(`select w.name, w.kind, ps.qty from public.product_stock ps join public.warehouses w on w.id = ps.warehouse_id where ps.product_id = '${pid}' order by w.name`);
  return r.rows;
};
const totalOf = async () => Number((await db.query(`select qty from public.products where id = '${pid}'`)).rows[0].qty);
const movements = async () => (await db.query(`select count(*)::int n from public.stock_movements where product_id = '${pid}'`)).rows[0].n;

const before = { stock: await stockOf(), total: await totalOf() };

// ---- ٢) جرد الشركة: ١٣٠ بدل ١٥٠، والنقص ٢٠ اتلقى على رفّ فرع أ ----
const clientId = "11111111-2222-3333-4444-555555555555";
const applied = (await db.query(`select * from public.apply_stock_count('${pid}', 130, 150, null, '${clientId}', '2026-12-18')`)).rows[0];
const afterCount = { applied, stock: await stockOf(), total: await totalOf(), movements: await movements() };
// إعادة الإرسال بنفس معرّف الطابور: مفيش تطبيق تاني.
const replay = (await db.query(`select * from public.apply_stock_count('${pid}', 130, 150, null, '${clientId}', '2026-12-18')`)).rows[0];
const afterReplay = { replay, stock: await stockOf(), total: await totalOf(), movements: await movements() };

// ---- ١) حذف صنف فيه بضاعة ----
let deleteWithStock = "لم يُرفض";
try { await db.exec(`delete from public.products where id = '${pid}'`); }
catch (e) { deleteWithStock = String(e?.message ?? e).split("\n")[0]; }
const stillThere = (await db.query(`select count(*)::int n from public.products where id = '${pid}'`)).rows[0].n;

// ---- حذف بعد التصفير: مسموح ----
await db.exec(`select public._apply_stock('${pid}','${main}',-100)`);
await db.exec(`select public._apply_stock('${pid}','${shelf}',-50)`);
await db.exec(`select public._apply_stock('${pid}',(select id from public.warehouses where company_id='${cid}' and kind='unplaced'),20)`);
await db.exec(`update public.products set qty = 0 where id = '${pid}'`);
let deleteAtZero = "اتحذف";
try { await db.exec(`delete from public.products where id = '${pid}'`); }
catch (e) { deleteAtZero = `اترفض: ${String(e?.message ?? e).split("\n")[0]}`; }

console.log(JSON.stringify({ before, afterCount, afterReplay, deleteWithStock, stillThere, deleteAtZero }, null, 2));
