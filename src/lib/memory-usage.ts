const PEAK_KEY = "mem-peak:v1";

type CapacitorLike = {
  isNativePlatform?: () => boolean;
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
};

function bridge(): CapacitorLike | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { Capacitor?: CapacitorLike }).Capacitor;
}

export function isInApp(): boolean {
  const cap = bridge();
  return !!cap?.isNativePlatform?.() && typeof cap.nativePromise === "function";
}

export function peakOf(current: number | null, stored: number | null): number {
  const c = typeof current === "number" && Number.isFinite(current) && current > 0 ? Math.round(current) : 0;
  const s = typeof stored === "number" && Number.isFinite(stored) && stored > 0 ? Math.round(stored) : 0;
  return Math.max(c, s);
}

export function readPeak(): number {
  try {
    const raw = localStorage.getItem(PEAK_KEY);
    const n = raw === null ? 0 : Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

export function writePeak(mb: number): void {
  try {
    localStorage.setItem(PEAK_KEY, String(Math.round(mb)));
  } catch {
    return;
  }
}

export async function readAppMemory(): Promise<number | null> {
  const cap = bridge();
  if (!cap?.nativePromise || !isInApp()) return null;
  try {
    const answer = (await cap.nativePromise("Memory", "usage")) as { pssMB?: number } | null;
    const mb = Number(answer?.pssMB);
    if (!Number.isFinite(mb) || mb <= 0) return null;
    const rounded = Math.round(mb);
    writePeak(peakOf(rounded, readPeak()));
    return rounded;
  } catch {
    return null;
  }
}
