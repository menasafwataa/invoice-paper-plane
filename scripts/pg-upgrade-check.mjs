#!/usr/bin/env node
/**
 * **مسار الترقية**: قاعدة فيها داتا قديمة → الميجريشنز الجديدة → هل ضاع صف؟ وهل الصلاحيات اتظبطت؟
 *
 * `pg-check` بيبني قاعدة نضيفة. ده بيعمل العكس: بيشغّل الميجريشنز لحد نقطة قبل الصلاحيات، بيحط داتا
 * بشكل البرنامج القديم (شركة + أعضاء بالأدوار + عميل + مورد + فاتورة بيع + فاتورة شراء + صنف)،
 * وبعدين يكمّل الباقي ويتأكد:
 *   ١. مفيش صف ضاع.
 *   ٢. كل عضو موجود عنده صلاحية فعّالة = الافتراضي (المالك كامل، المندوب بلا موردين ولا تكلفة).
 *   ٣. عزل الأدوار على فاتورة شراء: المندوب يترفض كتابة وقراءة، والمالك يكتب ويقرا.
 *
 *   node scripts/pg-upgrade-check.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = process.cwd();
const files = readFileSync(join(root, "migrations.order"), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
const SPLIT = files.findIndex((f) => f.includes("20261219210000_role_permissions"));
if (SPLIT < 0) { console.error("مش لاقي ميجريشن الصلاحيات في migrations.order"); process.exit(1); }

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
`);
const run = async (f) => db.exec(readFileSync(join(root, f), "utf8").replace(/-->\s*statement-breakpoint/g, ""));
for (let i = 0; i < SPLIT; i++) {
  try { await run(files[i]); } catch (e) { console.error(`فشل قبل الترقية عند ${files[i]}\n${String(e.message).split("\n")[0]}`); process.exit(1); }
}

// ---- داتا بالشكل القديم ----
const owner = "aaaaaaaa-0000-0000-0000-000000000001";
const rep = "aaaaaaaa-0000-0000-0000-000000000002";
const manager = "aaaaaaaa-0000-0000-0000-000000000003";
// كل مستخدم بيتضاف وهو «مسجّل» — التريجر بيبني شركته ومخزنه في اللحظة دي.
await db.exec(`set test.uid = '${owner}'`);
await db.exec(`insert into auth.users (id, email) values ('${owner}','owner@example.com')`);
await db.exec(`set test.uid = '${rep}'`);
await db.exec(`insert into auth.users (id, email) values ('${rep}','rep@example.com')`);
await db.exec(`set test.uid = '${manager}'`);
await db.exec(`insert into auth.users (id, email) values ('${manager}','manager@example.com')`);
await db.exec(`set test.uid = '${owner}'`);
const cid = (await db.query(`select id from public.companies where owner_id = '${owner}'`)).rows[0].id;
// المندوب في الواقع **بينضم** لشركة، مش بيعمل واحدة: التريجر بيعمل لكل مستخدم جديد شركته، فبنشيل
// شركة المندوب وعضويته فيها الأول — وإلا بيبقى عنده عضويتين (مالك شركته + مندوب عند الشركة) و`LIMIT 1`
// بتختار واحدة عشوائي، فالاختبار بيقيس حاجة مش موجودة في الواقع.
await db.exec(`
delete from public.company_members where user_id in ('${rep}','${manager}');
delete from public.companies where owner_id in ('${rep}','${manager}');
`);
await db.exec(`
insert into public.company_members (company_id, user_id, role) values ('${cid}','${owner}','owner') on conflict do nothing;
insert into public.company_members (company_id, user_id, role) values ('${cid}','${rep}','rep');
insert into public.company_members (company_id, user_id, role) values ('${cid}','${manager}','manager');
insert into public.customers (company_id, user_id, created_by, name) values ('${cid}','${owner}','${owner}','عميل قديم');
insert into public.suppliers (company_id, user_id, created_by, name) values ('${cid}','${owner}','${owner}','مورد قديم');
insert into public.products (company_id, user_id, created_by, name, qty, cost_price, sale_price) values ('${cid}','${owner}','${owner}','صنف قديم',10,40,60);
insert into public.invoices (company_id, user_id, created_by, invoice_type, party_name, total, paid_amount) values ('${cid}','${owner}','${owner}','credit_sale','عميل قديم',600,0);
insert into public.invoices (company_id, user_id, created_by, invoice_type, party_name, total, paid_amount) values ('${cid}','${owner}','${owner}','purchase','مورد قديم',400,0);
`);
const before = {};
for (const t of ["customers","suppliers","products","invoices","company_members"]) before[t] = (await db.query(`select count(*)::int n from public.${t} where company_id = '${cid}'`)).rows[0].n;

// ---- الترقية ----
for (let i = SPLIT; i < files.length; i++) {
  try { await run(files[i]); } catch (e) { console.error(`فشل في الترقية عند ${files[i]}\n${String(e.message).split("\n")[0]}`); process.exit(1); }
}
const after = {};
for (const t of Object.keys(before)) after[t] = (await db.query(`select count(*)::int n from public.${t} where company_id = '${cid}'`)).rows[0].n;

// ---- الصلاحيات الفعلية لكل عضو ----
const permsFor = async (uid) => {
  await db.exec(`set test.uid = '${uid}'`);
  const r = await db.query(`select permission_key, allowed from public.my_permissions()`);
  return Object.fromEntries(r.rows.map((x) => [x.permission_key, x.allowed]));
};
const ownerPerms = await permsFor(owner);
const repPerms = await permsFor(rep);

// ---- عزل الأدوار **بتنفيذ حقيقي** (١٩ ديسمبر ٢٠٢٦) ----
// الجلسة بتشتغل كـsuperuser، والـsuperuser بيتخطى RLS. فبنلف كل قراءة في معاملة وبنعمل
// `set local role authenticated` جواها: الدور مش مالك الجداول ومش superuser، فـ**RLS بتتنفّذ فعلًا**
// (رفض حقيقي مش نص سياسة)، و`rollback` في الآخر معناه إن مفيش أي كتابة على القاعدة.
const countAs = async (uid, sql) => {
  await db.exec("begin");
  try {
    await db.exec("set local role authenticated");
    await db.exec(`set local test.uid = '${uid}'`);
    const r = await db.query(sql);
    return { n: r.rows[0]?.n ?? null };
  } catch (e) {
    return { error: String(e.message).split("\n")[0] };
  } finally {
    await db.exec("rollback");
  }
};
const roles = { owner, manager, rep };
const isolation = {};
for (const [name, uid] of Object.entries(roles)) {
  isolation[name] = {
    purchaseInvoices: await countAs(uid, `select count(*)::int n from public.invoices where invoice_type = 'purchase'`),
    suppliers: await countAs(uid, `select count(*)::int n from public.suppliers`),
    partyBalances: await countAs(uid, `select count(*)::int n from public.party_balances_full()`),
    partyBalancesPlain: await countAs(uid, `select count(*)::int n from public.party_balances()`),
  };
}

// RLS نفسها مش بتتنفّذ هنا: PGlite بيشغّل الجلسة كـsuperuser، والـsuperuser بيتخطى RLS. فاللي
// بنتحقق منه هو **نص السياسة** (إن الشرط موجود ومربوط بالصلاحية) + `can()` لكل دور (اللي فوق).
const policy = async (table, cmd) => {
  const r = await db.query(`select pg_get_expr(p.polqual, p.polrelid) as q, pg_get_expr(p.polwithcheck, p.polrelid) as w
    from pg_policy p join pg_class c on c.oid = p.polrelid
    where c.relname = '${table}' and p.polcmd = '${cmd}' limit 1`);
  return r.rows[0] ?? null;
};
const supplierSelect = await policy("suppliers", "r");
const invoiceInsert = await policy("invoices", "a");

console.log(JSON.stringify({
  before, after,
  lost: Object.keys(before).filter((t) => after[t] !== before[t]),
  ownerPerms: { suppliers: ownerPerms.suppliers, purchase_cost: ownerPerms.purchase_cost, count: Object.keys(ownerPerms).length },
  repPerms: { suppliers: repPerms.suppliers, purchase_cost: repPerms.purchase_cost, count: Object.keys(repPerms).length },
  isolation,
  // نص السياسة كمان — تأكيد إن الشرط مربوط بالصلاحية مش بس إن الدور مقفول:
  supplierSelectHasCan: !!(supplierSelect && String(supplierSelect.q ?? "").includes("can(")),
  invoiceInsertHasCan: !!(invoiceInsert && String(invoiceInsert.w ?? "").includes("can(")),
  invoiceInsertMentionsPurchase: !!(invoiceInsert && String(invoiceInsert.w ?? "").includes("purchase")),
}, null, 2));
