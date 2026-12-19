#!/usr/bin/env node
/** سقف كمية المرتجع على السيرفر (١٩ ديسمبر ٢٠٢٦). */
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
const owner = "dddddddd-0000-0000-0000-000000000001";
await db.exec(`set test.uid = '${owner}'`);
await db.exec(`insert into auth.users (id, email) values ('${owner}','o@example.com')`);
const cid = (await db.query(`select id from public.companies where owner_id = '${owner}'`)).rows[0].id;
await db.exec(`insert into public.products (company_id, user_id, created_by, name, qty, cost_price, sale_price) values ('${cid}','${owner}','${owner}','صنف',100,10,20)`);
const pid = (await db.query(`select id from public.products where company_id = '${cid}' limit 1`)).rows[0].id;
// فاتورة بيع ١٢ قطعة
const orig = (await db.query(`insert into public.invoices (company_id, user_id, created_by, invoice_type, party_name, total, paid_amount)
   values ('${cid}','${owner}','${owner}','credit_sale','عميل',240,0) returning id`)).rows[0].id;
await db.exec(`insert into public.invoice_items (invoice_id, product_id, product_name, qty, unit_factor, total) values ('${orig}','${pid}','صنف',12,1,240)`);
const makeReturn = async (qty) => {
  const r = (await db.query(`insert into public.invoices (company_id, user_id, created_by, invoice_type, party_name, total, paid_amount, ref_invoice_id)
     values ('${cid}','${owner}','${owner}','sale_return','عميل',${qty * 20},0,'${orig}') returning id`)).rows[0].id;
  await db.exec(`insert into public.invoice_items (invoice_id, product_id, product_name, qty, unit_factor, total) values ('${r}','${pid}','صنف',${qty},1,${qty * 20})`);
  return r;
};
const out = { first5: null, second5: null, second8: null, remaining: null };
try { await makeReturn(5); out.first5 = "اتقبل"; } catch (e) { out.first5 = String(e.message).split("\n")[0]; }
try { await makeReturn(5); out.second5 = "اتقبل"; } catch (e) { out.second5 = String(e.message).split("\n")[0]; }
try { await makeReturn(3); out.second8 = "اتقبل"; } catch (e) { out.second8 = String(e.message).split("\n")[0]; }
out.remaining = 12 - 5 - 5;
console.log(JSON.stringify(out, null, 2));
