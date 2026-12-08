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
