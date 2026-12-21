// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { usePendingWrites } from "./pending";

/**
 * الهوك بيتقاس بالرسم الحقيقي: كام مرة الشاشة اترسمت، وكام صف شافت.
 *
 * العيب (٢٠ ديسمبر ٢٠٢٦): `usePendingWrites` كانت بتبدأ بمصفوفة فاضية وتقرا الطابور في `useEffect`
 * بعد أول رسمة ⇒ الشاشة تشوف «مفيش كتابات» لحظة، والرقم ما يتحركش في الرسمة اللي بعد «حفظ».
 * وكل حدث `oqueue-change` بلا تغيير حقيقي كان بيرسم من جديد (مصفوفة جديدة من `JSON.parse`).
 */
const UID = "u-rerender";
const KEY = `owrites-v1:${UID}`;

const row = (id: string) => ({
  op: "party",
  args: { kind: "customers", id, payload: { name: id, opening_balance: 100 } },
  qid: `W-${id}`,
  clientId: `c-${id}`,
  createdAt: 1,
  attempts: 0,
});

function Screen({ seen }: { seen: number[] }) {
  const writes = usePendingWrites();
  seen.push(writes.length);
  return null;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("sb-test-auth-token", JSON.stringify({ refresh_token: "r", user: { id: UID } }));
});

describe("طابور الكتابات: أول رسمة ومرجع ثابت", () => {
  it("أول رسمة بتشوف الصفوف اللي على الجهاز، مش مصفوفة فاضية", () => {
    localStorage.setItem(KEY, JSON.stringify([row("c1")]));
    const seen: number[] = [];
    act(() => {
      render(<Screen seen={seen} />);
    });
    expect(seen).toEqual([1]);
  });

  it("حدث بلا تغيير في الطابور ما بيعيدش الرسم", () => {
    localStorage.setItem(KEY, JSON.stringify([row("c1")]));
    const seen: number[] = [];
    act(() => {
      render(<Screen seen={seen} />);
    });
    act(() => {
      window.dispatchEvent(new Event("oqueue-change"));
    });
    act(() => {
      window.dispatchEvent(new Event("oqueue-change"));
    });
    expect(seen).toEqual([1]);
  });

  it("كتابة جديدة: رسمة واحدة زيادة بالصف الجديد", () => {
    localStorage.setItem(KEY, JSON.stringify([row("c1")]));
    const seen: number[] = [];
    act(() => {
      render(<Screen seen={seen} />);
    });
    act(() => {
      localStorage.setItem(KEY, JSON.stringify([row("c1"), row("c2")]));
      window.dispatchEvent(new Event("oqueue-change"));
    });
    expect(seen).toEqual([1, 2]);
  });
});
