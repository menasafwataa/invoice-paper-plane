/**
 * **سجل فتح الجهاز** (مينا، ٢٣–٢٤ ديسمبر ٢٠٢٦: «العدّاد»).
 *
 * اللي بيتسجل: **معرّف الجهاز، نسخة البرنامج، أول فتح، آخر فتح، عدد الفتحات.** مفيش اسم، مفيش
 * تليفون، مفيش أي حاجة عن الشغل — ولا عميل ولا فاتورة ولا مبلغ.
 *
 * التسجيل **على الجهاز**: بيكتب سطر في المخزن المحلي في لحظة الفتح، من غير أي طلب شبكة. الفتح ما
 * بيستناش الإرسال، والفشل بيسكت. (عدّاد السيرفر بيفضل شغال زي ما هو — `install-ping` — والشاشة
 * بتقرا السجل المحلي كمان، فبتقول حاجة أوفلاين بدل ما تفضل فاضية.)
 *
 * الدوال نقيّة: وقت ومخزن داخلة، سطر خارج — عشان تتختبر من غير متصفح.
 */
import { appVersion } from "./install-ping";
import { deviceId } from "./device-id";

export interface DeviceOpen {
  deviceId: string;
  version: string;
  firstOpenAt: string;
  lastOpenAt: string;
  opens: number;
}

const KEY = "device-open-v1";

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readDeviceOpen(ls: Storage | null = store()): DeviceOpen | null {
  try {
    const raw = ls?.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeviceOpen> | null;
    const id = String(parsed?.deviceId ?? "");
    const firstOpenAt = String(parsed?.firstOpenAt ?? "");
    const lastOpenAt = String(parsed?.lastOpenAt ?? "");
    const opens = Number(parsed?.opens) || 0;
    if (!id || !firstOpenAt || opens < 1) return null;
    return { deviceId: id, version: String(parsed?.version ?? ""), firstOpenAt, lastOpenAt: lastOpenAt || firstOpenAt, opens };
  } catch {
    return null;
  }
}

/**
 * بيسجل فتحة واحدة. **أول فتح** بيتكتب مرة واحدة وما بيتغيّرش، و**آخر فتح** بيتحدّث كل مرة،
 * والعدد بيزيد واحد. النسخة بتتحدّث لو البرنامج اتحدّث.
 *
 * بيرجّع `null` لو مفيش معرّف جهاز أو المخزن مش متاح — والفتح بيكمّل عادي، ده سجل مش شرط.
 */
export function noteDeviceOpen(
  now: Date = new Date(),
  ls: Storage | null = store(),
  id: string = deviceId(),
  version: string = appVersion(),
): DeviceOpen | null {
  if (!id) return null;
  const at = now.toISOString();
  const before = readDeviceOpen(ls);
  const next: DeviceOpen = {
    deviceId: id,
    version: version || before?.version || "",
    firstOpenAt: before?.firstOpenAt ?? at,
    lastOpenAt: at,
    opens: (before?.opens ?? 0) + 1,
  };
  try {
    ls?.setItem(KEY, JSON.stringify(next));
  } catch {
    return next;
  }
  return next;
}

/** معرّف الجهاز للعرض: أول ٨ حروف — الطويل مش بيتقرا على شاشة موبايل. */
export function shortDeviceId(id: string): string {
  const clean = String(id || "").replace(/-/g, "");
  return clean ? clean.slice(0, 8) : "—";
}
