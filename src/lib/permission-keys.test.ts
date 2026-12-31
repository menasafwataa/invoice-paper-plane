import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PERMISSION_KEYS,
  PERMISSION_KEY_LIST,
  defaultPermissionMap,
  permissionDefault,
  permissionLabel,
} from "./permissions";
import {
  changedKeys,
  inviteMatchesMember,
  normalizeName,
  roleBaseline,
  userBaseline,
  type PermissionInvite,
  type RolePermissionRow,
} from "./permission-admin";

/**
 * شاشة الصلاحيات: القايمة والافتراضيات لازم يكونوا **نفس اللي في القاعدة**.
 *
 * القاعدة هي الحكم (`can()`)، والشاشة بتعرض وبتكتب. فلو القايمة هنا اختلفت عن `permission_keys()`
 * أو الافتراضي اختلف عن `permission_default()`، المالك هيشوف مفتاح في الشاشة مش موجود في القاعدة،
 * أو يشيل علامة عن صلاحية ويفضل الحكم القديم. الاختبار بيقارن الاتنين من الملفين نفسهما.
 */

/**
 * أحدث تعريف لكل دالة في القاعدة: الملفات بترتيب الاسم، وآخر ملف بيعرّف الدالة هو الحكم — مش اسم
 * ملف ثابت، لأن ميجريشن ٢٤ ديسمبر (فواتير الشراء) زوّد مفتاح وغيّر الافتراضي.
 */
function newestSql(name: string): string {
  const dir = "supabase/migrations";
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const withFn = files.filter((f) => readFileSync(`${dir}/${f}`, "utf8").includes(`FUNCTION public.${name}`));
  return readFileSync(`${dir}/${withFn[withFn.length - 1]!}`, "utf8");
}
const KEYS_SQL = newestSql("permission_keys");
const ACTIVE_SQL = readFileSync("supabase/migrations/20261219230000_member_active.sql", "utf8");
const DEFAULT_SQL = newestSql("permission_default");

/** المفاتيح من `permission_keys()` في الميجريشن: (key, label, sort). */
function keysFromSql(): Array<{ key: string; label: string; sort: number }> {
  const body = KEYS_SQL.slice(KEYS_SQL.indexOf("FUNCTION public.permission_keys"));
  const rows: Array<{ key: string; label: string; sort: number }> = [];
  const re = /\('([a-z_]+)',\s*'([^']+)',\s*(\d+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    rows.push({ key: m[1]!, label: m[2]!, sort: Number(m[3]) });
    if (rows.length >= 40) break;
  }
  return rows;
}

describe("قايمة الصلاحيات", () => {
  it("المفاتيح زي القاعدة بالحرف والترتيب", () => {
    const fromSql = keysFromSql();
    expect(fromSql).toHaveLength(PERMISSION_KEYS.length);
    expect(PERMISSION_KEYS.map((k) => k.key)).toEqual(fromSql.map((r) => r.key));
    expect(PERMISSION_KEYS.map((k) => k.label)).toEqual(fromSql.map((r) => r.label));
    expect(PERMISSION_KEYS.map((k) => k.sort)).toEqual(fromSql.map((r) => r.sort));
  });

  it("الاسم العربي للصلاحية من القايمة، والمفتاح المجهول بيتكتب زي ما هو", () => {
    expect(permissionLabel("purchase_cost")).toBe("أسعار الشراء والتكلفة");
    expect(permissionLabel("nope")).toBe("nope");
  });

  it("الافتراضي زي permission_default: المندوب مقفول له الموردين والتكلفة وفواتير الشراء", () => {
    /**
     * **تمانية مقفولة للمندوب، مش أربعة** (٢٥ ديسمبر ٢٠٢٦، قرار مينا والمنسّق): الأربعة الأصلية
     * (الموردين، التكلفة، فواتير الشراء، فواتير المناديب التانيين) زيهم زي ما هم، وزادوا:
     * `profits` (الربح بيكشف التكلفة غير مباشرة)، و`users` و`settings` و`backup` (المندوب ما
     * بيديرش مستخدمين، ولا بيغيّر إعدادات الشركة، ولا بياخد نسخة من شغل الشركة).
     * الاختبار كان لسه على قايمة ٢٤ ديسمبر، والاتجاه **أضيق** مش أوسع.
     */
    const closedForRep = PERMISSION_KEY_LIST.filter((k) => !permissionDefault("rep", k));
    expect([...closedForRep].sort()).toEqual([
      "suppliers",
      "purchase_cost",
      "purchase_invoices",
      "profits",
      "users",
      "settings",
      "backup",
      "other_reps_invoices",
    ].sort());
    expect(PERMISSION_KEY_LIST.every((k) => permissionDefault("owner", k))).toBe(true);
    expect(PERMISSION_KEY_LIST.every((k) => permissionDefault("manager", k))).toBe(true);
    // القاعدة نفسها بتقول نفس الكلام.
    expect(DEFAULT_SQL).toMatch(/'suppliers',\s*'purchase_cost',\s*'purchase_invoices',\s*'other_reps_invoices'[\s\S]{0,80}false/);
    // والمالك مش بيتقفل في can().
    expect(ACTIVE_SQL).toMatch(/v_role = 'owner' THEN RETURN true/);
  });

  it("الخريطة الافتراضية كاملة: مفتاح لكل مفتاح في القايمة", () => {
    expect(Object.keys(defaultPermissionMap("rep"))).toHaveLength(PERMISSION_KEY_LIST.length);
  });
});

describe("الترتيب: المستخدم ← الدور ← الافتراضي", () => {
  const roleRows: RolePermissionRow[] = [
    { role: "rep", permission_key: "reports", allowed: false },
    { role: "rep", permission_key: "customers", allowed: true },
    { role: "manager", permission_key: "suppliers", allowed: false },
  ];

  it("صف الدور بيغلب الافتراضي", () => {
    const rep = roleBaseline("rep", roleRows);
    expect(rep.reports).toBe(false); // مكتوب
    expect(rep.suppliers).toBe(false); // افتراضي للمندوب
    expect(rep.profits).toBe(false); // مقفول للمندوب (٢٥ ديسمبر)
    const manager = roleBaseline("manager", roleRows);
    expect(manager.suppliers).toBe(false); // المالك شاله للمدير
    expect(manager.purchase_cost).toBe(true); // المدير مفتوح افتراضيًا
  });

  it("صف المستخدم بيغلب صف الدور", () => {
    const userRows = [
      { user_id: "u1", permission_key: "suppliers", allowed: true },
      { user_id: "u2", permission_key: "customers", allowed: false },
    ];
    const u1 = userBaseline("rep", roleRows, userRows, "u1");
    expect(u1.suppliers).toBe(true); // فتحناه له هو بس
    expect(u1.reports).toBe(false); // وارث من الدور
    const u2 = userBaseline("rep", roleRows, userRows, "u2");
    expect(u2.customers).toBe(false);
    expect(u2.suppliers).toBe(false); // صف حد تاني ما بيتسرّبش
  });

  it("اللي بيتكتب هو الفرق بس — الباقي يفضل تابع للدور", () => {
    const before = roleBaseline("rep", roleRows);
    const after = { ...before, suppliers: true, cheques: false };
    expect(changedKeys(after, before).sort()).toEqual(["cheques", "suppliers"]);
  });
});

describe("إضافة مستخدم: الدعوة والاسم", () => {
  const invite: PermissionInvite = {
    id: "i1",
    name: "محمد علي",
    role: "rep",
    perms: defaultPermissionMap("rep"),
    at: 0,
  };

  it("الاسم بيتقارن بعد التنضيف: همزات وتاء مربوطة ومسافات", () => {
    expect(normalizeName("  أحمد  ")).toBe(normalizeName("احمد"));
    expect(normalizeName("فاطمة")).toBe(normalizeName("فاطمه"));
  });

  it("الدعوة بتطابق الاسم والدور — اقتراح للمالك بس", () => {
    expect(inviteMatchesMember(invite, { display_name: "محمد على", role: "rep" })).toBe(true);
    expect(inviteMatchesMember(invite, { display_name: "محمد علي", role: "manager" })).toBe(false);
    expect(inviteMatchesMember(invite, { display_name: null, role: "rep" })).toBe(false);
  });
});

describe("الشاشات بتسأل القاعدة، مش بتخفي حاجة لوحدها", () => {
  const read = (p: string) => readFileSync(p, "utf8");

  it("الشاشة بتقرا المفاتيح من permission_keys وبتجمّع الحكم من الصفوف", () => {
    const admin = read("src/lib/permission-admin.ts");
    expect(admin).toMatch(/rpc\("permission_keys"/);
    /**
     * ٢٥ ديسمبر ٢٠٢٦: `rpc("can")` اتشال من الملف — الحكم بقى على الجهاز من `my_permissions()`
     * (`permissions-device.ts`)، والكاش القديم `perm-can-v1` اتشال. اللي بيتحرس: الشاشة بتقرا
     * المفاتيح من القاعدة، والحكم بيتحسب من صفوف المستخدم والدور (`userBaseline`/`roleBaseline`).
     */
    expect(admin).toMatch(/userBaseline|roleBaseline/);
    expect(admin).toMatch(/loadPermissionKeys|permission_keys/);
    expect(admin).toMatch(/rpc\("seed_user_permissions"/);
    expect(admin).toMatch(/role_permissions/);
    expect(admin).toMatch(/user_permissions/);
  });

  it("شاشة الصلاحيات للمالك بس وبتقول «مش متاح لك»", () => {
    const screen = read("src/routes/_authenticated/permissions.tsx");
    expect(screen).toMatch(/roleOf\(me\.role\) !== "owner"/);
    // الشاشة بقت بتنادي `<NotAllowed permission=… state=… />` بعد ما باني الصلاحيات غيّر توقيعه،
    // والمهم إنها بتعرض البوابة (مش بتخفي حاجة بنفسها) — مش شكل الوسائط.
    expect(screen).toMatch(/<NotAllowed\s/);
    expect(screen).toMatch(/setMemberActive/);
  });

  it("الشاشات الممنوعة بتسأل useDenied", () => {
    for (const [file, key] of [
      ["reports", "reports"],
      ["cheques", "cheques"],
      ["expenses", "expenses"],
      ["backup", "backup"],
      ["visits", "visits"],
      ["orders", "orders"],
      ["inventory", "stock"],
      ["price-lists", "price_lists"],
      ["settings", "settings"],
      ["products", "products"],
      ["accounts", "party_balances"],
      ["balance-audit", "party_balances"],
      ["custody", "stock"],
      ["reminders", "collections"],
      ["uncosted", "purchase_cost"],
      ["promotions", "price_lists"],
    ] as const) {
      const src = read(`src/routes/_authenticated/${file}.tsx`);
      expect(src, file).toContain(`useDenied("${key}"`);
    }
  });

  it("سعر الشراء بيتخفي لما الصلاحية مقفولة", () => {
    const src = read("src/routes/_authenticated/products.tsx");
    expect(src).toMatch(/useAllowed\("purchase_cost"\)/);
    expect(src).toMatch(/visibleFields/);
  });
});
