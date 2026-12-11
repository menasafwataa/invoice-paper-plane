import { beforeEach, describe, expect, it } from "vitest";
import {
  adoptLocalData,
  hasLocalDataFor,
  keysFor,
  readDeviceOwner,
  rememberDeviceOwner,
  shouldAdoptDeviceData,
} from "./device-owner";

describe("who owns the data on this device", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("remembers the owner once and keeps the date it started", () => {
    rememberDeviceOwner("u1", true, 1000);
    expect(readDeviceOwner()).toEqual({ userId: "u1", anonymous: true, at: 1000 });
    rememberDeviceOwner("u1", true, 9999);
    expect(readDeviceOwner()?.at).toBe(1000);
    rememberDeviceOwner("u2", true, 2000);
    expect(readDeviceOwner()?.userId).toBe("u2");
  });
});

describe("adopting the device's data into a new session", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("hands the old work to a fresh anonymous session", () => {
    // The case: working with no account, the browser cleared its data, a new anonymous id opened.
    localStorage.setItem("vc22:u:old:co|br", "{}");
    expect(
      shouldAdoptDeviceData({ owner: { userId: "old", anonymous: true, at: 1 }, currentUserId: "new", currentAnonymous: true }),
    ).toBe(true);
  });

  it("never moves a signed-in account's rows, in either direction", () => {
    expect(
      shouldAdoptDeviceData({ owner: { userId: "old", anonymous: false, at: 1 }, currentUserId: "new", currentAnonymous: true }),
    ).toBe(false);
    expect(
      shouldAdoptDeviceData({ owner: { userId: "old", anonymous: true, at: 1 }, currentUserId: "new", currentAnonymous: false }),
    ).toBe(false);
  });

  it("stays out of the way when the new session already has data", () => {
    localStorage.setItem("owrites-v1:new", "[]");
    expect(
      shouldAdoptDeviceData({ owner: { userId: "old", anonymous: true, at: 1 }, currentUserId: "new", currentAnonymous: true }),
    ).toBe(false);
  });

  it("does nothing on a first run with no owner", () => {
    expect(shouldAdoptDeviceData({ owner: null, currentUserId: "new", currentAnonymous: true })).toBe(false);
  });

  it("moves every key of the old id and leaves the rest alone", () => {
    localStorage.setItem("vc22:u:old:co|br", '{"a":1}');
    localStorage.setItem("oqueue-v2:old:co|br", "[]");
    localStorage.setItem("owrites-v1:old", "[]");
    localStorage.setItem("owrites-v1:someone-else", "keep");
    const moved = adoptLocalData("old", "new");
    expect(moved.keys).toBe(3);
    expect(localStorage.getItem("vc22:u:new:co|br")).toBe('{"a":1}');
    expect(localStorage.getItem("oqueue-v2:new:co|br")).toBe("[]");
    expect(localStorage.getItem("owrites-v1:old")).toBeNull();
    // Another person's rows on the same device are untouched.
    expect(localStorage.getItem("owrites-v1:someone-else")).toBe("keep");
    expect(hasLocalDataFor("old")).toBe(false);
    expect(hasLocalDataFor("new")).toBe(true);
  });

  it("never lands on a key the new session already wrote", () => {
    localStorage.setItem("owrites-v1:old", "old-rows");
    localStorage.setItem("owrites-v1:new", "new-rows");
    adoptLocalData("old", "new");
    expect(localStorage.getItem("owrites-v1:new")).toBe("new-rows");
  });

  it("takes the old rows over an empty placeholder the new session wrote on boot", () => {
    // The app writes an empty queue and an empty write list for a session with nothing before the
    // adoption runs. That placeholder is not «someone else's rows»: it is what dropped a queued
    // invoice on the floor in the browser test.
    localStorage.setItem("oqueue-v2:old:co", '[{"localId":"a"}]');
    localStorage.setItem("owrites-v1:old", '[{"op":"x"}]');
    localStorage.setItem("oqueue-v2:new:co", "[]");
    localStorage.setItem("owrites-v1:new", "[]");
    adoptLocalData("old", "new");
    expect(localStorage.getItem("oqueue-v2:new:co")).toBe('[{"localId":"a"}]');
    expect(localStorage.getItem("owrites-v1:new")).toBe('[{"op":"x"}]');
  });

  it("finds the keys of one id and not a lookalike", () => {
    localStorage.setItem("owrites-v1:abc", "1");
    localStorage.setItem("owrites-v1:abcd", "2");
    expect(keysFor("abc")).toEqual(["owrites-v1:abc"]);
  });
});
