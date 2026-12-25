/**
 * **مصفوفة الصلاحيات على الجهاز** (٢٥ ديسمبر ٢٠٢٦، سكرين شوت مينا: «مش قادر أحفظ الصلاحية — محتاج نت»).
 *
 * شاشة الصلاحيات كانت بتحفظ بـ`upsert` على السيرفر وبس. البرنامج محلي بالكامل (والسيرفر ٥٣٠)، فكل
 * دوسة على مفتاح كانت بترمي، الشاشة ترجع المفتاح لمكانه، وتقول للمالك «محتاج نت» — وهو بيحفظ اختياره
 * على جهازه، ومفيش حاجة في الشاشة دي محتاجة سيرفر أصلًا.
 *
 * المصفوفة هنا: صفوف الدور وصفوف الأشخاص في `localStorage` بمفتاح الشركة، وقراءتها محلية بالكامل.
 * الشكل: `roles["manager:sales.create"] = true` و`users["<user>:sales.create"] = false`.
 */
export type LocalMatrix = {
  roles: Record<string, boolean>;
  users: Record<string, boolean>;
};

const KEY = (companyId: string) => `perm-matrix-v1:${companyId}`;

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readLocalMatrix(companyId: string): LocalMatrix {
  const empty: LocalMatrix = { roles: {}, users: {} };
  if (!companyId) return empty;
  try {
    const raw = storage()?.getItem(KEY(companyId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<LocalMatrix>;
    return {
      roles: parsed && typeof parsed.roles === "object" && parsed.roles ? { ...parsed.roles } : {},
      users: parsed && typeof parsed.users === "object" && parsed.users ? { ...parsed.users } : {},
    };
  } catch {
    return empty;
  }
}

function write(companyId: string, matrix: LocalMatrix): LocalMatrix {
  try {
    storage()?.setItem(KEY(companyId), JSON.stringify(matrix));
  } catch {
    /* a device that refuses to store still gets the value back for this render */
  }
  return matrix;
}

/** مفتاح واحد: صلاحية لدور أو لشخص. بترجّع المصفوفة بعد الكتابة. */
export function setLocalPermission(
  companyId: string,
  kind: "role" | "user",
  id: string,
  permission: string,
  allowed: boolean,
): LocalMatrix {
  const matrix = readLocalMatrix(companyId);
  const key = `${id}:${permission}`;
  if (kind === "role") matrix.roles[key] = allowed;
  else matrix.users[key] = allowed;
  return write(companyId, matrix);
}

/** مسح استثناءات شخص واحد عشان يرجع لصلاحيات دوره. */
export function clearLocalUser(companyId: string, userId: string): LocalMatrix {
  const matrix = readLocalMatrix(companyId);
  const prefix = `${userId}:`;
  for (const key of Object.keys(matrix.users)) if (key.startsWith(prefix)) delete matrix.users[key];
  return write(companyId, matrix);
}

/**
 * **الصلاحية الفعلية لشخص على الجهاز**: استثناؤه الشخصي لو موجود، وإلا صلاحية دوره.
 * نفس ترتيب القاعدة: `user_permissions` بتسبق `role_permissions`.
 */
export function localEffective(
  matrix: LocalMatrix,
  userId: string,
  role: string,
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  const rolePrefix = `${role}:`;
  for (const [key, allowed] of Object.entries(matrix.roles)) {
    if (!key.startsWith(rolePrefix)) continue;
    out[key.slice(rolePrefix.length)] = allowed === true;
  }
  const userPrefix = `${userId}:`;
  for (const [key, allowed] of Object.entries(matrix.users)) {
    if (!key.startsWith(userPrefix)) continue;
    out[key.slice(userPrefix.length)] = allowed === true;
  }
  return out;
}
