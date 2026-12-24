import { describe, expect, it } from "vitest";
import { writeOrQueue } from "./write-queue";

/**
 * **اعتماد الجرد لازم يكتب صف في طابور الجهاز** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): المراجع اعتمد عدّ ١٦ وما
 * اتكتبش ولا صف — لا في الجردات ولا في `owrites-v1`. الحارس ده بيشغّل نفس نداء الاعتماد في الوضع
 * المحلي وبيتأكد إن الصف موجود في التخزين.
 */
const UID = "local-test-user";

describe("اعتماد الجرد في الوضع المحلي", () => {
  it("بيكتب stock_count في owrites-v1", async () => {
    localStorage.clear();
    localStorage.setItem("local-only:v1", "1");
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ access_token: "t", refresh_token: "r", user: { id: UID } }));
    localStorage.setItem(`owrites-v1:${UID}`, JSON.stringify([]));
    const outcome = await writeOrQueue({ op: "stock_count", args: { id: "p1", qty: 16, base: 18, warehouseId: null }, clientId: "c1" });
    const raw = localStorage.getItem(`owrites-v1:${UID}`) ?? "[]";
    const rows = JSON.parse(raw) as Array<{ op: string; args: { qty?: number } }>;
    console.log("outcome:", outcome, "rows:", JSON.stringify(rows.map((r) => ({ op: r.op, qty: r.args?.qty }))));
    expect(rows.some((r) => r.op === "stock_count" && r.args?.qty === 16)).toBe(true);
  });
});
