import { describe, expect, it } from "vitest";
import { defaultCustodyMember } from "./custody-default";

describe("a new custody movement", () => {
  it("is for the person holding the phone", () => {
    expect(defaultCustodyMember({ user_id: "me" }, [{ user_id: "me" }, { user_id: "other" }])).toBe("me");
  });

  it("falls back to the first member when the signed-in one is unknown", () => {
    expect(defaultCustodyMember(null, [{ user_id: "first" }])).toBe("first");
  });

  it("is empty when there is nobody at all", () => {
    expect(defaultCustodyMember(undefined, [])).toBe("");
  });
});
