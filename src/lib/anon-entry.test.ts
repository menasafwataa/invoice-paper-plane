import { beforeEach, describe, expect, it, vi } from "vitest";

const signInAnonymously = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signInAnonymously: (...a: unknown[]) => signInAnonymously(...a) } } }));
vi.mock("./auth-session", () => ({ storedSession: vi.fn(() => null), saveLocalSession: vi.fn() }));
vi.mock("./data", () => ({ ensureMyCompany: vi.fn(async () => "c1") }));
vi.mock("./offline-errors", () => ({ isOnline: vi.fn(() => true) }));

import { markAutoTried, shouldAutoEnter, startAnonymousSession, startServerAnonymousSession } from "./anon-entry";
import { saveLocalSession, storedSession } from "./auth-session";
import { isOnline } from "./offline-errors";
import { ensureMyCompany } from "./data";

describe("startAnonymousSession", () => {
  beforeEach(() => {
    signInAnonymously.mockReset();
    localStorage.clear();
    vi.mocked(storedSession).mockReturnValue(null);
    vi.mocked(isOnline).mockReturnValue(true);
    vi.mocked(ensureMyCompany).mockClear();
  });
  it("the server path creates the account and its company", async () => {
    signInAnonymously.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    expect(await startServerAnonymousSession()).toEqual({ userId: "u1" });
    expect(ensureMyCompany).toHaveBeenCalled();
  });

  it("first open makes a local user and never calls the server", async () => {
    const r = await startAnonymousSession();
    expect("userId" in r && r.userId.startsWith("local-")).toBe(true);
    expect(saveLocalSession).toHaveBeenCalled();
    expect(signInAnonymously).not.toHaveBeenCalled();
    expect(ensureMyCompany).not.toHaveBeenCalled();
  });

  it("first open works with no connection at all", async () => {
    vi.mocked(isOnline).mockReturnValue(false);
    const r = await startAnonymousSession();
    expect("userId" in r).toBe(true);
    expect(signInAnonymously).not.toHaveBeenCalled();
  });
  it("reuses a stored session without a new sign-in", async () => {
    vi.mocked(storedSession).mockReturnValue({ user: { id: "old" } } as never);
    expect(await startAnonymousSession()).toEqual({ userId: "old" });
    expect(signInAnonymously).not.toHaveBeenCalled();
  });
  it("the server path reports offline without calling the server", async () => {
    vi.mocked(isOnline).mockReturnValue(false);
    expect(await startServerAnonymousSession()).toEqual({ error: "offline" });
    expect(signInAnonymously).not.toHaveBeenCalled();
  });
  it("reports disabled when the dashboard switch is off", async () => {
    signInAnonymously.mockResolvedValue({ data: { user: null }, error: { message: "Anonymous sign-ins are disabled" } });
    const r = await startServerAnonymousSession();
    expect("error" in r && r.error).toBe("disabled");
  });
  it("auto entry is tried once per device", () => {
    expect(shouldAutoEnter()).toBe(true);
    markAutoTried();
    expect(shouldAutoEnter()).toBe(false);
  });
});
