import { supabase } from "@/integrations/supabase/client";

/**
 * What the first real download measured on this phone.
 *
 * The plan for a slow link is built on a guess: how much JSON the server actually sends and whether
 * the edge compresses it. Neither can be read from the app's normal queries - the client library
 * hides the response headers - so the first download asks for one small page directly and writes
 * down four numbers. Sizes and headers only: no name, no amount, no document.
 */
export interface DownloadStats {
  /** When the probe ran, ISO. */
  at: string;
  /** Rows the probe asked for. */
  rows: number;
  /** Bytes of JSON the phone received (before any decoding it did not do). */
  jsonBytes: number;
  /** `content-length` when the server sent one. */
  wireBytes: number | null;
  /** `content-encoding`: "gzip" means the bytes on the link were a fraction of the JSON. */
  encoding: string | null;
}

const KEY = "download-stats-v1";

export function readDownloadStats(): DownloadStats | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as DownloadStats) : null;
  } catch {
    return null;
  }
}

export function saveDownloadStats(stats: DownloadStats): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(stats));
  } catch {
    /* a phone with no storage still downloads; it just cannot tell us what it measured */
  }
}

/**
 * One page of invoice ids, measured. Best effort: any failure returns null and the download carries
 * on, because a diagnostic that can block the download is worse than no diagnostic.
 */
export async function probeDownloadStats(): Promise<DownloadStats | null> {
  try {
    const url = String(import.meta.env["VITE_SUPABASE_URL"] ?? "");
    const key = String(import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ?? "");
    if (!url || !key) return null;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return null;
    const res = await fetch(
      `${url}/rest/v1/invoices?select=id,created_at&order=created_at.desc&limit=200`,
      {
        headers: { apikey: key, Authorization: `Bearer ${token}`, Accept: "application/json" },
      },
    );
    if (!res.ok) return null;
    const text = await res.text();
    const length = Number(res.headers.get("content-length") ?? "");
    const stats: DownloadStats = {
      at: new Date().toISOString(),
      rows: 200,
      jsonBytes: text.length,
      wireBytes: Number.isFinite(length) && length > 0 ? length : null,
      encoding: res.headers.get("content-encoding"),
    };
    saveDownloadStats(stats);
    return stats;
  } catch {
    return null;
  }
}

/**
 * How much the download is allowed to put on the phone, and how much it already has.
 *
 * The plan is built on twenty megabytes per company: the parties, the items and every invoice row
 * fit inside it, and the lines are what can overflow. So the counter is the thing that decides how
 * far back the lines go, instead of a guess made before the first byte arrives. It is per run: a
 * second walk starts from zero, and the copy already on the device is what it saves again.
 */
export const DOWNLOAD_CAP_BYTES = 20 * 1024 * 1024;

let usedBytes = 0;

export function resetDownloadBudget(): void {
  usedBytes = 0;
}

/** Counts what a page actually weighed, as JSON, before the link compressed it. */
export function noteDownloadBytes(bytes: number): void {
  const n = Number(bytes);
  if (Number.isFinite(n) && n > 0) usedBytes += n;
}

export function downloadBytesUsed(): number {
  return usedBytes;
}

export function downloadBudgetLeft(): number {
  return Math.max(0, DOWNLOAD_CAP_BYTES - usedBytes);
}

export function overDownloadCap(): boolean {
  return usedBytes >= DOWNLOAD_CAP_BYTES;
}

/** How many network reads the download has started: a step that fires ten of them is the slow one. */
let requestCount = 0;
export function noteDownloadRequest(): void {
  requestCount += 1;
}
export function downloadRequestCount(): number {
  return requestCount;
}
export function resetDownloadRequests(): void {
  requestCount = 0;
}

/**
 * One line per step of the last walk: which list, how long it took, how many reads it fired.
 *
 * The walk was measured as a whole and the number never explained itself: five steps in four hundred
 * seconds with most answers instant means something is retrying or firing far more requests than the
 * list it downloads. This keeps that answer on the device instead of in someone's head.
 */
export interface StepTrace {
  key: string;
  label: string;
  ms: number;
  requests: number;
  ok: boolean;
  /** ليه الخطوة مش ناجحة، لما السبب معروف (صفر طلبات، أو اتلغت وهتتعاد). */
  note?: string;
  /** نص الخطأ زي ما رجع: `HTTP 500 — ...`. السجل ده هو اللي بيخلّي التشخيص ممكن. */
  error?: string;
}

const TRACE_KEY = "download-steps-v1";

export function saveStepTraces(traces: StepTrace[]): void {
  try {
    localStorage.setItem(TRACE_KEY, JSON.stringify(traces));
  } catch {
    /* a phone with no storage still downloads */
  }
}

export function readStepTraces(): StepTrace[] {
  try {
    const raw = localStorage.getItem(TRACE_KEY);
    return raw ? (JSON.parse(raw) as StepTrace[]) : [];
  } catch {
    return [];
  }
}
