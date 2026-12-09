#!/usr/bin/env node
/**
 * بيعمل زوج مفاتيح الإصدار (Ed25519) مرة واحدة.
 *
 *   node android-apk/tools/license-keygen.mjs /safe/place/license-private.pem
 *
 * - الملف الخاص بيتكتب في المسار اللي تديه، بصلاحية 600، ومش بيكتب فوق ملف موجود.
 * - الأداة بتطبع المفتاح العام (base64) اللي بيتحط في LICENSE_PUBLIC_KEY_B64 في src/lib/license.ts.
 * - الملف الخاص ما يتحطش في الريبو ولا في أي مكان بيتبني منه البرنامج.
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

const out = process.argv[2];
if (!out) { console.error("usage: node android-apk/tools/license-keygen.mjs <where to write the private key>"); process.exit(1); }
if (existsSync(out)) { console.error(`${out} already exists. Not overwriting.`); process.exit(1); }
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
writeFileSync(out, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
console.log(`private key written to ${out}`);
console.log(`public key (put in LICENSE_PUBLIC_KEY_B64): ${publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64")}`);
