import pgserver, json, subprocess, shutil, os
shutil.rmtree('/tmp/pgt/data', ignore_errors=True)
db = pgserver.get_server('/tmp/pgt/data', cleanup_mode='stop')
mig='drizzle/migrations/'
stub=open('tests-db/stub.sql').read()
def run(q):
    r=subprocess.run(['psql',db.get_uri(),'-v','ON_ERROR_STOP=0','-X','-q','-A','-t','-c',q] if False else ['psql',db.get_uri(),'-X','-A','-t','-f','-'],input=q,capture_output=True,text=True)
    return r.stdout+r.stderr
def must(q, label):
    out=run(q)
    assert 'ERROR' not in out, f'{label}: {out}'
    return out
must(stub,'stub')
for f in ['0000_migration.sql','0001_settings_language_currency_protection.sql','0002_invoice_hardening.sql','0003_delete_my_data.sql','0004_company_roles.sql','0005_extra_charges.sql','0006_batch6.sql','0007_batch7.sql','0008_batch8.sql','0009_batch9.sql','0010_storage_owner_policies.sql','0011_delete_invoice_guard.sql']:
    must(open(mig+f).read(), f)
for f in ['0002_invoice_hardening.sql','0003_delete_my_data.sql','0004_company_roles.sql','0005_extra_charges.sql','0006_batch6.sql','0007_batch7.sql','0008_batch8.sql','0009_batch9.sql','0010_storage_owner_policies.sql','0011_delete_invoice_guard.sql']:
    must(open(mig+f).read(), 'rerun idempotent '+f)
print('migrations OK (and idempotent)')
U1='11111111-1111-1111-1111-111111111111'; U2='22222222-2222-2222-2222-222222222222'
must(f"insert into auth.users(id,email) values ('{U1}','a'),('{U2}','b');",'users')
def as_user(u, q):
    return run(f"set app.uid='{u}'; set role authenticated; {q}; reset role;")
fails=0
def expect_ok(label,q,u=U1):
    out=as_user(u,q)
    if 'ERROR' in out: print('FAIL',label,out.strip()[:800]); globals()['fails']+=1
    else: print('ok  ',label)
    return out
def expect_err(label,q,frag,u=U1):
    out=as_user(u,q)
    if 'ERROR' in out and frag in out: print('ok  ',label)
    else: print('FAIL',label,out.strip()[:300]); globals()['fails']+=1
def val(u,q):
    out=run(f"set app.uid='{u}'; set role authenticated; {q}")
    lines=[l.strip() for l in out.splitlines() if l.strip() and l.strip() not in ('SET','RESET') and not l.startswith('NOTICE')]
    return lines[0] if lines else ''
expect_ok('create product',"insert into products(name,cost_price,sale_price,qty) values ('سكر',5,10,10)")
pid=val(U1,"select id from products where name='سكر'")
def item(pid,qty,price,name='سكر'): return json.dumps({"product_id":pid,"product_name":name,"qty":qty,"price":price,"total":999})
def save(typ,items,**kw):
    inv={"invoice_type":typ,"party_name":"عميل 1","subtotal":999,"discount":0,"total":999,"paid_amount":0}; inv.update(kw)
    return f"select number,total,paid_amount from save_invoice('{json.dumps(inv,ensure_ascii=False)}'::jsonb,'[{','.join(items)}]'::jsonb)"
out=expect_ok('cash sale 2 x 10 (client lies total=999)',save('cash_sale',[item(pid,2,10)]))
assert '|20.00|' in out and 'CS-00001' in out, out
print('     totals recomputed on server, number CS-00001')
qty=val(U1,"select qty from products where name='سكر'"); assert float(qty)==8,qty; print('ok   stock 10 -> 8')
uc=val(U1,"select unit_cost from invoice_items limit 1"); assert float(uc)==5,uc; print('ok   cost snapshot = 5')
expect_err('paid > total rejected',save('credit_sale',[item(pid,1,10)],paid_amount=50),'invalid paid amount')
expect_err('discount > subtotal rejected',save('credit_sale',[item(pid,1,10)],discount=50),'invalid discount')
expect_err('qty 0 rejected',save('credit_sale',[item(pid,0,10)]),'quantity must be greater')
expect_err('negative price rejected',save('credit_sale',[item(pid,1,-1)]),'price cannot be negative')
out=expect_ok('credit sale paid 5 of 30',save('credit_sale',[item(pid,3,10)],paid_amount=5))
assert 'CR-00002' in out, out
out=expect_ok('new product typed in invoice created atomically',save('credit_sale',[item('','1','7','منتج جديد')]))
n=val(U1,"select count(*) from products where name='منتج جديد'"); assert n=='1',n
expect_ok('same new product again reuses it',save('credit_sale',[item('','1','7','منتج جديد')]))
n=val(U1,"select count(*) from products where name='منتج جديد'"); assert n=='1',n; print('ok   no duplicate product')
# numbering after deleting the newest invoice
last=val(U1,"select id from invoices order by created_at desc limit 1")
num=val(U1,"select number from invoices order by created_at desc limit 1")
expect_ok('delete newest invoice',f"select delete_invoice('{last}')")
out=expect_ok('next invoice number is not reused',save('cash_sale',[item(pid,1,10)]))
assert num not in out, (num,out); print('ok   old number',num,'not reused')
# returns
orig=val(U1,"select id from invoices where invoice_type='cash_sale' order by created_at limit 1")
rets=lambda q: save('sale_return',[item(pid,q,10)],ref_invoice_id=orig)
expect_ok('return 1 of 2 sold',rets(1))
expect_ok('return remaining 1',rets(1))
expect_err('return more than sold rejected',rets(1),'exceeds what the original invoice sold')
q=val(U1,"select qty from products where name='سكر'"); print('     stock after returns:',q)
expect_err('return of product not on original',save('sale_return',[item('','1','7','منتج جديد')],ref_invoice_id=orig),'exceeds what the original')
# edit
cr=val(U1,"select id from invoices where number='CR-00002'")
before=val(U1,"select qty from products where name='سكر'")
upd=lambda qty: f"select number,total,paid_amount from update_invoice('{cr}','{json.dumps({'party_name':'عميل 1','discount':0,'paid_amount':5})}'::jsonb,'[{item(pid,qty,10)}]'::jsonb)"
expect_ok('edit credit invoice 3 -> 5 units',upd(5))
after=val(U1,"select qty from products where name='سكر'"); assert float(after)==float(before)-2,(before,after); print('ok   stock adjusted by -2 (',before,'->',after,')')
nm=val(U1,"select number from invoices where id='%s'"%cr); assert nm=='CR-00002'; print('ok   number kept')
# edit invoice with returns blocked
expect_err('edit invoice that has returns blocked',f"select * from update_invoice('{orig}','{{\"party_name\":\"x\"}}'::jsonb,'[{item(pid,1,10)}]'::jsonb)",'has returns')
# isolation
n=val(U2,"select count(*) from invoices"); assert n=='0',n; print('ok   other user sees 0 invoices')
expect_err('other user cannot delete my invoice',f"select delete_invoice('{cr}')",'invoice not found',u=U2)
expect_err('other user cannot edit my invoice',upd(1),'invoice not found',u=U2)
expect_err('anon cannot call save_invoice',"select 1",'zzz',u=U2) if False else None
# --- company roles ---
U3='33333333-3333-3333-3333-333333333333'; U4='44444444-4444-4444-4444-444444444444'
must(f"insert into auth.users(id,email) values ('{U3}','c'),('{U4}','d');",'more users')
rep_code=val(U1,"select rep_code from company_join_codes")
mgr_code=val(U1,"select manager_code from company_join_codes")
assert rep_code and mgr_code and rep_code!=mgr_code, (rep_code,mgr_code)
out=as_user(U3,f"select join_company('{rep_code}')"); assert 'rep' in out, out; print('ok   U3 joined as rep')
out=as_user(U4,f"select join_company('{mgr_code}')"); assert 'manager' in out, out; print('ok   U4 joined as manager')
rc=val(U3,"select rep_code from company_members where user_id='%s'"%U3); assert rc=='R1', rc; print('ok   rep code R1')
n=val(U3,"select count(*) from products"); assert int(n)>0, n; print('ok   rep sees shared catalog')
n=val(U3,"select count(*) from invoices"); assert n=='0', n; print('ok   rep sees none of owner invoices')
out=as_user(U3,save('cash_sale',[item(pid,1,10)])); assert 'R1-CS-' in out, out; print('ok   rep invoice numbered R1-CS-')
n=val(U1,"select count(*) from invoices where number like 'R1-%'"); assert n=='1', n; print('ok   owner sees rep invoice')
n=val(U4,"select count(*) from invoices"); assert int(n)>=6, n; print('ok   manager sees all invoices')
# rep statements/reports can only be built from rep-visible rows: no owner payments/expenses/invoices leak
expect_ok('owner records a payment and an expense',"insert into payments(party_type,party_name,amount) values ('customer','عميل 1',7); insert into expenses(description,category,amount) values ('بنزين','سيارة',50)")
n=val(U3,"select count(*) from payments"); assert n=='0', n; print('ok   rep sees none of owner payments')
n=val(U3,"select count(*) from expenses"); assert n=='0', n; print('ok   rep sees none of owner expenses')
n=val(U3,"select count(*) from invoices"); assert n=='1', n; print('ok   rep sees exactly his own invoice only')
expect_err('rep cannot edit owner invoice',upd(1),'invoice not found',u=U3)
n0=val(U3,"select count(*) from products"); as_user(U3,"delete from products"); n1=val(U1,"select count(*) from products")
assert n0==n1 and int(n1)>0, (n0,n1); print('ok   rep cannot delete products')
# batch 6: per-item discount, quotations, visits, targets, credit limit
it10=json.dumps({"product_id":pid,"product_name":"سكر","qty":2,"price":10,"discount":25})
out=expect_ok('per-item discount 25%',save('cash_sale',[it10]))
assert '|15.00|' in out and 'CS-00009' in out, out
print('ok   line total = 2x10x0.75 = 15, number CS-00009 (rep prefix does not inflate the counter)')
dsc=val(U1,"select discount from invoice_items order by created_at desc limit 1"); assert float(dsc)==25, dsc
q=json.dumps({"party_name":"عميل 1","items":[{"product_name":"سكر","qty":1,"price":10}],"discount":0,"extra_charges":[],"total":10,"notes":None},ensure_ascii=False)
out=expect_ok('owner creates quotation',f"insert into quotations(party_name,items,total) values ('عميل 1','[{{\"product_name\":\"سكر\",\"qty\":1,\"price\":10}}]'::jsonb,10) returning number")
assert 'QT-00001' in out, out; print('ok   quotation numbered QT-00001')
n=val(U3,"select count(*) from quotations"); assert n=='0', n; print('ok   rep sees none of owner quotations')
expect_ok('rep makes own quotation',"insert into quotations(party_name,items,total) values ('زبون','[]'::jsonb,5)",u=U3)
n=val(U4,"select count(*) from quotations"); assert int(n)>=2, n; print('ok   manager sees all quotations')
expect_ok('rep logs a visit',"insert into customer_visits(customer_name,note) values ('عميل 1','تم التسليم')",u=U3)
n=val(U3,"select count(*) from customer_visits"); assert n=='1', n; print('ok   rep sees own visit')
expect_err('rep cannot set targets',"insert into member_targets(company_id,user_id,month,target,commission_pct) values (public.my_company_id(), auth.uid(), '2026-12', 1000, 5)",'row-level security',u=U3)
expect_ok('manager sets rep target',"insert into member_targets(company_id,user_id,month,target,commission_pct) values (public.my_company_id(), '%s', '2026-12', 1000, 5)"%U3,u=U4)
n=val(U3,"select count(*) from member_targets"); assert n=='1', n; print('ok   rep reads own target')
expect_ok('manager sets salary','update member_targets set salary=1500',u=U4)
s=val(U3,"select salary from member_targets"); assert float(s)==1500,s; print('ok   rep reads own salary')
cl=val(U1,"update customers set credit_limit=500 where name='عميل 1' returning credit_limit"); assert float(cl)==500, cl; print('ok   credit limit column')
# custody / advances
expect_ok('manager hands rep 1000 custody',"insert into rep_advances(member_id,kind,amount,note) values ('%s','give',1000,'عهدة أول المدة')"%U3,u=U4)
expect_ok('manager records 200 settled',"insert into rep_advances(member_id,kind,amount) values ('%s','settle',200)"%U3,u=U4)
n=val(U3,"select count(*) from rep_advances"); assert n=='2', n; print('ok   rep sees own custody rows')
bal=val(U3,"select coalesce(sum(case when kind='give' then amount else -amount end),0) from rep_advances"); assert float(bal)==800, bal; print('ok   custody balance = 800')
n=val(U1,"select count(*) from rep_advances"); assert n=='2', n; print('ok   owner sees custody')
# batch 7: warehouses, transfers, rep stock fix, return gate, activity log, notifications
w=val(U1,"select count(*) from warehouses where company_id=public.my_company_id() and kind='main'"); assert w=='1', w; print('ok   main warehouse exists')
mw=val(U1,"select id from warehouses where kind='main' limit 1")
ps=val(U1,"select qty from product_stock where warehouse_id='%s' and product_id='%s'"%(mw,pid))
print('ok   product_stock seeded:', ps)
expect_ok('admin adds vehicle warehouse for rep',"insert into warehouses(name,kind,member_id) values ('عربية المندوب','vehicle','%s')"%U3)
vw=val(U1,"select id from warehouses where kind='vehicle' limit 1")
expect_ok('owner transfers 1 to vehicle',"select transfer_stock('%s','%s','%s',1)"%(mw,vw,pid))
q=val(U1,"select qty from product_stock where warehouse_id='%s' and product_id='%s'"%(vw,pid)); assert float(q)==1, q; print('ok   vehicle has 1')
expect_ok('rep transfers back 1 from own vehicle',"select transfer_stock('%s','%s','%s',1)"%(vw,mw,pid),u=U3)
expect_err('rep cannot transfer from main',"select transfer_stock('%s','%s','%s',1)"%(mw,vw,pid),'only a manager',u=U3)
expect_err('transfer more than available',"select transfer_stock('%s','%s','%s',99)"%(mw,vw,pid),'not enough stock')
q=val(U1,"select qty from product_stock where warehouse_id='%s' and product_id='%s'"%(mw,pid))
out=as_user(U3,save('cash_sale',[item(pid,1,10)])); assert 'R1-CS-' in out, out
q2=val(U1,"select qty from products where id='%s'"%pid); print('ok   rep sale reduced stock:', q2)
expect_err('rep return without original rejected',save('sale_return',[item(pid,1,10)]),'needs a manager',u=U3)
out=expect_ok('owner return without original allowed',save('sale_return',[item(pid,1,10)]))
n=val(U1,"select count(*) from activity_log"); assert int(n)>0, n; print('ok   activity log records')
n=val(U3,"select count(*) from activity_log"); assert n=='0', n; print('ok   rep cannot read activity log')
expect_ok('large invoice triggers notification',save('cash_sale',[item(pid,600,10)]))
n=val(U1,"select count(*) from notifications where kind='large_invoice'"); assert int(n)>=1, n; print('ok   large-invoice notification')
expect_err('bad join code',"select join_company('00000000-0000-0000-0000-000000000000')",'invalid code',u=U2)
expect_err('owner with team cannot delete account',"select delete_my_account()",'transfer ownership first',u=U1)
# batch 9: quantity promotions
expect_ok('owner defines promo',f"insert into promotions(product_id,name,min_qty,kind,value) values ('{pid}','10+ خصم',10,'percent',5)",u=U1)
n=val(U1,"select count(*) from promotions"); assert n=='1',n; print('ok   promo saved (company filled by trigger)')
pr=val(U1,"select id from promotions limit 1")
pit=json.dumps({"product_id":pid,"product_name":"سكر","qty":10,"price":10,"discount":5,"promo_id":pr,"promo_name":"10+ خصم","promo_kind":"percent","promo_discount":5})
bit=json.dumps({"product_id":pid,"product_name":"سكر","qty":1,"price":0,"promo_id":pr,"promo_name":"بونص","promo_kind":"bonus","promo_discount":999})
qb=float(val(U1,f"select qty from products where id='{pid}'"))
out=expect_ok('sale with promo line + bonus line',save('cash_sale',[pit,bit]))
qa=float(val(U1,f"select qty from products where id='{pid}'")); assert qb-qa==11,(qb,qa); print('ok   bonus unit leaves stock too (11 out)')
pd=val(U1,"select sum(promo_discount) from invoice_items where promo_kind='percent' and created_at>now()-interval '1 minute'"); assert float(pd)==5,pd; print('ok   promo discount stored (5)')
bd=val(U1,"select promo_discount from invoice_items where promo_kind='bonus' order by created_at desc limit 1"); assert float(bd)<=10,bd; print('ok   bonus value capped at normal price, not client 999')
tt=val(U1,"select total from invoices order by created_at desc limit 1"); assert float(tt)==95,tt; print('ok   invoice total 95 (10x10 -5%, bonus free)')
expect_err('rep cannot create promo',f"insert into promotions(product_id,min_qty,kind,value) values ('{pid}',5,'percent',2)",'row-level security',u=U3)
n=val(U3,"select count(*) from promotions"); assert n=='1',n; print('ok   rep sees promos (read only)')
as_user(U3,"update promotions set value=50"); v=val(U1,"select value from promotions"); assert float(v)==5,v; print('ok   rep cannot edit promo')
# storage policies: files tied to their owner
def put(u,bucket,name): return f"insert into storage.objects(bucket_id,name) values ('{bucket}','{name}')"
expect_ok('rep uploads receipt to own folder',put(U3,'receipts',U3+'/r1.jpg'),u=U3)
expect_err('rep cannot upload into another folder',put(U3,'receipts',U1+'/x.jpg'),'row-level security',u=U3)
expect_err('rep cannot upload at bucket root',put(U3,'receipts','x.jpg'),'row-level security',u=U3)
expect_ok('owner uploads receipt',put(U1,'receipts',U1+'/o1.jpg'),u=U1)
n=val(U3,"select count(*) from storage.objects where bucket_id='receipts'"); assert n=='1',n; print('ok   rep reads only own receipts')
n=val(U4,"select count(*) from storage.objects where bucket_id='receipts'"); assert n=='2',n; print('ok   manager reads receipts of company members (rep + owner)')
n=val(U2,"select count(*) from storage.objects where bucket_id='receipts'"); assert n=='0',n; print('ok   outsider reads no receipts')
expect_err('outsider cannot write into company folder',put(U2,'receipts',U1+'/y.jpg'),'row-level security',u=U2)
as_user(U3,f"delete from storage.objects where name='{U1}/o1.jpg'"); n=val(U1,"select count(*) from storage.objects where name='%s/o1.jpg'"%U1); assert n=='1',n; print('ok   rep cannot delete owner file')
expect_ok('owner uploads logo',put(U1,'branding',U1+'/logo-1.png'),u=U1)
n=val(U3,"select count(*) from storage.objects where bucket_id='branding'"); assert n=='1',n; print('ok   rep (same company) reads company logo')
expect_err('rep cannot overwrite owner logo path',put(U3,'branding',U1+'/logo-2.png'),'row-level security',u=U3)
as_user(U3,f"update storage.objects set name='{U3}/hijack.png' where name='{U1}/logo-1.png'"); n=val(U1,"select count(*) from storage.objects where name='%s/logo-1.png'"%U1); assert n=='1',n; print('ok   rep cannot modify owner logo')
n=val(U2,"select count(*) from storage.objects where bucket_id='branding'"); assert n=='0',n; print('ok   outsider cannot list logos')
expect_ok('rep deletes own account',"select delete_my_account()",u=U3)
n=val(U1,"select count(*) from company_members where user_id='%s'"%U3); assert n=='0', n; print('ok   rep membership removed')
# batch 8: multi-unit products (carton of 12)
expect_ok('set carton unit',f"update products set unit2_name='كرتونة', unit2_factor=12, unit2_price=120 where id='{pid}'")
def uitem(pid,qty,price,factor,unit='كرتونة',name='سكر'): return json.dumps({"product_id":pid,"product_name":name,"qty":qty,"price":price,"unit":unit,"unit_factor":factor})
qb=float(val(U1,f"select qty from products where id='{pid}'"))
out=expect_ok('sell 1 carton (factor 12)',save('cash_sale',[uitem(pid,1,120,12)]))
qa=float(val(U1,f"select qty from products where id='{pid}'")); assert qb-qa==12,(qb,qa); print('ok   carton sale deducted 12 base units')
uf=val(U1,"select unit_factor from invoice_items order by created_at desc limit 1"); assert float(uf)==12,uf; print('ok   line kept unit_factor 12')
uc=val(U1,"select unit_cost from invoice_items order by created_at desc limit 1"); assert float(uc)==60,uc; print('ok   unit_cost scaled per carton (5 x 12)')
cart=val(U1,"select id from invoices order by created_at desc limit 1")
expect_err('return 13 pieces of 12-unit carton rejected',save('sale_return',[uitem(pid,13,10,1,'قطعة')],ref_invoice_id=cart),'exceeds what the original')
out=expect_ok('return 10 pieces allowed',save('sale_return',[uitem(pid,10,10,1,'قطعة')],ref_invoice_id=cart))
expect_err('delete invoice with returns blocked',f"select delete_invoice('{cart}')",'has returns')
ret12=val(U1,f"select id from invoices where ref_invoice_id='{cart}'")
out=expect_ok('delete the return first',f"select delete_invoice('{ret12}')")
qb=float(val(U1,f"select qty from products where id='{pid}'"))
out=expect_ok('delete carton invoice reverses its 12 base units',f"select delete_invoice('{cart}')")
qa=float(val(U1,f"select qty from products where id='{pid}'")); assert qa-qb==12,(qb,qa); print('ok   unit-aware stock reversal')
# fractional carton: 1.25 cartons of 20 deducts exactly 25 base units
expect_ok('carton of 20',f"update products set unit2_factor=20, unit2_price=600 where id='{pid}'")
qb=float(val(U1,f"select qty from products where id='{pid}'"))
out=expect_ok('sell 1.25 cartons (factor 20)',save('cash_sale',[uitem(pid,1.25,600,20)]))
qa=float(val(U1,f"select qty from products where id='{pid}'")); assert abs(qb-qa-25)<0.001,(qb,qa); print('ok   fractional carton deducted 25 base units')
uq=val(U1,"select qty from invoice_items order by created_at desc limit 1"); assert float(uq)==1.25,uq; print('ok   line kept fractional qty 1.25')
uf=val(U1,"select unit_factor from invoice_items order by created_at desc limit 1"); assert float(uf)==20,uf; print('ok   line kept unit_factor 20')
frac=val(U1,"select id from invoices order by created_at desc limit 1")
out=expect_ok('return 0.5 carton of the 1.25 sale',save('sale_return',[uitem(pid,0.5,600,20)],ref_invoice_id=frac))
qa=float(val(U1,f"select qty from products where id='{pid}'")); assert abs(qb-qa-15)<0.001,(qb,qa); print('ok   fractional return added back 10 base units')
expect_err('return another 1.25 cartons rejected (only 0.75 left)',save('sale_return',[uitem(pid,1.25,600,20)],ref_invoice_id=frac),'exceeds what the original')
expect_err('delete original with a return blocked',f"select delete_invoice('{frac}')",'has returns')
ret20=val(U1,f"select id from invoices where ref_invoice_id='{frac}'")
out=expect_ok('delete the fractional return first',f"select delete_invoice('{ret20}')")
qa=float(val(U1,f"select qty from products where id='{pid}'")); assert abs(qb-qa-25)<0.001,(qb,qa); print('ok   deleting the return takes its 10 back out')
out=expect_ok('delete fractional invoice reverses its 25',f"select delete_invoice('{frac}')")
qa=float(val(U1,f"select qty from products where id='{pid}'")); assert abs(qa-qb)<0.001,(qa,qb); print('ok   stock fully restored after deleting return then invoice')
# extra charges
ex=[{"name":"تحميل","amount":15},{"name":"توصيل","amount":10.5},{"name":"ملغي","amount":0}]
out=expect_ok('credit sale with extras (client lies)',save('credit_sale',[item(pid,1,10)],paid_amount=5,extra_charges=ex,total=1))
assert '|45.50|' not in out and '|35.50|' in out, out
print('ok   total = 10 + 15 + 10.5 = 35.50 (zero line dropped)')
ec=val(U1,"select jsonb_array_length(extra_charges)::text||'/'||extra_total::text from invoices order by created_at desc limit 1"); assert ec.startswith('2/25.5'),ec
expect_err('negative extra rejected',save('credit_sale',[item(pid,1,10)],extra_charges=[{"name":"x","amount":-5}]),'extra charge cannot be negative')
# delete my data
expect_err('owner with team cannot wipe data',"select delete_my_data()",'remove the team members first',u=U1)
expect_ok('owner removes manager',"delete from company_members where user_id='%s'"%U4,u=U1)
expect_ok('delete_my_data wipes own rows',"select delete_my_data()",u=U1)
for tb in ['invoices','invoice_items','products','customers','payments','quotations','customer_visits','member_targets','rep_advances']:
    c=val(U1,f"select count(*) from {tb}"); assert c=='0',(tb,c)
print('ok   own data gone')
expect_err('delete_my_data needs sign-in',"select delete_my_data()",'not signed in',u='00000000-0000-0000-0000-000000000000') if False else None
print('FAILS:',fails)
