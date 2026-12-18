/**
 * What the invoice says under the name box, and when.
 *
 * «سيتم إضافة "كر" كعميل جديد» is a statement about the customer list, so it may only be made when
 * that list has been read. The screen used to decide it from an empty list while the download was
 * still running, so the first letters of a customer who exists offered to create a twin of him -
 * and the suggestions, which are filtered in memory, showed nothing until the list arrived.
 */
export type PartyNote = "none" | "new" | "searching" | "missing";

export function partyNote(input: {
  /** What he has typed, trimmed. */
  typed: string;
  /** A row in the list already has exactly this name. */
  exact: boolean;
  /** How many names the list offers for what he typed. A visible list is answer enough: the note
   *  that says a new customer will be made is noise beside it, and only speaks when nothing
   *  matches. */
  matches: number;
  /** The list is on the device (or in memory) and can be filtered. */
  ready: boolean;
  /** The list is not on the device at all: it has never been downloaded here. */
  missing: boolean;
}): PartyNote {
  if (!input.typed) return "none";
  if (input.exact) return "none";
  if (input.matches > 0) return "none";
  if (input.missing) return "missing";
  if (!input.ready) return "searching";
  return "new";
}

/** The same decision for the item box: a new item is created only against a list that was read. */
export type ItemNote = "none" | "searching" | "missing";

export function itemNote(input: { typed: string; ready: boolean; missing: boolean }): ItemNote {
  if (!input.typed) return "none";
  if (input.missing) return "missing";
  if (!input.ready) return "searching";
  return "none";
}
