// The owner's install counter, read as numbers he can trust.
//
// One row per device per version: a phone that updated appears under both versions, so the device
// count is distinct device ids and never the row count. Nothing here names a phone, a shop or a
// customer, and the screen that shows it is the owner's alone.

export type PingRow = {
  device_id: string;
  app_version?: string | null;
  last_seen_at: string;
};

export type VersionStat = {
  version: string;
  /** Seven characters for the screen: a full commit sha does not fit a phone's table. */
  short: string;
  devices: number;
  lastSeen: string;
};

export type InstallStats = {
  /** Phones that opened the app at least once. */
  devices: number;
  /** Phones that opened it in the last seven days. */
  active7: number;
  /** Newest version first. */
  versions: VersionStat[];
  lastOpen: string | null;
};

const DAY = 24 * 60 * 60 * 1000;

/** Null when there is nothing to count: an empty read means "not known", never a confident zero. */
export function installStats(rows: PingRow[], now: number = Date.now()): InstallStats | null {
  if (!rows.length) return null;
  const devices = new Set<string>();
  const recent = new Set<string>();
  const byVersion = new Map<string, { devices: Set<string>; lastSeen: string }>();
  let lastOpen = "";
  for (const r of rows) {
    if (!r.device_id) continue;
    const seen = r.last_seen_at || "";
    devices.add(r.device_id);
    const at = Date.parse(seen);
    if (Number.isFinite(at) && now - at <= 7 * DAY) recent.add(r.device_id);
    if (seen > lastOpen) lastOpen = seen;
    const version = (r.app_version || "").trim() || "غير معروف";
    const slot = byVersion.get(version) ?? { devices: new Set<string>(), lastSeen: "" };
    slot.devices.add(r.device_id);
    if (seen > slot.lastSeen) slot.lastSeen = seen;
    byVersion.set(version, slot);
  }
  if (!devices.size) return null;
  const versions = [...byVersion.entries()]
    .map(([version, v]) => ({
      version,
      short: version.length > 10 ? version.slice(0, 7) : version,
      devices: v.devices.size,
      lastSeen: v.lastSeen,
    }))
    .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0));
  return { devices: devices.size, active7: recent.size, versions, lastOpen: lastOpen || null };
}

/**
 * Which state the devices screen is in.
 *
 * Offline the read never settles, so the screen used to sit on its skeleton for ever: a page with
 * a title and nothing under it, and no word about why. A count that comes from the server is not
 * something the device can answer, so it says so instead of pretending to load.
 */
export type InstallStatsView = "not-owner" | "offline" | "loading" | "error" | "empty" | "ready";

/**
 * مين يشوف عدّاد الأجهزة؟ **صاحب الحساب بس.**
 *
 * مينا (١٧ ديسمبر ٢٠٢٦): «عدد التسطيبات يبان له هو بس». المدير بيدير الفريق، لكن عدد الأجهزة رقم
 * بيتاع الشركة مش شغل إدارة الفريق — فالكود بيرفض المدير والموظف مع بعض. (السياسة على القاعدة
 * نفسها لسه بتسمح للمدير يقرا الجدول؛ تضييقها محتاج SQL — الكود هنا بيمنع العرض.)
 */
export function canSeeInstallStats(role: string | null | undefined): boolean {
  return role === "owner";
}

export function installStatsView(input: {
  allowed: boolean;
  online: boolean;
  isPending: boolean;
  isError: boolean;
  hasStats: boolean;
}): InstallStatsView {
  if (!input.allowed) return "not-owner";
  if (!input.online) return "offline";
  if (input.isPending) return "loading";
  if (input.isError) return "error";
  return input.hasStats ? "ready" : "empty";
}
