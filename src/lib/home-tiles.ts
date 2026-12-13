/**
 * What each tile on the home screen shows, and why.
 *
 * The four figures are built from the documents on the device - the invoices for the day and the
 * month, the parties and their balances - so they are as available with no signal as with one. The
 * screen used to dash them out whenever a summary call had not answered, and the rep opened the app
 * to four dashes and a line saying the home numbers were not on the phone, on a phone that held
 * every invoice they were made of.
 *
 * A dash is honest in one case only: the list the figure is built from is not on the device at all.
 */
export type TileState = { value: number | "—"; /** The list behind the figure is missing here. */ missing: boolean };

export function salesTile(amount: number, invoicesMissing: boolean): TileState {
  return invoicesMissing ? { value: "—", missing: true } : { value: amount, missing: false };
}

export function balanceTile(net: number, partiesMissing: boolean): TileState {
  return partiesMissing ? { value: "—", missing: true } : { value: net, missing: false };
}

/** Whether anything on the home screen is missing from the device, and so worth a line. */
export function homeMissing(input: { invoicesMissing: boolean; partiesMissing: boolean }): boolean {
  return input.invoicesMissing || input.partiesMissing;
}
