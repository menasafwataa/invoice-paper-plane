/**
 * Which fields a child sees first on the item form.
 *
 * The form asked for ten numbers and codes before an item could be saved, and nine of them were
 * optional. Name, selling price and quantity are the three a shop needs to start selling; the rest
 * sits under «تفاصيل أكتر», never gone, only folded.
 *
 * The rule this file protects: a field that is required must never be one of the folded ones.
 */
export const PRODUCT_PRIMARY_KEYS = ["name", "sale_price", "qty"] as const;
export const PRODUCT_MORE_KEYS = [
  "code",
  "unit",
  "cost_price",
  "min_qty",
  "unit2_name",
  "unit2_factor",
  "unit2_price",
] as const;
/** The only field the form refuses to save without. */
export const PRODUCT_REQUIRED_KEYS = ["name"] as const;

export function isPrimaryField(key: string): boolean {
  return (PRODUCT_PRIMARY_KEYS as readonly string[]).includes(key);
}
