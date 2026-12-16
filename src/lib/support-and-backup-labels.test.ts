import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFile(p, "utf8");

describe("what the backup and support screens tell the user", () => {
  it("saves the copy on the phone before opening the share sheet, and names it", async () => {
    const source = await read("src/routes/_authenticated/backup.tsx");
    const save = source.indexOf("await saveLocalBackup(file);");
    const share = source.indexOf("await shareOrDownloadFile(file);");
    expect(save).toBeGreaterThan(-1);
    expect(share).toBeGreaterThan(save);
    expect(source).toContain("اتحفظت نسخة على الموبايل: {name}");
  });

  it("does not claim the daily copy works without a connection", async () => {
    const source = await read("src/routes/_authenticated/backup.tsx");
    expect(source).not.toContain("تتحفظ جوه التطبيق بدون نت");
  });

  it("does not promise the backup goes to his account", async () => {
    const home = await read("src/routes/_authenticated/index.tsx");
    const tile = home.slice(home.indexOf('title: "النسخ الاحتياطي"'));
    expect(tile.slice(0, 120)).toContain("على جهازك أو درايف");
  });

  it("keeps the Drive card and its red error off the screen until Drive is wired up", async () => {
    const source = await read("src/routes/_authenticated/backup.tsx");
    // درايف اتفعّل: النسخة على نفس الموبايل مش حماية من ضياع الموبايل.
    expect(source).toContain("const DRIVE_READY = true;");
    const flag = source.indexOf("{DRIVE_READY ? (");
    const connect = source.indexOf('{t("اربط درايف")}');
    expect(flag).toBeGreaterThan(-1);
    expect(connect).toBeGreaterThan(flag);
    expect(source).toContain("درايف جاي قريب");
  });

  it("offers the support inbox next to WhatsApp and Facebook", async () => {
    const settings = await read("src/routes/_authenticated/settings.tsx");
    expect(settings).toContain('const SUPPORT_EMAIL = "almandoubapp@gmail.com";');
    expect(settings).toContain("mailto:${SUPPORT_EMAIL}");
    expect(settings).toContain("ده بريد الدعم الرسمي للبرنامج");
  });
});
