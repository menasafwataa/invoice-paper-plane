import { beforeEach, describe, expect, it } from "vitest";
import { logoSrc, pendingLogo, setPendingLogo } from "./share";

beforeEach(() => {
  setPendingLogo(null);
  localStorage.clear();
});

describe("the logo on a printed page", () => {
  it("uses the picture picked on this phone before it is uploaded", () => {
    setPendingLogo("data:image/png;base64,AAAA");
    // The server still points at the old picture; the paper must not.
    expect(logoSrc("user/logo-old.png")).toBe("data:image/png;base64,AAAA");
    expect(logoSrc(null)).toBe("data:image/png;base64,AAAA");
  });

  it("goes back to the company's logo once the upload lands", () => {
    setPendingLogo("data:image/png;base64,AAAA");
    setPendingLogo(null);
    expect(pendingLogo()).toBeNull();
    expect(logoSrc(null)).toBeNull();
  });

  it("keeps the picture on the phone so a restart still prints it", () => {
    setPendingLogo("data:image/png;base64,BBBB");
    expect(localStorage.getItem("plogo-v1")).toBe("data:image/png;base64,BBBB");
  });
});
