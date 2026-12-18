import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
const root="/tmp/s99";
const files = readFileSync(join(root,"migrations.order"),"utf8").split("\n").map(l=>l.trim()).filter(l=>l&&!l.startsWith("#"));
const db = await PGlite.create();
await db.exec(`create schema if not exists auth; create schema if not exists storage;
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
grant usage on schema public to anon, authenticated;`);
for (const [i,f] of files.entries()) { try { await db.exec(readFileSync(join(root,f),"utf8").replace(/-->\s*statement-breakpoint/g,"")); } catch(e){ console.error("fail",i+1,f,String(e?.message??e).split("\n")[0]); process.exit(1);} }
const uid="11111111-1111-1111-1111-111111111111", cid="22222222-2222-2222-2222-222222222222";
await db.exec(`set test.uid='${uid}'`);
await db.exec(`insert into auth.users(id,email) values ('${uid}','o@e.com');
insert into public.companies(id,name,owner_id) values ('${cid}','c','${uid}');
insert into public.company_members(company_id,user_id,role) values ('${cid}','${uid}','owner');`);
// بيع نقدي 1026 كله إنستاباي + بيع 1026 بـ400 كاش
await db.exec(`insert into public.invoices(company_id,created_by,invoice_type,total,paid_amount,paid_parts,user_id)
values ('${cid}','${uid}','cash_sale',1026,1026,'[{"method":"instapay","amount":1026}]','${uid}'),
       ('${cid}','${uid}','cash_sale',1026,1026,'[{"method":"cash","amount":400},{"method":"instapay","amount":626}]','${uid}')`);
const r=(await db.query(`select cash_sales from public.member_cash(null) where member_id='${uid}'`)).rows[0];
console.log("cash_sales =", r.cash_sales, "(الصح 400)");
process.exit(Number(r.cash_sales)===400?0:1);
