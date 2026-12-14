/**
 * Who a new custody movement is for, before anyone chooses.
 *
 * It used to pick the *other* member - so the common case (a man handing his own cash over, or
 * settling his own custody) started on the wrong person, and one careless «حفظ» recorded it against
 * a colleague. The person holding the phone is the default; the list is still there to change it.
 */
export function defaultCustodyMember(
  me: { user_id?: string | null } | null | undefined,
  members: Array<{ user_id: string }>,
): string {
  return me?.user_id ?? members[0]?.user_id ?? "";
}
