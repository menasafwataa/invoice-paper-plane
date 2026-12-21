// @vitest-environment jsdom
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NumberField } from "@/components/app/NumberField";
import { LIST_PAGE, hasMore, nextWindow, windowOf } from "./list-window";
import { typedToBase } from "./stocktake";

function Row({ onCommit, systemQty }: { onCommit: (v: number) => void; systemQty: number }) {
  const [draft, setDraft] = useState<number | null>(null);
  return (
    <NumberField
      value={draft ?? 0}
      emptyWhenZero={draft === null}
      onValue={setDraft}
      onBlur={() => {
        if (draft === null) return;
        onCommit(typedToBase(draft, "base", 1));
        setDraft(null);
      }}
      aria-label="count"
    />
  );
}

describe("شاشة الجرد: الكتابة مش بترسم الشاشة كلها", () => {
  it("الكتابة ما بتبعتش للشاشة غير عند الخروج من الخانة", () => {
    const commits: number[] = [];
    render(<Row systemQty={-27} onCommit={(v) => commits.push(v)} />);
    const box = screen.getByLabelText("count");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "1" } });
    fireEvent.change(box, { target: { value: "12" } });
    expect(commits).toEqual([]);
    fireEvent.blur(box);
    expect(commits).toEqual([12]);
  });

  it("القايمة تدريجية: ٤٠٠ صنف ⇒ أول رسم ٥٠ صف بس", () => {
    const rows = Array.from({ length: 400 }, (_, i) => i);
    expect(windowOf(rows, LIST_PAGE)).toHaveLength(50);
    expect(hasMore(400, LIST_PAGE)).toBe(true);
    expect(windowOf(rows, nextWindow(LIST_PAGE, 400))).toHaveLength(100);
    expect(hasMore(400, 400)).toBe(false);
  });
});
