// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

/**
 * **مالك الجهاز المحلي** (٢٣ ديسمبر ٢٠٢٦).
 *
 * الشاشات اللي بتسأل «أنا مالك؟» كانت بتاخد الإجابة من `company_members` على السيرفر — وده مش
 * موجود في وضع الجهاز، فالإجابة كانت «لأ» دايمًا: شاشة الصلاحيات تطلع فاضية، والفريق والفروع
 * وأكواد الانضمام يختفوا. القاعدة: صاحب الجهاز مالك شركته المحلية، والحكم من بادئة المعرّف.
 */
beforeEach(() => {
  localStorage.clear();
});

describe("مالك الجهاز المحلي", () => {
  it("اللي بيعمل «ابدأ على الجهاز ده» بيبقى مالك، ودوره متكتب في التوكن", async () => {
    const { startAnonymousSession } = await import("./anon-entry");
    const { storedSession } = await import("./auth-session");
    const { localOwnerTeam } = await import("./local-owner");

    const started = await startAnonymousSession();
    const id = "userId" in started ? started.userId : "";

    const user = storedSession()?.user as { id?: string; role?: string } | undefined;
    expect(user?.id).toBe(id);
    expect(user?.role).toBe("owner");

    const team = localOwnerTeam();
    expect(team?.me.user_id).toBe(id);
    expect(team?.me.role).toBe("owner");
    expect(team?.members).toHaveLength(1);
    expect(team?.me.company_id).toBe(`local-company-${id.replace(/^local-/, "")}`);
  });

  it("جهاز فيه بيانات من قبل (توكن قديم بلا دور) بيبقى مالك برضه، من غير ترحيل", async () => {
    localStorage.setItem("sb-local-auth-token", JSON.stringify({ user: { id: "local-old-device-1" }, local: true }));
    const { localOwnerTeam } = await import("./local-owner");

    const team = localOwnerTeam();
    expect(team?.me.user_id).toBe("local-old-device-1");
    expect(team?.me.role).toBe("owner");
  });

  it("من غير أي جلسة مفيش مالك مخترع", async () => {
    const { localOwnerTeam } = await import("./local-owner");
    expect(localOwnerTeam()).toBeNull();
  });
});
