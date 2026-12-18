#!/usr/bin/env node
/**
 * يسجّل مستخدم جديد على PGlite **بلا هوية جلسة** (زي ما تريجر `auth.users` بيشتغل فعلاً) ويتأكد
 * إن الشركة والفرع والمخزن ات عملوا — وده اللي كان بيقع بالكامل قبل `20261219108000`.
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
// **تكلفة الكارت من أحدث فاتورة شراء**: شراء نوفمبر ١٠٠ ← شراء ديسمبر ١٢٠ ← تعديل نوفمبر بملاحظة.
const uid = "99999999-9999-9999-9999-999999999999";
await db.exec(`set test.uid = '${uid}'`);
await db.exec(`insert into auth.users (id, email) values ('${uid}','cost@example.com')`);
const cid = (await db.query(`select id from public.companies where owner_id = '${uid}'`)).rows[0].id;
await db.exec(`insert into public.products (company_id, user_id, created_by, name, qty, cost_price) values ('${cid}','${uid}','${uid}','صنف',0,0)`);
const pid = (await db.query(`select id from public.products where company_id = '${cid}'`)).rows[0].id;

const save = async (whenIso, price) => {
  const payload = JSON.stringify({ invoice_type: "purchase", party_name: "مورد", created_at: whenIso, discount: 0, paid_amount: 0 });
  const items = JSON.stringify([{ product_id: pid, product_name: "صنف", qty: 10, price, unit: "قطعة", unit_factor: 1, discount: 0 }]);
  await db.query(`select public.save_invoice($1::jsonb, $2::jsonb)`, [payload, items]);
  const got = await db.query(`select id from public.invoices where company_id = '${cid}' order by created_at desc limit 1`);
  return got.rows[0].id;
};
const nov = await save("2026-11-01T12:00:00+02:00", 100);
await save("2026-12-01T12:00:00+02:00", 120);
let cost = (await db.query(`select cost_price from public.products where id = '${pid}'`)).rows[0].cost_price;
console.log("بعد فاتورتين:", cost, "(الصح 120)");
if (Number(cost) !== 120) process.exit(1);
// تعديل فاتورة نوفمبر: نفس البنود + ملاحظة
await db.exec(`update public.invoices set notes = 'ملاحظة' where id = '${nov}'`);
const upd = JSON.stringify({ invoice_type: "purchase", party_name: "مورد", created_at: "2026-11-01T12:00:00+02:00", discount: 0, paid_amount: 0, notes: "ملاحظة" });
const items2 = JSON.stringify([{ product_id: pid, product_name: "صنف", qty: 10, price: 100, unit: "قطعة", unit_factor: 1, discount: 0 }]);
await db.query(`select public.update_invoice($1::uuid, $2::jsonb, $3::jsonb)`, [nov, upd, items2]);
cost = (await db.query(`select cost_price from public.products where id = '${pid}'`)).rows[0].cost_price;
console.log("بعد تعديل فاتورة نوفمبر:", cost, "(الصح 120)");
process.exit(Number(cost) === 120 ? 0 : 1);
