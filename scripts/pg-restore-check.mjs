#!/usr/bin/env node
/**
 * يشغّل السلسلة كلها على PGlite، وبعدها **يستدعي `restore_backup` فعلاً** بملف فيه فرع وتفصيل
 * دفع وخصم نسبة، ويتأكد إن الصفوف رجعت بيهم — مش بس إن الـSQL عدّى.
 *
 *   node scripts/pg-restore-check.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = process.cwd();
const files = readFileSync(join(root, "migrations.order"), "utf8")
  .split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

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
-- الدور بيتحدد من إعداد الجلسة، عشان نقدر نشتغل كمالك حقيقي.
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'authenticated'::text $$;
create or replace function auth.email() returns text language sql stable as $$ select null::text $$;
grant usage on schema public to anon, authenticated;
`);

for (const [i, file] of files.entries()) {
  try {
    await db.exec(readFileSync(join(root, file), "utf8").replace(/-->\s*statement-breakpoint/g, ""));
  } catch (e) {
    console.error(`فشل عند ${i + 1}/${files.length}: ${file}\n${String(e?.message ?? e).split("\n")[0]}`);
    process.exit(1);
  }
}

const uid = "11111111-1111-1111-1111-111111111111";
const cid = "22222222-2222-2222-2222-222222222222";
const bid = "33333333-3333-3333-3333-333333333333";
await db.exec(`set test.uid = '${uid}'`);
await db.exec(`
insert into auth.users (id, email) values ('${uid}','owner@example.com');
insert into public.companies (id, name, owner_id) values ('${cid}','شركة','${uid}');
insert into public.company_members (company_id, user_id, role) values ('${cid}','${uid}','owner');
insert into public.branches (id, company_id, name) values ('${bid}','${cid}','فرع ب');
`);

const backup = {
  invoices: [{
    id: "44444444-4444-4444-4444-444444444444",
    number: "CR-00001", invoice_type: "credit_sale", party_name: "عميل",
    subtotal: 1000, discount: 100, discount_kind: "percent", discount_pct: 10,
    extra_total: 0, total: 900, paid_amount: 400,
    paid_parts: [{ method: "cash", amount: 400 }],
    branch_id: bid, stock_applied: true, created_at: "2026-12-01T12:00:00+02:00",
  }],
  invoice_items: [{
    id: "55555555-5555-5555-5555-555555555555",
    invoice_id: "44444444-4444-4444-4444-444444444444",
    product_name: "صنف", unit: "كرتونة", unit_factor: 12, qty: 2, price: 500, total: 1000,
    discount: 0, unit_cost: 540, promo_discount: 0,
  }],
  payments: [{
    id: "66666666-6666-6666-6666-666666666666",
    party_type: "customer", party_name: "عميل", amount: 400,
    direction: "in", method: "instapay", reference: "REF-1",
    invoice_id: "44444444-4444-4444-4444-444444444444", branch_id: bid,
    created_at: "2026-12-02T12:00:00+02:00",
  }],
};

const res = await db.query(`select public.restore_backup($1::jsonb) as n`, [JSON.stringify(backup)]);
const inv = (await db.query(`select branch_id, paid_parts, discount_kind, discount_pct from public.invoices where number = 'CR-00001'`)).rows[0];
const it = (await db.query(`select unit_cost, unit_factor from public.invoice_items`)).rows[0];
const pay = (await db.query(`select direction, method, reference, invoice_id, branch_id from public.payments`)).rows[0];

const problems = [];
if (res.rows[0].n < 1) problems.push("الاسترجاع ما كتبش صفوف");
if (inv?.branch_id !== bid) problems.push(`فرع الفاتورة رجع ${inv?.branch_id} بدل ${bid}`);
if (!Array.isArray(inv?.paid_parts) || inv.paid_parts.length !== 1) problems.push(`paid_parts رجع ${JSON.stringify(inv?.paid_parts)}`);
if (inv?.discount_kind !== "percent") problems.push(`discount_kind رجع ${inv?.discount_kind}`);
if (Number(inv?.discount_pct) !== 10) problems.push(`discount_pct رجع ${inv?.discount_pct}`);
if (Number(it?.unit_cost) !== 540) problems.push(`unit_cost رجع ${it?.unit_cost}`);
if (Number(it?.unit_factor) !== 12) problems.push(`unit_factor رجع ${it?.unit_factor}`);
if (pay?.direction !== "in" || pay?.method !== "instapay" || pay?.reference !== "REF-1") problems.push(`السند رجع ${JSON.stringify(pay)}`);
if (pay?.invoice_id !== backup.payments[0].invoice_id) problems.push("ربط السند بالفاتورة ضاع");
if (pay?.branch_id !== bid) problems.push(`فرع السند رجع ${pay?.branch_id}`);

if (problems.length) {
  console.error("فشل:\n - " + problems.join("\n - "));
  process.exit(1);
}
console.log("الاسترجاع بيرجّع الفرع وتفصيل الدفع وطريقة الخصم وتكلفة البند — ", JSON.stringify({ inv, it, pay }));
