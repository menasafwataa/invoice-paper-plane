/**
 * How the money arrived, as the voucher screens offer it.
 *
 * Stored as this exact text in payments.method (a plain text column, no constraint), so the words
 * here are the data: changing one renames nothing, and an older row keeps whatever it was saved
 * with. «إنستا باي» matches the label the invoice form already uses for the same method, so a
 * payment recorded from an invoice and one recorded as a voucher read the same in reports.
 */
export const PAY_METHODS = ["نقدي", "تحويل بنكي", "محفظة إلكترونية", "إنستا باي", "شيك"] as const;
