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
// **بلا هوية جلسة**: `test.uid` فاضي، زي تريجر التسجيل.
await db.exec(`set test.uid = ''`);
const id = "99999999-9999-9999-9999-999999999999";
try {
  await db.exec(`insert into auth.users (id, email) values ('${id}','new@example.com')`);
} catch (e) {
  console.error(`التسجيل وقع: ${String(e?.message ?? e).split("\n")[0]}`);
  process.exit(1);
}
const u = (await db.query(`select count(*)::int n from auth.users where id = '${id}'`)).rows[0].n;
const c = (await db.query(`select count(*)::int n from public.companies where owner_id = '${id}'`)).rows[0].n;
const w = (await db.query(`select count(*)::int n from public.warehouses`)).rows[0].n;
const m = (await db.query(`select count(*)::int n from public.company_members where user_id = '${id}'`)).rows[0].n;
console.log(JSON.stringify({ users: u, companies: c, warehouses: w, members: m }));
if (u !== 1 || c !== 1 || w < 1 || m !== 1) { console.error("التسجيل ما كملش"); process.exit(1); }
console.log("التسجيل كامل بلا جلسة: مستخدم + شركة + عضو + مخزن.");
