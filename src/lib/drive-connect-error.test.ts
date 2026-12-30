import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const NATIVE = read("android-apk/native/NativePrintPlugin.java");
const NATIVE_APP = read("android/app/src/main/java/com/almandoub/app/NativePrintPlugin.java");
const BRIDGE = read("src/lib/native-bridge.ts");
const DRIVE = read("src/lib/drive.ts");
const PAGE = read("src/routes/_authenticated/backup.tsx");

/**
 * ٣٠ ديسمبر ٢٠٢٦: مينا داس «اربط درايف» وطلع له **«تعذر ربط درايف. جرّب تاني.»** وخلاص — رسالة عامة
 * من غير تفاصيل، والرسالة الحقيقية من جوجل (١٠ = DEVELOPER_ERROR، ١٢٥٠٠ = SIGN_IN_FAILED) كانت
 * بتضيع في `catch {}`.
 *
 * الحارس ده بيثبّت إن السبب بيتسجل ويتعرض: في الـplugin (محفوظ على الجهاز)، في الجسر، وفي الشاشة —
 * وإن «متصل» بقت معناها إن صلاحية درايف نفسها موجودة، مش مجرد حساب مسجّل.
 */
describe("درايف: سبب فشل الربط", () => {
  it("الـplugin بيحفظ آخر سبب وبيقدمه للشاشة", () => {
    for (const source of [NATIVE, NATIVE_APP]) {
      expect(source).toContain("public void driveLastError(PluginCall call)");
      expect(source).toContain("private void noteDriveError(String reason)");
      expect(source).toContain("DRIVE_ERROR_KEY = \"drive_last_error\"");
    }
  });

  it("فشل تسجيل الدخول بيتبعت برقم جوجل، مش رسالة عامة", () => {
    const signIn = NATIVE.slice(NATIVE.indexOf("private void driveSignInResult"), NATIVE.indexOf("public void driveDisconnect"));
    expect(signIn).toContain('"sign in failed: code=" + e.getStatusCode()');
    expect(signIn).toContain("noteDriveError(why);");
    expect(signIn).not.toContain('call.reject("sign in failed: " + e.getStatusCode(), "SIGN_IN_FAILED");');
  });

  it("الرجوع من شاشة جوجل من غير نتيجة بيرفض، مش بيعلّق الزرار", () => {
    const signIn = NATIVE.slice(NATIVE.indexOf("private void driveSignInResult"), NATIVE.indexOf("public void driveDisconnect"));
    // استثناء عام بعد ApiException: النتيجة الفاضية بترمي NullPointer، والـpromise كان بيفضل معلّق.
    expect(signIn).toContain("} catch (Exception e) {");
    expect(signIn).toContain('call.reject(why, "SIGN_IN_FAILED");');
    expect(signIn.indexOf("catch (ApiException e)")).toBeLessThan(signIn.indexOf("catch (Exception e)"));
    // ومفيش أي مسار بيخرج من غير resolve أو reject.
    expect(signIn).toContain("if (call == null) return;");
  });

  it("«متصل» معناها صلاحية درايف موجودة", () => {
    expect(NATIVE).toContain("GoogleSignIn.hasPermissions(acc, new Scope(DRIVE_SCOPE))");
  });

  it("الجسر والملف بيعرفوا آخر سبب", () => {
    expect(BRIDGE).toContain('| "driveLastError"');
    expect(DRIVE).toContain("export async function nativeDriveError");
    expect(DRIVE).toContain("export function driveFailureText");
  });

  it("أرقام جوجل ليها معنى في النص", () => {
    expect(DRIVE).toContain('"10": "DEVELOPER_ERROR');
    expect(DRIVE).toContain('"12500": "SIGN_IN_FAILED');
    expect(DRIVE).toContain('"12501": "SIGN_IN_CANCELLED');
  });

  it("الشاشة بتحفظ السبب وتعرضه وتسجله، مش «جرّب تاني» وخلاص", () => {
    const connect = PAGE.slice(PAGE.indexOf("const connectDrive = async"), PAGE.indexOf("const disconnectDrive = async"));
    expect(connect).toContain("driveFailureText(e)");
    expect(connect).toContain("nativeDriveError()");
    expect(connect).toContain("localStorage.setItem(driveConnectKey, reason)");
    expect(connect).toContain('logBoundaryError(new Error(`drive connect: ${reason}`), "drive-connect")');
    expect(connect).not.toContain('toast.error(t("تعذر ربط درايف. جرّب تاني."))');
    // والسطر بيفضل على الشاشة بعد ما البرنامج يتقفل ويفتح.
    expect(PAGE).toContain("setDriveConnectError(localStorage.getItem(driveConnectKey))");
    expect(PAGE).toContain("{!driveOn && driveConnectError && (");
  });
});
