#!/usr/bin/env node
/**
 * يشغّل `migrations.order` بالحرف على PGlite — Postgres حقيقي في الـnode، من غير سيرفر.
 *
 * الهدف: نعرف إن السلسلة كلها بتعدّي **من الأول لآخر ملف** على قاعدة نضيفة، مش `--check` بس
 * (اللي بيتأكد من الأسماء والترتيب من غير ما يشغّل حاجة).
 *
 *   node scripts/pg-check.mjs            # كل الملفات
 *   node scripts/pg-check.mjs 114        # يقف عند رقم معيّن
 *
 * الـshims: PGlite مش Supabase — فيه `auth.uid()` و`anon`/`authenticated` وامتدادات بسيطة،
 * عشان الملفات اللي بتفترض وجودهم تعدّي زي ما هي.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = process.cwd();
const files = readFileSync(join(root, "migrations.order"), "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));

const stopAt = Number(process.argv[2] ?? 0) || files.length;

const db = await PGlite.create();
const shim = `
create schema if not exists auth;
create schema if not exists extensions;
create schema if not exists storage;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role; exception when duplicate_object then null; end $$;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  phone text,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
-- Storage مش موجود في PGlite: البكتين والجداول اللي ملفات الـstorage بتفترضهم.
create table if not exists storage.buckets (id text primary key, name text, public boolean default false);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$
  select string_to_array(name, '/')
$$;
create or replace function storage.filename(name text) returns text language sql immutable as $$
  select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)]
$$;
create or replace function storage.extension(name text) returns text language sql immutable as $$
  select split_part((string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)], '.', 2)
$$;
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'authenticated'::text $$;
create or replace function auth.email() returns text language sql stable as $$ select null::text $$;
grant usage on schema public to anon, authenticated;
`;
await db.exec(shim);

let ok = 0;
for (const [i, file] of files.entries()) {
  if (i + 1 > stopAt) break;
  const sql = readFileSync(join(root, file), "utf8");
  // Drizzle بيفصل الجمل بـ`--> statement-breakpoint`، و PGlite بيمشي على الملف كوحدة.
  const body = sql.replace(/-->\s*statement-breakpoint/g, "");
  try {
    await db.exec(body);
    ok += 1;
  } catch (e) {
    console.error(`\nفشل عند ${i + 1}/${files.length}: ${file}`);
    console.error(String(e?.message ?? e).split("\n").slice(0, 6).join("\n"));
    process.exit(1);
  }
}
console.log(`عدّى ${ok}/${Math.min(stopAt, files.length)} ملف على قاعدة نضيفة.`);
