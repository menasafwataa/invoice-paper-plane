"""
استيراد Excel/CSV: اختبار دالة import_master_data على قاعدة حقيقية مؤقتة.

    pip install pgserver
    python3 tests-db/run_import_tests.py

بيتأكد من: الإنشاء، المطابقة بالموبايل (بصيغ مختلفة) وبالاسم، إن التحديث بيمس الحقول اللي
في الملف بس، إن الصف الغلط بيرجع برقمه وبيلغي الملف كله، وإن المندوب مش بيحدد رصيد افتتاحي.
"""
import pgserver, json, subprocess, shutil, os

shutil.rmtree('/tmp/pgi/data', ignore_errors=True)
os.makedirs('/tmp/pgi', exist_ok=True)
db = pgserver.get_server('/tmp/pgi/data', cleanup_mode='stop')

stub = open('tests-db/stub.sql').read()
DRIZZLE = [
    '0000_migration.sql', '0001_settings_language_currency_protection.sql', '0002_invoice_hardening.sql',
    '0003_delete_my_data.sql', '0004_company_roles.sql', '0005_extra_charges.sql', '0006_batch6.sql',
    '0007_batch7.sql', '0008_batch8.sql', '0009_batch9.sql', '0010_storage_owner_policies.sql',
    '0011_delete_invoice_guard.sql',
]
SUPABASE = [
    '20261206000000_party_code.sql',
    '20261205200000_product_categories.sql',
    '20261206090000_import_master_data.sql',
]


def run(q):
    r = subprocess.run(['psql', db.get_uri(), '-X', '-A', '-t', '-f', '-'], input=q,
                       capture_output=True, text=True)
    return r.stdout + r.stderr


def must(q, label):
    out = run(q)
    assert 'ERROR' not in out, f'{label}: {out}'
    return out


must(stub, 'stub')
for f in DRIZZLE:
    must(open('drizzle/migrations/' + f).read(), f)
for f in SUPABASE:
    must(open('supabase/migrations/' + f).read(), f)
must(open('supabase/migrations/20261206090000_import_master_data.sql').read(), 'import migration re-run')

U1 = '11111111-1111-1111-1111-111111111111'   # المالك
U2 = '22222222-2222-2222-2222-222222222222'   # مندوب في نفس الشركة
C1 = '33333333-3333-3333-3333-333333333333'
must(f"insert into auth.users(id,email) values ('{U1}','a'),('{U2}','b');", 'users')
# التسجيل بيعمل شركة لصاحبها لوحده؛ مندوب تاني بنضيفه بنفس الشركة.
must(f"""
insert into company_members(company_id,user_id,role)
select company_id, '{U2}', 'rep' from company_members where user_id = '{U1}'
on conflict (user_id) do update set company_id = excluded.company_id, role = 'rep';
""", 'rep member')

fails = 0


def as_user(u, q):
    return run(f"set app.uid='{u}'; set role authenticated; {q}; reset role;")


def ok(label, q, u=U1):
    global fails
    out = as_user(u, q)
    if 'ERROR' in out:
        print('FAIL', label, out.strip()[:600])
        fails += 1
    else:
        print('ok  ', label)
    return out


def err(label, q, frag, u=U1):
    global fails
    out = as_user(u, q)
    if 'ERROR' in out and frag in out:
        print('ok  ', label)
    else:
        print('FAIL', label, out.strip()[:600])
        fails += 1
    return out


def val(u, q):
    out = run(f"set app.uid='{u}'; set role authenticated; {q}")
    lines = [l.strip() for l in out.splitlines() if l.strip() and l.strip() not in ('SET', 'RESET') and not l.startswith('NOTICE')]
    return lines[0] if lines else ''


def imp(kind, rows, u=U1):
    payload = json.dumps([{'row': r['row'], 'values': r['values']} for r in rows], ensure_ascii=False)
    return f"select import_master_data('{kind}', '{payload}'::jsonb)"


# --- عملاء: إنشاء، مطابقة بالموبايل بصيغة تانية، مطابقة بالاسم
ok('import two customers', imp('customers', [
    {'row': 2, 'values': {'name': 'أحمد علي', 'phone': '01012345678', 'address': 'شبرا', 'opening_balance': 150, 'credit_limit': 500}},
    {'row': 3, 'values': {'name': 'محمد حسن', 'phone': '+201009988776', 'opening_balance': 40}},
]))
n = val(U1, "select count(*) from customers")
assert n == '2', n
print('ok   two customers created')

ok('same phone in another format updates, not duplicates', imp('customers', [
    {'row': 2, 'values': {'name': 'احمد علي', 'phone': '201012345678', 'address': 'شبرا الخيمة'}},
]))
n = val(U1, "select count(*) from customers")
assert n == '2', n
assert val(U1, "select address from customers where name like 'احمد%'") == 'شبرا الخيمة'
print('ok   updated the same row (no duplicate), address changed')

op = val(U1, "select opening_balance from customers where name like 'احمد%'")
assert float(op) == 150, op
print('ok   opening balance kept: not in this file, so untouched')

ok('match by name when the file has no phone', imp('customers', [
    {'row': 2, 'values': {'name': 'محمد حسن', 'opening_balance': 90}},
]))
n = val(U1, "select count(*) from customers")
assert n == '2', n
assert float(val(U1, "select opening_balance from customers where name='محمد حسن'")) == 90
print('ok   matched by name, balance updated')

# --- الأصناف: إنشاء بقسم، مطابقة بالكود لما الاسم مختلف
ok('import two items with a category', imp('products', [
    {'row': 2, 'values': {'name': 'سكر ١ كيلو', 'code': 'SKU-1', 'unit': 'كيس', 'sale_price': 25, 'cost_price': 20, 'qty': 100, 'min_qty': 10, 'category': 'بقالة'}},
    {'row': 3, 'values': {'name': 'شاي', 'code': 'SKU-2', 'sale_price': 60}},
]))
n = val(U1, "select count(*) from products")
assert n == '2', n
cat = val(U1, "select category_id from products where code='SKU-1'")
assert cat != '' and cat != 'NULL', cat
print('ok   two items created, first one got its category')

ok('same code, different name updates the item', imp('products', [
    {'row': 2, 'values': {'name': 'سكر كيلو', 'code': 'SKU-1', 'sale_price': 27}},
]))
n = val(U1, "select count(*) from products")
assert n == '2', n
assert float(val(U1, "select sale_price from products where code='SKU-1'")) == 27
assert float(val(U1, "select qty from products where code='SKU-1'")) == 100
print('ok   matched by code, price changed, stock untouched')

# --- يا كله يا ولا حاجة: صف غلط بيلغي الملف كله
before = val(U1, "select count(*) from customers")
out = err('a bad row rejects the whole file', imp('customers', [
    {'row': 2, 'values': {'name': 'عميل جديد سليم', 'phone': '01111111111'}},
    {'row': 3, 'values': {'name': 'عميل غلط', 'opening_balance': 'كلام'}},
]), 'الصف 3')
assert val(U1, "select count(*) from customers") == before
assert val(U1, "select count(*) from customers where name='عميل جديد سليم'") == '0'
print('ok   nothing was written (all-or-nothing)')

err('empty name rejected with its row', imp('customers', [{'row': 7, 'values': {'name': '  '}}]), 'الصف 7')
err('letters in a phone rejected', imp('customers', [{'row': 4, 'values': {'name': 'س', 'phone': '01abc2345'}}]), 'فيه حروف')
err('empty file rejected', "select import_master_data('customers','[]'::jsonb)", 'مفيش صفوف')
err('unknown kind rejected', "select import_master_data('invoices','[{\"name\":\"x\"}]'::jsonb)", 'غير معروف')

# --- المندوب: رصيد افتتاحي بيتسجل صفر، وتعديل صنف موجود ممنوع
ok('rep imports a customer with a balance', imp('customers', [
    {'row': 2, 'values': {'name': 'عميل المندوب', 'phone': '01222222222', 'opening_balance': 300}},
], u=U2), u=U2)
bal = val(U2, "select opening_balance from customers where name='عميل المندوب'")
assert float(bal) == 0, bal
print('ok   rep opening balance saved as 0')

err('rep cannot change an existing item', imp('products', [
    {'row': 2, 'values': {'name': 'سكر كيلو', 'sale_price': 30}},
], u=U2), 'موجود بالفعل', u=U2)

ok('rep can still add a brand new item', imp('products', [
    {'row': 2, 'values': {'name': 'صنف جديد للمندوب', 'sale_price': 12}},
], u=U2), u=U2)
print('FAILS:', fails)
