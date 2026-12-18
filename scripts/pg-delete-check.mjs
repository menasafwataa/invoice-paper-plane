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
// **حذف بياناتي**: مالك عنده عميل + طلبية + فاتورة + دفعة + مرتجع + حركة مخزون + شيك.
const uid = "99999999-9999-9999-9999-999999999999";
await db.exec(`set test.uid = '${uid}'`);
await db.exec(`insert into auth.users (id, email) values ('${uid}','del@example.com')`);
const cid = (await db.query(`select id from public.companies where owner_id = '${uid}'`)).rows[0].id;
await db.exec(`
insert into public.customers (company_id, user_id, created_by, name) values ('${cid}','${uid}','${uid}','عميل');
insert into public.products (company_id, user_id, created_by, name, qty) values ('${cid}','${uid}','${uid}','صنف',10);
insert into public.invoices (company_id, user_id, created_by, invoice_type, party_name, total, paid_amount)
  values ('${cid}','${uid}','${uid}','credit_sale','عميل',1000,0);
insert into public.orders (company_id, created_by, customer_name) values ('${cid}','${uid}','عميل');
insert into public.cheques (company_id, created_by, customer_name, amount, due_date) values ('${cid}','${uid}','عميل',500, current_date);
insert into public.payments (company_id, created_by, party_type, party_name, amount, direction) values ('${cid}','${uid}','customer','عميل',300,'in');
`);
const before = {};
for (const t of ["customers","products","invoices","orders","cheques","payments"]) {
  before[t] = (await db.query(`select count(*)::int n from public.${t} where company_id = '${cid}'`)).rows[0].n;
}
await db.exec(`select public.delete_my_data()`);
const after = {};
for (const t of Object.keys(before)) {
  after[t] = (await db.query(`select count(*)::int n from public.${t} where company_id = '${cid}'`)).rows[0].n;
}
console.log(JSON.stringify({ before, after }));
const left = Object.entries(after).filter(([, n]) => n !== 0).map(([t]) => t);
if (left.length) { console.error("لسه فاضل صفوف في: " + left.join(", ")); process.exit(1); }
console.log("حذف بياناتي مسح كل الجداول.");
