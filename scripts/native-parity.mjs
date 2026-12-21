import { readFileSync, writeFileSync, existsSync, rmSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const DATA = "/tmp/parity-data.json";
const DBFILE = "/tmp/parity-native.db";

const SCHEMA = (() => {
  const src = readFileSync(new URL("../src/lib/local-db.ts", import.meta.url), "utf8");
  const m = src.match(/export const SCHEMA = `([\s\S]*?)`;/);
  if (!m) throw new Error("SCHEMA not found in src/lib/local-db.ts");
  return m[1];
})();

const QUERIES = {
  count: "SELECT COUNT(*) AS n FROM invoices",
  salesTotal:
    "SELECT COALESCE(SUM(total),0) AS v FROM invoices WHERE type IN ('cash_sale','credit_sale')",
  purchasesTotal: "SELECT COALESCE(SUM(total),0) AS v FROM invoices WHERE type = 'purchase'",
  paidTotal: "SELECT COALESCE(SUM(paid),0) AS v FROM invoices WHERE type IN ('cash_sale','credit_sale','purchase')",
  stockTotal: "SELECT COALESCE(SUM(qty * COALESCE(cost_price,0)),0) AS v FROM products",
  salesMonth: "SELECT COALESCE(SUM(sales_effect),0) AS v FROM invoices WHERE cairo_month = ?",
  salesDay: "SELECT COALESCE(SUM(sales_effect),0) AS v FROM invoices WHERE cairo_day = ?",
  balances: `SELECT p.id, COALESCE(p.opening_balance,0)
       + COALESCE((SELECT SUM(i.total) FROM invoices i WHERE i.party_id = p.id AND i.type IN ('cash_sale','credit_sale','purchase')),0)
       - COALESCE((SELECT SUM(pay.amount) FROM payments pay WHERE pay.party_id = p.id),0) AS balance
     FROM parties p ORDER BY balance DESC, p.id ASC`,
  page: "SELECT id, number, total FROM invoices ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT 50 OFFSET 0",
  lines: "SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS v FROM invoice_items",
};

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generate() {
  const rnd = mulberry(20261221);
  const customers = [];
  const suppliers = [];
  for (let i = 0; i < 205; i += 1) customers.push({ id: `c${i}`, kind: "customer", name: `عميل ${i}`, opening: i % 7 === 0 ? 40 : 0 });
  for (let i = 0; i < 10; i += 1) suppliers.push({ id: `s${i}`, kind: "supplier", name: `مورد ${i}`, opening: 0 });
  const parties = [...customers, ...suppliers];
  const products = [];
  for (let i = 0; i < 400; i += 1) {
    products.push({ id: `p${i}`, name: `صنف ${i}`, qty: Math.round(rnd() * 500), cost: Math.round(rnd() * 2000) / 10, sale: Math.round(rnd() * 3000) / 10 });
  }
  const invoices = [];
  const items = [];
  const payments = [];
  let lineId = 0;
  const N_INV = 10732;
  const N_LINES = 64200;
  const N_PAY = 3904;
  for (let i = 0; i < N_INV; i += 1) {
    const kind = i % 50 === 0 ? "purchase" : i % 97 === 0 ? "sale_return" : i % 3 === 0 ? "cash_sale" : "credit_sale";
    const party = kind === "purchase" ? suppliers[i % suppliers.length] : customers[i % customers.length];
    const day = `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`;
    const total = Math.round(rnd() * 500000) / 100;
    const paid = kind === "credit_sale" ? Math.round(total * (rnd() * 0.6) * 100) / 100 : total;
    invoices.push({
      id: `inv${i}`,
      number: `CS-${10000 + i}`,
      numberTail: 10000 + i,
      type: kind,
      partyId: party.id,
      partyName: party.name,
      total,
      paid,
      createdAt: `${day}T09:00:00.000Z`,
      day,
      month: day.slice(0, 7),
      salesEffect: kind === "sale_return" ? -total : kind === "cash_sale" || kind === "credit_sale" ? total : 0,
    });
  }
  const perInvoice = Math.ceil(N_LINES / N_INV);
  for (let i = 0; i < N_INV; i += 1) {
    const inv = invoices[i];
    for (let k = 0; k < perInvoice; k += 1) {
      const p = products[(i * 7 + k) % products.length];
      const qty = 1 + Math.floor(rnd() * 5);
      items.push({ id: `l${lineId++}`, invoiceId: inv.id, productId: p.id, qty, price: p.sale, total: Math.round(qty * p.sale * 100) / 100 });
    }
  }
  for (let i = 0; i < N_PAY; i += 1) {
    const party = customers[i % customers.length];
    payments.push({
      id: `pay${i}`,
      partyId: party.id,
      partyType: "customer",
      amount: Math.round(rnd() * 100000) / 100,
      paidAt: `2026-06-${String(1 + (i % 28)).padStart(2, "0")}T10:00:00.000Z`,
    });
  }
  items.length = Math.min(items.length, N_LINES);
  const data = { parties, products, invoices, items, payments };
  writeFileSync(DATA, JSON.stringify(data));
  return data;
}

function readData() {
  return JSON.parse(readFileSync(DATA, "utf8"));
}

function openNative() {
  const db = new DatabaseSync(DBFILE);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
  return db;
}

function loadNative(data) {
  if (existsSync(DBFILE)) rmSync(DBFILE);
  const db = openNative();
  db.exec("BEGIN");
  const insP = db.prepare("INSERT INTO parties (id,kind,name,opening_balance) VALUES (?,?,?,?)");
  for (const p of data.parties) insP.run(p.id, p.kind, p.name, p.opening);
  const insPr = db.prepare("INSERT INTO products (id,name,qty,sale_price,cost_price) VALUES (?,?,?,?,?)");
  for (const p of data.products) insPr.run(p.id, p.name, p.qty, p.sale, p.cost);
  const insI = db.prepare(
    "INSERT INTO invoices (id,number,type,party_id,party_name,number_tail,total,paid,created_at,cairo_day,cairo_month,sales_effect) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  for (const i of data.invoices) insI.run(i.id, i.number, i.type, i.partyId, i.partyName, i.numberTail, i.total, i.paid, i.createdAt, i.day, i.month, i.salesEffect);
  const insL = db.prepare("INSERT INTO invoice_items (id,invoice_id,product_id,qty,price,total) VALUES (?,?,?,?,?,?)");
  for (const l of data.items) insL.run(l.id, l.invoiceId, l.productId, l.qty, l.price, l.total);
  const insPay = db.prepare("INSERT INTO payments (id,party_id,party_type,amount,paid_at) VALUES (?,?,?,?,?)");
  for (const p of data.payments) insPay.run(p.id, p.partyId, p.partyType, p.amount, p.paidAt);
  db.exec("COMMIT");
  return db;
}

function numbersNative(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql) => db.prepare(sql).all();
  const count = one(QUERIES.count).n;
  const salesTotal = one(QUERIES.salesTotal).v;
  const purchasesTotal = one(QUERIES.purchasesTotal).v;
  const paidTotal = one(QUERIES.paidTotal).v;
  const stockTotal = one(QUERIES.stockTotal).v;
  const salesMonth = one(QUERIES.salesMonth, "2026-06").v;
  const salesDay = one(QUERIES.salesDay, "2026-06-01").v;
  const balances = all(QUERIES.balances).map((r) => [r.id, Math.round(Number(r.balance) * 100) / 100]);
  const page = all(QUERIES.page).map((r) => r.id);
  const lines = one(QUERIES.lines);
  return {
    count,
    salesTotal: Math.round(salesTotal * 100) / 100,
    purchasesTotal: Math.round(purchasesTotal * 100) / 100,
    paidTotal: Math.round(paidTotal * 100) / 100,
    stockTotal: Math.round(stockTotal * 100) / 100,
    salesMonth: Math.round(salesMonth * 100) / 100,
    salesDay: Math.round(salesDay * 100) / 100,
    lines: lines.n,
    linesTotal: Math.round(lines.v * 100) / 100,
    balances: balances.slice(0, 100),
    balancesSum: Math.round(balances.reduce((s, [, v]) => s + v, 0) * 100) / 100,
    page,
  };
}

async function numbersSqljs(data) {
  const initSqlJs = (await import("sql.js")).default;
  const wasm = readFileSync(new URL("../node_modules/sql.js/dist/sql-wasm.wasm", import.meta.url));
  const SQL = await initSqlJs({ wasmBinary: wasm });
  const db = new SQL.Database();
  db.run(SCHEMA);
  db.run("BEGIN");
  for (const p of data.parties) db.run("INSERT INTO parties (id,kind,name,opening_balance) VALUES (?,?,?,?)", [p.id, p.kind, p.name, p.opening]);
  for (const p of data.products) db.run("INSERT INTO products (id,name,qty,sale_price,cost_price) VALUES (?,?,?,?,?)", [p.id, p.name, p.qty, p.sale, p.cost]);
  for (const i of data.invoices)
    db.run("INSERT INTO invoices (id,number,type,party_id,party_name,number_tail,total,paid,created_at,cairo_day,cairo_month,sales_effect) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", [
      i.id, i.number, i.type, i.partyId, i.partyName, i.numberTail, i.total, i.paid, i.createdAt, i.day, i.month, i.salesEffect,
    ]);
  for (const l of data.items) db.run("INSERT INTO invoice_items (id,invoice_id,product_id,qty,price,total) VALUES (?,?,?,?,?,?)", [l.id, l.invoiceId, l.productId, l.qty, l.price, l.total]);
  for (const p of data.payments) db.run("INSERT INTO payments (id,party_id,party_type,amount,paid_at) VALUES (?,?,?,?,?)", [p.id, p.partyId, p.partyType, p.amount, p.paidAt]);
  db.run("COMMIT");
  const one = (sql, args = []) => {
    const st = db.prepare(sql);
    st.bind(args);
    st.step();
    const row = st.getAsObject();
    st.free();
    return row;
  };
  const all = (sql) => {
    const st = db.prepare(sql);
    const rows = [];
    while (st.step()) rows.push(st.getAsObject());
    st.free();
    return rows;
  };
  const balances = all(QUERIES.balances).map((r) => [r.id, Math.round(Number(r.balance) * 100) / 100]);
  const lines = one(QUERIES.lines);
  const out = {
    count: one(QUERIES.count).n,
    salesTotal: Math.round(one(QUERIES.salesTotal).v * 100) / 100,
    purchasesTotal: Math.round(one(QUERIES.purchasesTotal).v * 100) / 100,
    paidTotal: Math.round(one(QUERIES.paidTotal).v * 100) / 100,
    stockTotal: Math.round(one(QUERIES.stockTotal).v * 100) / 100,
    salesMonth: Math.round(one(QUERIES.salesMonth, ["2026-06"]).v * 100) / 100,
    salesDay: Math.round(one(QUERIES.salesDay, ["2026-06-01"]).v * 100) / 100,
    lines: lines.n,
    linesTotal: Math.round(lines.v * 100) / 100,
    balances: balances.slice(0, 100),
    balancesSum: Math.round(balances.reduce((s, [, v]) => s + v, 0) * 100) / 100,
    page: all(QUERIES.page).map((r) => r.id),
  };
  db.close();
  return out;
}

const cmd = process.argv[2];

if (cmd === "gen") {
  const data = generate();
  console.log(JSON.stringify({ parties: data.parties.length, products: data.products.length, invoices: data.invoices.length, items: data.items.length, payments: data.payments.length }));
} else if (cmd === "native") {
  const data = readData();
  const base = process.memoryUsage().rss;
  const db = loadNative(data);
  const afterLoad = process.memoryUsage().rss;
  const nums = numbersNative(db);
  const afterQueries = process.memoryUsage().rss;
  db.close();
  console.log(JSON.stringify({ engine: "native", numbers: nums, dbBytes: statSync(DBFILE).size, rssLoadMB: Math.round((afterLoad - base) / 1048576), rssQueriesMB: Math.round((afterQueries - base) / 1048576) }));
} else if (cmd === "sqljs") {
  const data = readData();
  const base = process.memoryUsage().rss;
  const nums = await numbersSqljs(data);
  const after = process.memoryUsage().rss;
  console.log(JSON.stringify({ engine: "sqljs", numbers: nums, rssQueriesMB: Math.round((after - base) / 1048576) }));
} else if (cmd === "cycle") {
  const data = readData();
  let db = loadNative(data);
  const before = numbersNative(db);
  db.close();
  writeFileSync("/tmp/parity-backup.db", readFileSync(DBFILE));
  rmSync(DBFILE);
  if (existsSync("/tmp/parity-native.db-wal")) rmSync("/tmp/parity-native.db-wal");
  if (existsSync("/tmp/parity-native.db-shm")) rmSync("/tmp/parity-native.db-shm");
  writeFileSync(DBFILE, readFileSync("/tmp/parity-backup.db"));
  db = openNative();
  const after = numbersNative(db);
  db.close();
  const same = JSON.stringify(before) === JSON.stringify(after);
  console.log(JSON.stringify({ restored: same, count: after.count, salesTotal: after.salesTotal, balancesSum: after.balancesSum, stockTotal: after.stockTotal }));
} else {
  throw new Error("usage: native-parity.mjs gen|native|sqljs|cycle");
}
