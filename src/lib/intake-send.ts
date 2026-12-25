/**
 * **إرسال بيانات أول فتح لصاحب البرنامج** (مينا، ٢٥ ديسمبر ٢٠٢٦).
 *
 * الشاشة الأولى في البرنامج بتاخد الاسم والتليفون واللوكيشن، والبيانات دي بتوصل لصاحب البرنامج
 * في مكان واحد: شيت «طلبات البرامج» في درايفه + إيميل تنبيه. الفورم نفسه هو الطريق: POST عادي،
 * **مفيش أي مفتاح ولا سر في الكود** — ومحدش يقدر يقرا الشيت غير صاحبه.
 *
 * اللي بيتبعت: الاسم، التليفون، اللوكيشن، اسم البرنامج، نسخة البرنامج. **بس.**
 * مفيش أي حاجة عن الشغل: لا عملاء، ولا فواتير، ولا مبالغ، ولا أسماء محلات تانية.
 *
 * القواعد:
 *  • أوفلاين: الطلب بيتحفظ على الجهاز، وبيتبعت أول ما النت يرجع (`retryIntake` مع كل فتحة).
 *  • أي فشل بيسكت: البرنامج بيفتح عادي، ومفيش رسالة خطأ للمستخدم.
 *  • no-cors: جوجل مش بيدّي CORS على `formResponse`، والرد مش محتاجينه — الطلب نفسه هو الإثبات.
 */

export const INTAKE_FORM =
  "https://docs.google.com/forms/d/e/1FAIpQLSdCaBVSwR5puGiOSv5ivpQtj9U56_kzRL9aSDPQ7UGywUJfLQ/formResponse";

export const INTAKE_ENTRIES = {
  name: "entry.1827037642",
  phone: "entry.1991967268",
  location: "entry.1365655439",
  program: "entry.1930711157",
  version: "entry.1711740672",
} as const;

/** اسم البرنامج زي ما بيظهر في الشيت. */
export const INTAKE_PROGRAM = "المندوب";

const KEY = "intake-send-v1";

export type IntakePayload = {
  name: string;
  phone: string;
  lat: number | null;
  lon: number | null;
  acc: number | null;
  address: string;
  at: string;
};

type StoredIntake = IntakePayload & { sentAt?: string; fails?: number };

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** اللوكيشن في سطر واحد: الإحداثيات لو موجودة، والعنوان المكتوب لو موجود. */
export function intakeLocationText(p: Partial<IntakePayload> | null | undefined): string {
  const bits: string[] = [];
  const lat = Number(p?.lat);
  const lon = Number(p?.lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    const acc = Number(p?.acc);
    bits.push(`${lat.toFixed(6)},${lon.toFixed(6)}` + (Number.isFinite(acc) ? ` (±${Math.round(acc)}م)` : ""));
  }
  const addr = String(p?.address ?? "").trim();
  if (addr) bits.push(addr);
  return bits.join(" — ");
}

export function readIntake(ls: Storage | null = store()): StoredIntake | null {
  try {
    const raw = ls?.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredIntake | null;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** بيحفظ الطلب على الجهاز الأول — الإرسال بعد كده، وفشله مش بيضيّع البيانات. */
export function saveIntake(payload: IntakePayload, ls: Storage | null = store()): boolean {
  if (!String(payload.name ?? "").trim() || !String(payload.phone ?? "").trim()) return false;
  try {
    const prev = readIntake(ls);
    const next: StoredIntake = { ...payload, ...(prev?.sentAt ? { sentAt: prev.sentAt } : {}) };
    ls?.setItem(KEY, JSON.stringify(next));
    return ls?.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

function body(p: StoredIntake, version: string): string {
  const form = new URLSearchParams();
  form.set(INTAKE_ENTRIES.name, String(p.name ?? "").trim().slice(0, 120));
  form.set(INTAKE_ENTRIES.phone, String(p.phone ?? "").trim().slice(0, 30));
  form.set(INTAKE_ENTRIES.location, intakeLocationText(p).slice(0, 400));
  form.set(INTAKE_ENTRIES.program, INTAKE_PROGRAM);
  form.set(INTAKE_ENTRIES.version, String(version ?? "").slice(0, 40));
  return form.toString();
}

/** الإرسال. بيرجّع `true` لما الطلب يمشي — والنداء اللي بينده مش مستني ولا بيعطّل شاشة. */
export async function sendIntake(version: string, ls: Storage | null = store()): Promise<boolean> {
  const p = readIntake(ls);
  if (!p || !String(p.phone ?? "").trim()) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  try {
    await fetch(INTAKE_FORM, {
      method: "POST",
      mode: "no-cors",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: body(p, version),
      keepalive: true,
    });
    try {
      ls?.setItem(KEY, JSON.stringify({ ...p, sentAt: new Date().toISOString(), fails: 0 }));
    } catch {
      /* مش حرج */
    }
    return true;
  } catch {
    try {
      ls?.setItem(KEY, JSON.stringify({ ...p, fails: (Number(p.fails) || 0) + 1 }));
    } catch {
      /* مش حرج */
    }
    return false;
  }
}

/** في كل فتحة: لو الطلب اتسجل ولسه ما اتبعتش، بنجرّب في الخلفية. */
export function retryIntake(version: string, ls: Storage | null = store()): void {
  const p = readIntake(ls);
  if (!p || p.sentAt) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  setTimeout(() => {
    void sendIntake(version, ls);
  }, 2500);
}
