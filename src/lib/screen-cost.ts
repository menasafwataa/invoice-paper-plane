export interface ScreenCostRow {
  at: number;
  screen: string;
  text: string;
}

export const SCREEN_COST_KEY = "screen-cost-v1";
const MAX = 60;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readScreenCost(): ScreenCostRow[] {
  try {
    const raw = store()?.getItem(SCREEN_COST_KEY);
    const rows = raw ? (JSON.parse(raw) as ScreenCostRow[]) : [];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function noteScreenCost(screen: string, text: string): void {
  const ls = store();
  if (!ls) return;
  try {
    const rows = [...readScreenCost(), { at: Date.now(), screen, text: text.slice(0, 400) }].slice(-MAX);
    ls.setItem(SCREEN_COST_KEY, JSON.stringify(rows));
  } catch {
    /* القياس مساعد */
  }
}

export function screenCostText(): string {
  return readScreenCost()
    .map((r) => `${new Date(r.at).toLocaleTimeString("en-GB")} · ${r.screen} · ${r.text}`)
    .join("\n");
}
