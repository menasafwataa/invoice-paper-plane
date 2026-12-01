/**
 * App colour theme: light, dark, or follow the device ("system").
 * The choice is kept on the device (localStorage), like the language.
 */
export type Theme = "light" | "dark" | "system";

const STORAGE_KEY = "app-theme";
const listeners = new Set<() => void>();
let media: MediaQueryList | null = null;

function read(): Theme {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    /* server render or private mode */
  }
  return "system";
}

let current: Theme = read();

export const getTheme = (): Theme => current;

export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function isDarkNow(): boolean {
  if (current === "dark") return true;
  if (current === "light") return false;
  return !!media?.matches;
}

function apply() {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", isDarkNow());
}

export function setTheme(next: Theme) {
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* private mode */
  }
  apply();
  listeners.forEach((f) => f());
}

/** Applies the saved theme and follows device changes while set to "system". Call once on app start. */
export function initTheme() {
  if (typeof window === "undefined") return;
  if (!media && window.matchMedia) {
    media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener?.("change", apply);
  }
  apply();
}
