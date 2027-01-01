"""A payment larger than the invoice, against the real database.

The two cases Mena hit in real use, run through save_invoice and update_invoice on a temporary
Postgres with every migration applied:

  * supplier كريم صابر: invoice 2,648, he paid 65,555 (11 Dec 2026).
  * customer سامي عبد الله: invoice 66,376.05, he paid 76,555, the 4,623.05 over it credited twice
    by the old excess voucher.

What this holds the database to: the whole amount is stored on the invoice, the party's balance
moves by it exactly once, no voucher is written for the excess, and saving the same edit again
moves nothing. A negative paid amount is still refused.

    pip install pgserver
    python3 tests-db/run_paid_above_total.py
"""
import glob
import json
import os
import re
import shutil
import subprocess

import pgserver

os.makedirs("/tmp/pgt-paid", exist_ok=True)
shutil.rmtree("/tmp/pgt-paid/data", ignore_errors=True)
db = pgserver.get_server("/tmp/pgt-paid/data", cleanup_mode="stop")


def run(q):
    r = subprocess.run(
        ["psql", db.get_uri(), "-X", "-A", "-t", "-f", "-"],
        input=q,
        capture_output=True,
        text=True,
    )
    return r.stdout + r.stderr


def must(q, label):
    out = run(q)
    assert "ERROR" not in out, f"{label}: {out[:800]}"
    return out


must(open("tests-db/stub.sql").read(), "stub")
for f in sorted(glob.glob("drizzle/migrations/0*.sql")):
    must(open(f).read(), os.path.basename(f))
for f in sorted(glob.glob("supabase/migrations/*.sql")):
    must(open(f).read(), os.path.basename(f))
print("ok   every migration applied")

U1 = "11111111-1111-1111-1111-111111111111"
must(f"insert into auth.users(id,email) values ('{U1}','a');", "user")


def as_user(q):
    return run(f"set app.uid='{U1}'; set role authenticated; {q}; reset role;")


def val(q):
    out = as_user(q)
    lines = [
        l.strip()
        for l in out.splitlines()
        if l.strip() and l.strip() not in ("SET", "RESET") and not l.startswith("NOTICE")
    ]
    return lines[0] if lines else ""


def ok(label, q):
    out = as_user(q)
    assert "ERROR" not in out, f"{label}: {out[:800]}"
    print("ok  ", label)
    return out


def item(pid, qty, price, name):
    return json.dumps(
        {"product_id": pid, "product_name": name, "qty": qty, "price": price, "total": 0}
    )


def save(typ, items, **kw):
    inv = {
        "invoice_type": typ,
        "party_name": "x",
        "subtotal": 0,
        "discount": 0,
        "total": 0,
        "paid_amount": 0,
    }
    inv.update(kw)
    return f"select id, number, total, paid_amount from save_invoice('{json.dumps(inv, ensure_ascii=False)}'::jsonb,'[{','.join(items)}]'::jsonb)"


def edit(invoice_id, items, **kw):
    inv = {"party_name": "x", "discount": 0}
    inv.update(kw)
    return f"select id, total, paid_amount from update_invoice('{invoice_id}','{json.dumps(inv, ensure_ascii=False)}'::jsonb,'[{','.join(items)}]'::jsonb)"


def saved_row(out):
    """The invoice row save_invoice returned: (id, number, total, paid)."""
    m = re.search(
        r"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\|([^|\n]*)\|([^|\n]*)\|([^|\n]*)",
        out,
    )
    assert m, out[:400]
    return m.group(1), m.group(2), m.group(3).strip(), m.group(4).strip()


def balance(kind, name):
    pid = val(f"select id from {kind} where name='{name}'")
    return val(f"select balance from party_balances() where party_id='{pid}'")


# ---- supplier: invoice 7,193, paid 10,000 -------------------------------------------------------
ok("supplier item", "insert into products(name,cost_price,sale_price,qty) values ('صنف المورد',1,7193,100)")
sup_item = val("select id from products where name='صنف المورد'")
out = ok(
    "purchase 7,193 paid 10,000 is accepted",
    save("purchase", [item(sup_item, 1, 7193, "صنف المورد")], party_name="كريم صابر", paid_amount=10000),
)
pu, _num, total, paid = saved_row(out)
assert (float(total), float(paid)) == (7193.0, 10000.0), (total, paid)
print("     stored total 7,193.00, paid 10,000.00")
bal = balance("suppliers", "كريم صابر")
assert float(bal) == -2807.0, bal
print("ok   supplier balance -2,807.00 (the 10,000 less the 7,193 invoice, as credit)")

ok("edit the same invoice, paid 10,000 again", edit(pu, [item(sup_item, 1, 7193, "صنف المورد")], party_name="كريم صابر", paid_amount=10000))
bal2 = balance("suppliers", "كريم صابر")
assert float(bal2) == -2807.0, bal2
print("ok   saving the edit again leaves the balance at -2,807.00 (no second movement)")
assert val("select count(*) from payments") == "0", "a voucher was written for the excess"
print("ok   no voucher row was written for the excess")

# ---- customer: invoice 11,821.50, paid 21,000 ---------------------------------------------------
ok("customer item", "insert into products(name,cost_price,sale_price,qty) values ('صنف العميل',1,11821.5,100)")
cus_item = val("select id from products where name='صنف العميل'")
out = ok(
    "credit sale 11,821.50 paid 21,000 is accepted",
    save("credit_sale", [item(cus_item, 1, 11821.5, "صنف العميل")], party_name="سامي عبد الله", paid_amount=21000),
)
cr, _num, total, paid = saved_row(out)
assert (float(total), float(paid)) == (11821.5, 21000.0), (total, paid)
bal = balance("customers", "سامي عبد الله")
assert float(bal) == -9178.5, bal
print("ok   customer balance -9,178.50 (the excess, as credit)")

ok("edit the same invoice twice, paid 21,000 both times",
   edit(cr, [item(cus_item, 1, 11821.5, "صنف العميل")], party_name="سامي عبد الله", paid_amount=21000))
ok("second save of the same edit",
   edit(cr, [item(cus_item, 1, 11821.5, "صنف العميل")], party_name="سامي عبد الله", paid_amount=21000))
bal2 = balance("customers", "سامي عبد الله")
assert float(bal2) == -9178.5, bal2
print("ok   the balance still moves once: -9,178.50 after two more saves")
assert val("select count(*) from payments") == "0", "a voucher was written for the excess"
print("ok   still no voucher row")

# ---- the refusal that must stay ----------------------------------------------------------------
out = as_user(save("credit_sale", [item(cus_item, 1, 100, "صنف العميل")], party_name="سامي عبد الله", paid_amount=-1))
assert "invalid paid amount" in out, out[:400]
print("ok   a negative paid amount is still refused")

print("ALL OK")
