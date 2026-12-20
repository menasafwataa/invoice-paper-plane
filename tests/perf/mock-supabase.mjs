/**
 * سيرفر Supabase وهمي للقياس: بيخلّي «النت شغال» حقيقي في الهارنس.
 *
 * البناء الاستاتيكي بيتعمل بـ`VITE_SUPABASE_URL=http://127.0.0.1:8899`، فكل طلب REST بيروح هنا
 * بدل السيرفر الحقيقي. الردود بتحاكي PostgREST اللي supabase-js بيتكلمه:
 *   - `HEAD /rest/v1/<table>` (select head:true) → عدّاد في `Content-Range`.
 *   - `GET /rest/v1/<table>` → صفوف من بيانات وهمية بنفس حجم بيانات مينا (٣٨ ألف فاتورة).
 *   - أي جدول مش معروف → [] (زي جدول فاضي على السيرفر).
 *
 * مفيش أي بيانات حقيقية هنا: كل الصفوف بتتولّد من الأرقام.
 */
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_PORT || 8899);
const N = {
  invoices: Number(process.env.MOCK_INVOICES || 38000),
  customers: 1000,
  suppliers: 100,
  products: 500,
  payments: 10000,
};

const at = (i) => new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString();

const products = Array.from({ length: N.products }, (_, i) => ({
  id: `p${i}`,
  name: `صنف ${i}`,
  code: String(1000 + i),
  unit: "قطعة",
  unit2_name: null,
  unit2_factor: null,
  unit2_price: null,
  cost_price: 40,
  sale_price: 60,
  qty: 100,
  min_qty: 0,
  category_id: null,
  stopped_at: null,
  created_at: at(i),
}));

const customers = Array.from({ length: N.customers }, (_, i) => ({
  id: `c${i}`,
  name: `عميل ${i}`,
  kind: "customer",
  opening_balance: 0,
  phone: null,
  credit_limit: 0,
  created_at: at(i),
}));

const suppliers = Array.from({ length: N.suppliers }, (_, i) => ({
  id: `s${i}`,
  name: `مورد ${i}`,
  kind: "supplier",
  opening_balance: 0,
  phone: null,
  created_at: at(i),
}));

const invoices = Array.from({ length: N.invoices }, (_, i) => ({
  id: `i${i}`,
  number: 10000 + i,
  invoice_type: i % 5 === 0 ? "purchase" : i % 3 === 0 ? "cash_sale" : "credit_sale",
  party_id: `c${i % N.customers}`,
  party_name: `عميل ${i % N.customers}`,
  subtotal: 1000 + i,
  discount: 0,
  extra_total: 0,
  total: 1000 + i,
  paid_amount: i % 2 ? 500 : 1000,
  created_at: at(i),
  updated_at: at(i),
  notes: null,
  stock_applied: true,
  created_by: "u-perf",
}));

const payments = Array.from({ length: N.payments }, (_, i) => ({
  id: `pay${i}`,
  party_type: i % 4 === 0 ? "supplier" : "customer",
  party_id: i % 4 === 0 ? `s${i % N.suppliers}` : `c${i % N.customers}`,
  party_name: `طرف ${i}`,
  amount: 100 + i,
  direction: "in",
  method: "cash",
  created_at: at(i),
  notes: null,
}));

/** جدول → صفوفه. اللي مش هنا بيرجع فاضي زي جدول لسه مفيش فيه حاجة. */
const TABLES = {
  products,
  parties: [...customers, ...suppliers],
  customers,
  suppliers,
  invoices,
  payments,
  app_settings: [{ id: "s1", store_name: "المندوب", currency: "EGP", pricing_mode: "party" }],
  settings: [{ id: "s1", store_name: "المندوب", currency: "EGP", pricing_mode: "party" }],
  branding: [],
  quotations: [],
  promotions: [],
  product_stock: [],
  receipts: [],
  invoice_items: [],
  price_lists: [],
  price_list_prices: [],
  warehouses: [],
  team: [],
};

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

/** فلتر بسيط: eq/gt/gte/lt/lte/in/neq على أي عمود. */
function applyFilters(rows, params) {
  let out = rows;
  for (const [key, raw] of params) {
    if (["select", "order", "limit", "offset", "columns", "apikey"].includes(key)) continue;
    const [op, ...rest] = String(raw).split(".");
    const value = rest.join(".");
    if (op === "eq") out = out.filter((r) => String(r[key]) === value);
    else if (op === "neq") out = out.filter((r) => String(r[key]) !== value);
    else if (op === "gt") out = out.filter((r) => String(r[key]) > value);
    else if (op === "gte") out = out.filter((r) => String(r[key]) >= value);
    else if (op === "lt") out = out.filter((r) => String(r[key]) < value);
    else if (op === "lte") out = out.filter((r) => String(r[key]) <= value);
    else if (op === "in") {
      const set = new Set(value.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, "")));
      out = out.filter((r) => set.has(String(r[key])));
    }
  }
  return out;
}

function applyOrder(rows, params) {
  const order = params.get("order");
  if (!order) return rows;
  const [col, dir] = order.split(".");
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => (String(a[col]) > String(b[col]) ? sign : String(a[col]) < String(b[col]) ? -sign : 0));
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const send = (code, body, headers = {}) => {
    res.writeHead(code, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,HEAD,POST,PATCH,DELETE,OPTIONS",
      "access-control-expose-headers": "Content-Range",
      ...headers,
    });
    res.end(body);
  };
  if (req.method === "OPTIONS") return send(204, "");

  // RPC: رد فاضي بدل ٤٠٤. ٤٠٤ كان بيخلّي التطبيق يعيد المحاولة في حلقة، والحلقة كانت
  // بتقفل الخيط الرئيسي فيقف الهارنس (٢٠ ديسمبر ٢٠٢٦).
  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([^/]+)$/);
  if (rpc) {
    const name = rpc[1];
    if (name === "my_companies") return send(200, JSON.stringify([{ id: "c-perf", name: "شركة القياس", role: "owner" }]), { "content-type": "application/json" });
    if (name === "data_epoch") return send(200, JSON.stringify("perf-epoch"), { "content-type": "application/json" });
    return send(200, JSON.stringify([]), { "content-type": "application/json" });
  }

  const m = url.pathname.match(/^\/rest\/v1\/([^/]+)$/);
  if (!m) {
    // auth وأي حاجة تانية: مش موجودة (التطبيق بيتعامل معاها محليًا).
    return send(404, JSON.stringify({ message: "not found" }));
  }
  const table = m[1];
  const rows = TABLES[table] ?? [];
  const params = url.searchParams;

  // العدّاد: supabase-js بيبعت HEAD مع Prefer: count=exact
  const wantsCount = req.method === "HEAD" || /count=exact/.test(req.headers["prefer"] ?? "");
  if (req.method === "HEAD") {
    return send(200, "", { "content-range": `0-0/${rows.length}` });
  }

  let out = applyOrder(applyFilters(rows, params), params);
  const total = out.length;
  const offset = num(params.get("offset")) ?? 0;
  const limit = num(params.get("limit"));
  if (limit !== null) out = out.slice(offset, offset + limit);
  else if (offset) out = out.slice(offset);

  const headers = { "content-type": "application/json", "content-range": `${offset}-${offset + Math.max(out.length - 1, 0)}/${total}` };
  if (wantsCount) headers["content-range"] = `0-0/${total}`;
  return send(200, JSON.stringify(out), headers);
});

server.listen(PORT, "127.0.0.1", () => {
  console.error(`MOCK_READY ${PORT} invoices=${N.invoices}`);
});
