/**
 * How the money arrived, as the voucher screens offer it.
 *
 * Stored as this exact text in payments.method (a plain text column, no constraint), so the words
 * here are the data: changing one renames nothing, and an older row keeps whatever it was saved
 * with. «إنستا باي» matches the label the invoice form already uses for the same method, so a
 * payment recorded from an invoice and one recorded as a voucher read the same in reports.
 */
export const PAY_METHODS = ["نقدي", "تحويل بنكي", "محفظة إلكترونية", "إنستا باي", "شيك"] as const;

/**
 * How the money arrived, as the invoice form offers it.
 *
 * «آجل» stays in the list because the invoice type is held in the same state, but it is not a way
 * money arrived and is never offered as one: offering it is what put «آجل: 1,600» under «المدفوع
 * 1,600» on the same invoice. The labels are the same words the voucher screens store, so a sale
 * paid by bank transfer reads the same in the statement and in the reports.
 */
export const INVOICE_METHODS = [
  { key: "cash", label: "نقدي" },
  { key: "credit", label: "آجل" },
  { key: "instapay", label: "إنستا باي" },
  { key: "wallet", label: "محفظة إلكترونية" },
  { key: "bank", label: "تحويل بنكي" },
] as const;
