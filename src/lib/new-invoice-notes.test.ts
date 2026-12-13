import { describe, expect, it } from "vitest";

import { itemNote, partyNote } from "./new-invoice-notes";

/**
 * «سيتم إضافة "كر" كعميل جديد» was said over an empty list that was still downloading, so the first
 * letters of a customer who exists offered to create a twin of him. The note is a statement about
 * the list, and it may only be made once the list has been read.
 */
describe("the note under the name box", () => {
  it("says nothing before he types", () => {
    expect(partyNote({ typed: "", exact: false, matches: 0, ready: true, missing: false })).toBe("none");
  });

  it("says nothing when the name is already in the list", () => {
    expect(partyNote({ typed: "كر", exact: true, matches: 1, ready: true, missing: false })).toBe("none");
  });

  it("offers a new customer only when the list was read and has no match", () => {
    expect(partyNote({ typed: "كر", exact: false, matches: 0, ready: true, missing: false })).toBe("new");
  });

  it("says nothing while the list under it is showing names to pick", () => {
    expect(partyNote({ typed: "عمي", exact: false, matches: 2, ready: true, missing: false })).toBe("none");
  });

  it("says it is searching while the list is still coming", () => {
    expect(partyNote({ typed: "كر", exact: false, matches: 0, ready: false, missing: false })).toBe("searching");
  });

  it("says the list is not on the phone when it was never downloaded", () => {
    expect(partyNote({ typed: "كر", exact: false, matches: 0, ready: false, missing: true })).toBe("missing");
  });
});

describe("the note under the item box", () => {
  it("says nothing once the list is here: a new item is created on save, not announced", () => {
    expect(itemNote({ typed: "صنف", ready: true, missing: false })).toBe("none");
  });

  it("says it is searching while the items are still coming", () => {
    expect(itemNote({ typed: "صنف", ready: false, missing: false })).toBe("searching");
  });

  it("says the items are not on the phone when they were never downloaded", () => {
    expect(itemNote({ typed: "صنف", ready: false, missing: true })).toBe("missing");
  });
});
