#!/usr/bin/env node
/**
 * بيولّد كود تفعيل للنسخة المدفوعة (V2، توقيع Ed25519). نفس الرسالة اللي في src/lib/license.ts بالحرف.
 *
 *   node android-apk/tools/license-code.mjs --key /path/to/license-private.pem 201227525066 2027-01-01 ABCDE-12345
 *   node android-apk/tools/license-code.mjs --key /path/to/license-private.pem 201227525066 30d ABCDE-12345
 *   node android-apk/tools/license-code.mjs --key /path/to/license-private.pem --from 2027-01-01 201227525066 ABCDE-12345
 *
 * من غير مدة = ٣٠ يوم من النهارده. ومع --from <تاريخ الانتهاء الحالي> = ٣٠ يوم من التاريخ ده،
 * عشان اللي بيدفع بدري ميتخصمش منه أيام.
 *
 * المفتاح الخاص ملف بتديه للأداة، ومفيش مفتاح افتراضي ومفيش مفتاح جوه الريبو. من غير --key الأداة بتقف.
 * البصمة هي اللي العميل بيبعتها من شاشة التفعيل، والكود مش بيشتغل على جهاز تاني.
 */
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const base32 = (buf) => {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
};
const fail = (msg) => { console.error(msg); process.exit(1); };

const args = process.argv.slice(2);
const k = args.indexOf("--key");
if (k < 0 || !args[k + 1]) fail("usage: node android-apk/tools/license-code.mjs --key <private key file> [--from <current expiry>] <phone> [YYYY-MM-DD | Nm | Nd] <device fingerprint>\nThere is no default key.");
const keyFile = args[k + 1];
args.splice(k, 2);
// --from: التجديد بيبدأ من تاريخ الانتهاء الحالي مش من النهارده.
const f = args.indexOf("--from");
let renewFrom = null;
if (f >= 0) {
  renewFrom = String(args[f + 1] ?? "");
  args.splice(f, 2);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(renewFrom)) fail("--from must be YYYY-MM-DD");
}

const phone = String(args[0] ?? "").replace(/\D/g, "");
// من غير مدة صريحة: ٣٠ يوم. ومع --from: ٣٠ يوم من تاريخ الانتهاء الحالي.
// المدة اختيارية: من غيرها args[1] هو بصمة الجهاز نفسه، مش تاريخ.
const isWhen = (v) => /^\d+[mMdD]$/.test(v ?? "") || /^\d{4}-\d{2}-\d{2}$/.test(v ?? "");
const whenArg = isWhen(args[1]);
let when = whenArg ? String(args[1]) : "30d";
const device = String((whenArg ? args[2] : args[1]) ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
if (!phone || !device) fail("need <phone> <expiry> <device fingerprint>");
const base = renewFrom ? new Date(`${renewFrom}T12:00:00Z`) : new Date();
if (/^\d+[mM]$/.test(when)) {
  const d = new Date(base);
  d.setMonth(d.getMonth() + Number(when.slice(0, -1)));
  when = d.toISOString().slice(0, 10);
} else if (/^\d+[dD]$/.test(when)) {
  const d = new Date(base);
  d.setDate(d.getDate() + Number(when.slice(0, -1)));
  when = d.toISOString().slice(0, 10);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(when)) fail("expiry must be YYYY-MM-DD, or 12m / 30d");

let priv;
try { priv = createPrivateKey(readFileSync(keyFile)); } catch (e) { fail(`cannot read the private key file: ${e.message}`); }
if (priv.asymmetricKeyType !== "ed25519") fail("the key file is not an Ed25519 private key");

const message = Buffer.from(`almandoub-license-v2|${phone}|${when}|${device}`);
const sig = sign(null, message, priv);
// Prints the code, and the public key it matches on stderr, so a wrong key file is noticed before sending.
const pub = createPublicKey(priv).export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
console.error(`public key of this key file: ${pub}`);
console.log(`V2.${phone}.${when}.${base32(sig)}`);
