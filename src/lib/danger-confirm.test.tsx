// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DangerFlow } from "@/components/app/DangerFlow";
import {
  CLEAR_COPY_WARNINGS,
  DELETE_ACCOUNT_WARNINGS,
  DELETE_DATA_WARNINGS,
  DANGER_WARNING_COUNT,
} from "./danger-warnings";

/**
 * حارس أزرار المسح (٢٠ ديسمبر ٢٠٢٦، مينا: «خمس تحذيرات قبل المسح»).
 *
 * التلات أزرار («مسح النسخة المحفوظة» · «حذف بياناتي» · «حذف حسابي») ما بينفذوش من أول دوسة:
 * ٥ تحذيرات واحد ورا التاني، وبعدهم كلمة التأكيد مكتوبة بإيد المستخدم.
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("DangerFlow: خمس تحذيرات وكلمة بإيده", () => {
  it("مفيش تنفيذ قبل التحذير الخامس وقبل كتابة الكلمة", () => {
    const onConfirm = vi.fn();
    render(
      <DangerFlow
        open
        onOpenChange={() => undefined}
        title="مسح"
        warnings={CLEAR_COPY_WARNINGS}
        word="امسح"
        confirmLabel="نفّذ"
        onConfirm={onConfirm}
      />,
    );
    // أربع دوسات: لسه في التحذيرات، ومفيش خانة كلمة.
    for (let i = 0; i < DANGER_WARNING_COUNT - 1; i += 1) {
      fireEvent.click(screen.getByText("فهمت، كمّل"));
    }
    expect(screen.queryByLabelText("كلمة التأكيد")).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
    // الخامسة: الخانة بتظهر، والتنفيذ لسه مقفول.
    fireEvent.click(screen.getByText("فهمت، كمّل"));
    const input = screen.getByLabelText("كلمة التأكيد") as HTMLInputElement;
    const exec = screen.getByText("نفّذ").closest("button") as HTMLButtonElement;
    expect(exec.disabled).toBe(true);
    // كلمة غلط: مقفول.
    fireEvent.change(input, { target: { value: "امسحها" } });
    expect(exec.disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    // الكلمة الصح: بيتفتح، ودوسة واحدة بتنفذ.
    fireEvent.change(input, { target: { value: "امسح" } });
    expect(exec.disabled).toBe(false);
    fireEvent.click(exec);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("الخطأ في التنفيذ بيظهر ومابيتقفلش الشاشة", async () => {
    const onOpenChange = vi.fn();
    render(
      <DangerFlow
        open
        onOpenChange={onOpenChange}
        title="مسح"
        warnings={CLEAR_COPY_WARNINGS}
        word="امسح"
        confirmLabel="نفّذ"
        onConfirm={() => {
          throw new Error("فيه حركات لسه ما اتبعتتش");
        }}
      />,
    );
    for (let i = 0; i < DANGER_WARNING_COUNT; i += 1) {
      fireEvent.click(screen.getByText("فهمت، كمّل"));
    }
    fireEvent.change(screen.getByLabelText("كلمة التأكيد"), { target: { value: "امسح" } });
    fireEvent.click(screen.getByText("نفّذ"));
    expect(await screen.findByText(/فيه حركات لسه ما اتبعتتش/)).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});

describe("كل زر مسح بيمشي على التحذيرات", () => {
  it("خمس تحذيرات لكل واحد، وكلها نص حقيقي", () => {
    for (const list of [CLEAR_COPY_WARNINGS, DELETE_DATA_WARNINGS, DELETE_ACCOUNT_WARNINGS]) {
      expect(list).toHaveLength(DANGER_WARNING_COUNT);
      for (const line of list) expect(line.length).toBeGreaterThan(20);
    }
  });

  it("الإعدادات بتستخدم DangerFlow للتلاتة، ومفيش تنفيذ من أول دوسة", () => {
    const src = read("src/routes/_authenticated/settings.tsx");
    expect(src).toContain('setDanger("clear")');
    expect(src).toContain('setDanger("account")');
    expect(src).toContain("<DangerFlow");
    expect(src).toContain("CLEAR_COPY_WARNINGS");
    expect(src).toContain("DELETE_ACCOUNT_WARNINGS");
    // مفيش دوسة واحدة بتنفذ: مفيش onClick فيه clearOfflineMirror أو deleteMyAccount.
    expect(src).not.toMatch(/onClick=\{[^}]*clearOfflineMirror/);
    expect(src).not.toMatch(/onClick=\{[^}]*deleteMyAccount/);
    // نسخة قبل أي مسح، ومخزنها مختلف عن مخزن البيانات.
    expect(src).toContain("await backupFile()");
    expect(src).toContain("await saveLocalBackup(made.file)");
  });

  it("«حذف بياناتي» بيمشي على نفس الخمس تحذيرات", () => {
    const src = read("src/components/app/DeleteDataDialog.tsx");
    expect(src).toContain("DELETE_DATA_WARNINGS");
    expect(src).toContain("warnStep < DELETE_DATA_WARNINGS.length");
    expect(src).toContain('word.trim() === WORD');
  });
});
