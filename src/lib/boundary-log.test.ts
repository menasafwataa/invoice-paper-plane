// @vitest-environment jsdom
import { createElement } from "react";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readCrashLog, resetCrashLogForTests } from "./crash-log";
import { logBoundaryError, useBoundaryLog } from "./boundary-log";

function Boom({ error, boundary }: { error: unknown; boundary: string }) {
  useBoundaryLog(error, boundary);
  return null;
}

describe("خطأ في حدود React بيتسجل", () => {
  beforeEach(() => {
    localStorage.clear();
    resetCrashLogForTests();
    history.replaceState({}, "", "/statement/customers/party-1");
  });

  it("الخطأ بيتكتب في سجل الأخطاء بالنص والشاشة والـstack", () => {
    const error = new Error("statement blew up");
    render(createElement(Boom, { error, boundary: "route" }));
    const rows = readCrashLog();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind).toBe("boundary");
    expect(rows[0]!.message).toContain("statement blew up");
    expect(rows[0]!.message).toContain("route");
    expect(rows[0]!.screen).toContain("/statement/customers/party-1");
    expect(rows[0]!.stack).toContain("Error");
  });

  it("الخطأ اللي مش Error كمان بيتسجل، مش بيتبلع", () => {
    logBoundaryError("مش Error", "root");
    const rows = readCrashLog();
    expect(rows[0]!.message).toContain("مش Error");
    expect(rows[0]!.kind).toBe("boundary");
  });
});

describe("كل حدود الخطأ بتبلّغ (نصي)", () => {
  const route = readFileSync(resolve(process.cwd(), "src/components/app/RouteError.tsx"), "utf8");
  const root = readFileSync(resolve(process.cwd(), "src/routes/__root.tsx"), "utf8");

  it("حدود الشاشة وحدود الجذر", () => {
    expect(route).toContain('useBoundaryLog(error, "route")');
    expect(root).toContain('useBoundaryLog(error, "root")');
  });
});
