#!/usr/bin/env node
/**
 * بيولّد كود تفعيل للنسخة المدفوعة. نفس المعادلة اللي في src/lib/license.ts بالحرف.
 *
 *   node android-apk/tools/license-code.mjs 201227525066 2027-01-01 ABCDE-12345
 *   node android-apk/tools/license-code.mjs 201227525066 12m ABCDE-12345   # ١٢ شهر من النهاردة
 *
 * البصمة هي اللي العميل بيبعتها من شاشة التفعيل («بصمة الجهاز»)، والكود مش بيشتغل على جهاز تاني.
 *
 * الكود اللي بيطلع بيتكتب في البرنامج زي ما هو (كبير أو صغير، والمسافات مش مهمة).
 */
import { createHmac } from "node:crypto";

const SECRET = "almandoub-2026-license-v1-mena-safwat";
const B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function base32(buf) {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

const phone = String(process.argv[2] ?? "").replace(/\D/g, "");
let when = String(process.argv[3] ?? "");
const device = String(process.argv[4] ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
if (!phone || !device) {
  console.error("usage: node android-apk/tools/license-code.mjs <phone> <YYYY-MM-DD | Nm | Nd> <device fingerprint>");
  process.exit(1);
}
if (/^\d+[mM]$/.test(when)) {
  const d = new Date();
  d.setMonth(d.getMonth() + Number(when.slice(0, -1)));
  when = d.toISOString().slice(0, 10);
} else if (/^\d+[dD]$/.test(when)) {
  const d = new Date();
  d.setDate(d.getDate() + Number(when.slice(0, -1)));
  when = d.toISOString().slice(0, 10);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(when)) {
  console.error("expiry must be YYYY-MM-DD, or 12m / 30d");
  process.exit(1);
}

const payload = `${phone}|${when}|${device}`;
const sig = base32(createHmac("sha256", SECRET).update(payload).digest()).slice(0, 12);
console.log(`${phone}.${when}.${sig}`);
