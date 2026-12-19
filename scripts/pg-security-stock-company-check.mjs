#!/usr/bin/env node
/**
 * إثبات الأربعة عيوب (قايمة الـ١١٦: ٣٣ · ٧٢ · ١١٥ · ١١٦) على قاعدة حقيقية (PGlite) بالترتيب اللي
 * التطبيق بيمشي بيه: `set role authenticated` والـRLS شغالة، والكتابة من `save_invoice`.
 *
 *   ٣٣) نطاق الشركة لكل جهاز: جهازين على نفس الحساب، كل واحد بيقرا شركته ويكتب فيها.
 *   ٧٢) عكس المخزون: نداءين = خصم مرة واحدة، ومندوب ما يقدرش يعكسه من بره عملية مستند.
 *   ١١٥) مرتجع بالوحدة الأصغر (٣ قطع من كرتونة) بيتقبل، والوحدة الأساسية هي اللي بتتقارن.
 *   ١١٦) المرتجعات السابقة بتتعدّ على الشركة كلها، مش على مندوب واحد.
 *
 *   node scripts/pg-security-stock-company-check.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = process.cwd();
const files = readFileSync(join(root, "migrations.order"), "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));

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
grant usage on schema auth to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;
`);
for (const f of files) {
  try {
    await db.exec(readFileSync(join(root, f), "utf8").replace(/-->\s*statement-breakpoint/g, ""));
  } catch (e) {
    console.error(`فشل عند ${f}\n${String(e.message).split("\n")[0]}`);
    process.exit(1);
  }
}

const problems = [];
const check = (name, ok, detail) => {
  if (!ok) problems.push(`${name}: ${detail}`);
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`);
};

let currentWho = async () => {};
const setWho = async (uid, headers = "") => {
  currentWho = () => setWho(uid, headers);
  await db.exec(`reset role`);
  await db.exec(`select set_config('test.uid','${uid}',false)`);
  await db.exec(`select set_config('request.headers','${headers.replace(/'/g, "''")}',false)`);
};
/** سوبر يوزر: بيجهّز البيانات زي الميجريشن، بس بنفس نطاق الجهاز. */
const asOwner = async (uid = null, headers = "") => {
  await setWho(uid ?? "aaaaaaaa-0000-0000-0000-000000000001", headers);
};
/** مستخدم مسجّل: الـRLS شغالة، زي التطبيق بالحرف. */
const asUser = async (uid, headers = "") => {
  await setWho(uid, headers);
  await db.exec(`set role authenticated`);
};
const q = async (sql) => (await db.query(sql)).rows;

// ---------------------------------------------------------------- بيانات أساسية
const owner = "aaaaaaaa-0000-0000-0000-000000000001";
const repA = "bbbbbbbb-0000-0000-0000-000000000002";
const repB = "cccccccc-0000-0000-0000-000000000003";
await db.exec(`insert into auth.users (id, email) values
  ('${owner}','owner@example.com'), ('${repA}','a@example.com'), ('${repB}','b@example.com')`);

await asUser(owner, JSON.stringify({ "x-device-id": "device-one" }));
const created = (await q(`select public.create_company('شركة أ') as c`))[0].c;
const companyA = created.company_id;
await asUser(owner, JSON.stringify({ "x-device-id": "device-two" }));
const createdB = (await q(`select public.create_company('شركة ب') as c`))[0].c;
const companyB = createdB.company_id;
await asOwner(owner, JSON.stringify({ "x-device-id": "device-one" }));

// مندوبين في الشركة أ
await db.exec(`insert into public.company_members (company_id, user_id, role) values
  ('${companyA}','${repA}','rep'), ('${companyA}','${repB}','rep')`);
await db.exec(`insert into public.branches (company_id, name, is_default) values ('${companyA}','رئيسي', false)`);
const branchA = (await q(`select id from public.branches where company_id='${companyA}' and is_default limit 1`))[0].id;
await db.exec(`update public.company_members set branch_id = '${branchA}' where company_id='${companyA}'`);
// المندوب انضم بالكود: نطاقه على الشركة اللي انضم ليها (تسجيل الدخول بيعمل صف شركة شخصي لكل حساب).
await db.exec(`insert into public.user_scope (user_id, company_id, branch_id, updated_at) values
  ('${repA}','${companyA}','${branchA}', now()), ('${repB}','${companyA}','${branchA}', now())
  on conflict (user_id) do update set company_id = excluded.company_id, branch_id = excluded.branch_id`);

// ---------------------------------------------------------------- ٣٣) نطاق لكل جهاز
await asUser(owner, JSON.stringify({ "x-device-id": "device-one" }));
await q(`select public.set_active_scope('${companyA}', null)`);
const oneA = (await q(`select public.my_company_id() as c`))[0].c;

await asUser(owner, JSON.stringify({ "x-device-id": "device-two" }));
await q(`select public.set_active_scope('${companyB}', null)`);
const twoB = (await q(`select public.my_company_id() as c`))[0].c;

await asUser(owner, JSON.stringify({ "x-device-id": "device-one" }));
const oneAgain = (await q(`select public.my_company_id() as c`))[0].c;

await asUser(owner, "");
const noDevice = (await q(`select public.my_company_id() as c`))[0].c;

check("الجهاز الأول بيقرا شركته", oneA === companyA, `رجع ${oneA}`);
check("الجهاز التاني بيقرا شركته", twoB === companyB, `رجع ${twoB}`);
check("تبديل الجهاز التاني ما حرّكش الأول", oneAgain === companyA, `رجع ${oneAgain}`);
check("جهاز من غير معرّف بيرجع لصف الحساب", noDevice === companyB, `رجع ${noDevice}`);

// الكتابة بتمشي على شركة الجهاز: فاتورة من كل جهاز
const saveInvoice = async (type, items, extra = {}) => {
  const payload = JSON.stringify({ invoice_type: type, party_name: "عميل", ...extra });
  const rows = await q(
    `select (x).id as id, (x).company_id as company_id from (
       select public.save_invoice('${payload.replace(/'/g, "''")}'::jsonb, '${JSON.stringify(items).replace(/'/g, "''")}'::jsonb) as x
     ) t`,
  );
  return rows[0];
};
await asUser(owner, JSON.stringify({ "x-device-id": "device-one" }));
const invOne = await saveInvoice("credit_sale", [{ product_name: "صنف أ", qty: 1, price: 10 }]);
await asUser(owner, JSON.stringify({ "x-device-id": "device-two" }));
const invTwo = await saveInvoice("credit_sale", [{ product_name: "صنف ب", qty: 1, price: 10 }]);
check("فاتورة الجهاز الأول في شركته", invOne.company_id === companyA, `اتكتبت في ${invOne.company_id}`);
check("فاتورة الجهاز التاني في شركته", invTwo.company_id === companyB, `اتكتبت في ${invTwo.company_id}`);

// ---------------------------------------------------------------- ٧٢) العكس مرة واحدة + الدور
await asOwner(owner, JSON.stringify({ "x-device-id": "device-one" }));
const pid = (await q(`insert into public.products (company_id, user_id, created_by, name, qty, cost_price, sale_price)
  values ('${companyA}','${owner}','${owner}','صنف المخزون',100,10,20) returning id`))[0].id;
const warehouse = (await q(`select id from public.warehouses where company_id='${companyA}' and kind='main' limit 1`))[0].id;
const inv = (await q(`insert into public.invoices (company_id, user_id, created_by, warehouse_id, invoice_type, party_name, total, paid_amount, stock_applied)
  values ('${companyA}','${owner}','${owner}','${warehouse}','purchase','مورد',120,0,true) returning id`))[0].id;
await db.exec(`insert into public.invoice_items (company_id, user_id, created_by, invoice_id, product_id, product_name, qty, price, total, unit_factor)
  values ('${companyA}','${owner}','${owner}','${inv}','${pid}','صنف المخزون',1,120,120,12)`);
const qtyOf = async () => {
  const who = currentWho;
  await asOwner(owner, JSON.stringify({ "x-device-id": "device-one" }));
  const v = Number((await q(`select qty from public.products where id='${pid}'`))[0].qty);
  await who();
  return v;
};
const before = await qtyOf();

await asUser(owner, JSON.stringify({ "x-device-id": "device-one" }));
await q(`select public._reverse_invoice_stock('${inv}')`);
const afterFirst = await qtyOf();
await q(`select public._reverse_invoice_stock('${inv}')`);
const afterSecond = await qtyOf();
check("العكس الأول نزّل الكمية (شراء ١٢ وحدة أساسية)", afterFirst === before - 12, `${before} → ${afterFirst}`);
check("العكس التاني ما خصمش تاني (idempotent)", afterSecond === afterFirst, `${afterFirst} → ${afterSecond}`);

// مندوب على فاتورة من بتاعته: نداء مباشر يترفض، والمسح بيمشي
await asOwner(owner, JSON.stringify({ "x-device-id": "device-one" }));
const repInv = (await q(`insert into public.invoices (company_id, user_id, created_by, warehouse_id, invoice_type, party_name, total, paid_amount, stock_applied)
  values ('${companyA}','${repA}','${repA}','${warehouse}','credit_sale','عميل',60,0,true) returning id`))[0].id;
await db.exec(`insert into public.invoice_items (company_id, user_id, created_by, invoice_id, product_id, product_name, qty, price, total, unit_factor)
  values ('${companyA}','${repA}','${repA}','${repInv}','${pid}','صنف المخزون',1,60,60,6)`);
await asUser(repA, JSON.stringify({ "x-device-id": "rep-a-phone" }));
let directRefused = false;
let directMessage = "النداء عدّى";
try {
  await q(`select public._reverse_invoice_stock('${repInv}')`);
} catch (e) {
  directMessage = String(e.message).split("\n")[0];
  directRefused = /not allowed to reverse stock/.test(directMessage);
}
check("المندوب ما يقدرش يعكس مخزون فاتورته من بره عملية مستند", directRefused, directMessage);

const beforeDelete = await qtyOf();
await q(`select public.delete_invoice('${repInv}')`);
const afterDelete = await qtyOf();
// فاتورة بيع: مسحها بيرجّع الكمية للمخزون مرة واحدة بس.
check("مسح المندوب لفاتورته بيرجّع المخزون مرة واحدة", afterDelete === beforeDelete + 6, `${beforeDelete} → ${afterDelete}`);

// شركة تانية: نفس المستخدم على جهاز تاني ما يلمسش فاتورة الشركة أ
await asUser(owner, JSON.stringify({ "x-device-id": "device-two" }));
let crossCompany = false;
try {
  await q(`select public._reverse_invoice_stock('${inv}')`);
} catch (e) {
  crossCompany = /invalid invoice/.test(String(e.message));
}
check("فاتورة شركة تانية ما تتعكش", crossCompany, "النداء عدّى");

// مندوب بيضيف صنف جديد: التريجر بينادي `_apply_stock` من جوه دالة DEFINER، فلازم يفضل شغال
// حتى بعد ما الدالة اتقفلت على المستخدم المسجّل.
await asUser(repA, JSON.stringify({ "x-device-id": "rep-a-phone" }));
let productInserted = true;
let productMessage = "";
try {
  await q(`insert into public.products (name, qty, cost_price, sale_price) values ('صنف جديد من المندوب', 5, 3, 4)`);
} catch (e) {
  productInserted = false;
  productMessage = String(e.message).split("\n")[0];
}
check("المندوب لسه بيضيف صنف والمخزون بيتسجل", productInserted, productMessage);

// ---------------------------------------------------------------- ١١٥ + ١١٦) حدّ المرتجع
await asOwner(owner, JSON.stringify({ "x-device-id": "device-one" }));
const carton = (await q(`insert into public.products (company_id, user_id, created_by, name, qty, cost_price, sale_price)
  values ('${companyA}','${owner}','${owner}','صنف كرتونة',200,10,20) returning id`))[0].id;
// بيع كرتونة واحدة (١٢ وحدة أساسية) باسم المندوب أ
await asUser(repA, JSON.stringify({ "x-device-id": "rep-a-phone" }));
const sale = await saveInvoice("credit_sale", [
  { product_id: carton, product_name: "صنف كرتونة", qty: 1, price: 240, unit_factor: 12, unit: "كرتونة" },
]);
const returnOf = async (rep, items) => {
  await asUser(rep, JSON.stringify({ "x-device-id": rep === repA ? "rep-a-phone" : "rep-b-phone" }));
  try {
    const r = await saveInvoice("sale_return", items, { ref_invoice_id: sale.id });
    return { ok: true, id: r.id };
  } catch (e) {
    return { ok: false, message: String(e.message) };
  }
};
const threePieces = await returnOf(repA, [
  { product_id: carton, product_name: "صنف كرتونة", qty: 3, price: 20, unit_factor: 1, unit: "قطعة" },
]);
check("مرتجع ٣ قطع من كرتونة (١٢) بيتقبل", threePieces.ok, threePieces.message ?? "");

const twoCartons = await returnOf(repB, [
  { product_id: carton, product_name: "صنف كرتونة", qty: 2, price: 240, unit_factor: 12, unit: "كرتونة" },
]);
check("مرتجع كرتونتين (٢٤) من ١٢ مبيعة بيترفض", !twoCartons.ok, "اتقبل");

const oneCarton = await returnOf(repB, [
  { product_id: carton, product_name: "صنف كرتونة", qty: 1, price: 240, unit_factor: 12, unit: "كرتونة" },
]);
check(
  "مرتجع مندوب تاني بيعدّ مرتجع الأول (١٢ + ٣ > ١٢) فبيترفض",
  !oneCarton.ok,
  "اتقبل: المرتجع السابق اتحسب لمندوب واحد بس",
);

const ninePieces = await returnOf(repA, [
  { product_id: carton, product_name: "صنف كرتونة", qty: 9, price: 20, unit_factor: 1, unit: "قطعة" },
]);
check("تكملة المرتجع (٣ + ٩ = ١٢) بتتقبل", ninePieces.ok, ninePieces.message ?? "");

const oneMore = await returnOf(repA, [
  { product_id: carton, product_name: "صنف كرتونة", qty: 1, price: 20, unit_factor: 1, unit: "قطعة" },
]);
check("قطعة زيادة (١٣ من ١٢) بتترفض", !oneMore.ok, "اتقبلت");

await asOwner(owner, JSON.stringify({ "x-device-id": "device-one" }));
console.log(problems.length === 0 ? "\nكله تمام." : `\n${problems.length} مشكلة.`);
process.exit(problems.length === 0 ? 0 : 1);
