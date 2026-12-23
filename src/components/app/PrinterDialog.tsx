import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bluetooth, Cable, Network, Printer as PrinterIcon, RefreshCw, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/lib/i18n";
import { getPaper, setPaper } from "@/lib/print-settings";
import { printTestReceipt } from "@/lib/print-doc";
import {
  askUsbPermission,
  bluetoothPrinters,
  forgetPrinterConfig,
  printerLabel,
  printerMessage,
  printerNativeSupported,
  rememberPrinter,
  savedPrinterConfig,
  usbPrinters,
  type BtDevice,
  type SavedPrinter,
  type UsbDevice,
  type WidthMm,
} from "@/lib/receipt-printer";

type Kind = "bt" | "lan" | "usb";

const KINDS: Array<{ key: Kind; label: string; icon: typeof Bluetooth; hint: string }> = [
  { key: "bt", label: "بلوتوث", icon: Bluetooth, hint: "طابعة إيصالات بلوتوث (Xprinter وأمثالها)" },
  { key: "lan", label: "شبكة", icon: Network, hint: "طابعة على نفس الواي فاي، بالـ IP" },
  { key: "usb", label: "USB", icon: Cable, hint: "طابعة موصولة بالهاتف بكابل OTG" },
];

/**
 * One screen for the receipt printer: how it is connected, which one it is, a test page, and then
 * it is remembered. Printing itself goes through the app on all three connections, so this is the
 * only place he has to come back to when he changes printer.
 */
export function PrinterDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (printer: SavedPrinter | null) => void;
}) {
  const native = printerNativeSupported();
  const [kind, setKind] = useState<Kind>("bt");
  const [width, setWidth] = useState<WidthMm>(80);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("9100");
  const [deviceId, setDeviceId] = useState<number | null>(null);
  const [btDevices, setBtDevices] = useState<BtDevice[]>([]);
  const [usbDevices, setUsbDevices] = useState<UsbDevice[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(null);
    setBtDevices([]);
    setUsbDevices([]);
    const saved = savedPrinterConfig();
    if (saved) {
      setKind(saved.kind);
      setWidth(saved.widthMm);
      setName(saved.name);
      if (saved.kind === "bt") setAddress(saved.address);
      if (saved.kind === "lan") {
        setHost(saved.host);
        setPort(String(saved.port));
      }
      if (saved.kind === "usb") setDeviceId(saved.deviceId);
    } else {
      setAddress("");
      setHost("");
      setPort("9100");
      setDeviceId(null);
      setName("");
      setWidth(getPaper() === "thermal58" ? 58 : 80);
    }
  }, [open]);

  /** What the screen currently points at, before it is saved. */
  const draft = (): SavedPrinter | null => {
    if (kind === "bt") {
      if (!address) return null;
      const found = btDevices.find((d) => d.address === address);
      return { kind: "bt", address, name: name || found?.name || "", widthMm: width };
    }
    if (kind === "lan") {
      const clean = host.trim();
      if (!clean) return null;
      return { kind: "lan", host: clean, port: Number(port) || 9100, name: name || clean, widthMm: width };
    }
    if (deviceId === null) return null;
    const found = usbDevices.find((d) => d.deviceId === deviceId);
    // الهوية الثابتة للطابعة: deviceId بيتغير مع كل توصيلة.
    return {
      kind: "usb",
      deviceId,
      name: name || found?.name || "",
      widthMm: width,
      ...(found?.vendorId !== undefined ? { vendorId: found.vendorId } : {}),
      ...(found?.productId !== undefined ? { productId: found.productId } : {}),
    };
  };

  const findBluetooth = async () => {
    setBusy("bt");
    setError(null);
    try {
      const list = await bluetoothPrinters();
      setBtDevices(list);
      if (!list.length) setError(t("مفيش طابعات بلوتوث مقترنة بالموبايل. اقرنها أول من إعدادات البلوتوث في الموبايل."));
      else if (list.length === 1 && !address) setAddress(list[0]!.address);
    } catch (e) {
      setError(printerMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const findUsb = async () => {
    setBusy("usb");
    setError(null);
    try {
      const list = await usbPrinters();
      setUsbDevices(list);
      if (!list.length) setError(t("مفيش طابعة USB موصولة. وصّل الكابل وجرب تاني."));
    } catch (e) {
      setError(printerMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const pickUsb = async (device: UsbDevice) => {
    setDeviceId(device.deviceId);
    setError(null);
    try {
      const granted = await askUsbPermission(device.deviceId);
      if (!granted) setError(t("لازم توافق على إذن الطابعة عشان البرنامج يكتب عليها."));
    } catch (e) {
      setError(printerMessage(e));
    }
  };

  const test = async () => {
    const printer = draft();
    if (!printer) {
      setError(t("اختار الطابعة الأول."));
      return;
    }
    setBusy("test");
    setError(null);
    try {
      await printTestReceipt(printer);
      toast.success(t("اتبعتت الورقة التجريبية"));
    } catch (e) {
      setError(printerMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    const printer = draft();
    if (!printer) {
      setError(t("اختار الطابعة الأول."));
      return;
    }
    rememberPrinter(printer);
    setPaper(printer.widthMm === 58 ? "thermal58" : "thermal80");
    onSaved(printer);
    toast.success(t("اتحفظت الطابعة"));
    onOpenChange(false);
  };

  const forget = () => {
    forgetPrinterConfig();
    onSaved(null);
    setAddress("");
    setHost("");
    setPort("9100");
    setDeviceId(null);
    setName("");
    toast.success(t("اتنسيت الطابعة"));
    onOpenChange(false);
  };

  const current = savedPrinterConfig();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PrinterIcon className="size-5" /> {t("طابعة الإيصالات")}
          </DialogTitle>
          <DialogDescription>
            {t("اختار الطابعة مرة واحدة، والبرنامج يطبع عليها الإيصالات على طول.")}
          </DialogDescription>
        </DialogHeader>

        {!native && (
          <p className="rounded-lg border border-border bg-muted p-2 text-xs text-muted-foreground">
            {t("الربط المباشر بالطابعة شغال في نسخة الأندرويد المثبتة. في المتصفح الطباعة بتخرج من نافذة الطباعة أو RawBT.")}
          </p>
        )}

        <div>
          <Label className="text-xs font-bold">{t("طريقة التوصيل")}</Label>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {KINDS.map((k) => {
              const Icon = k.icon;
              return (
                <Button
                  key={k.key}
                  variant={kind === k.key ? "default" : "outline"}
                  className="h-auto min-h-14 flex-col gap-1 px-1 text-xs"
                  onClick={() => { setKind(k.key); setError(null); }}
                >
                  <Icon className="size-4" />
                  {t(k.label)}
                </Button>
              );
            })}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t(KINDS.find((k) => k.key === kind)?.hint ?? "")}</p>
        </div>

        {kind === "bt" && (
          <div className="rounded-lg border border-border p-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold">{t("الطابعات المقترنة")}</p>
              <Button variant="outline" size="sm" disabled={!native || busy === "bt"} onClick={() => void findBluetooth()}>
                <RefreshCw className={busy === "bt" ? "size-4 animate-spin" : "size-4"} /> {t("بحث")}
              </Button>
            </div>
            {btDevices.length > 0 && (
              <div className="mt-2 space-y-1">
                {btDevices.map((d) => (
                  <button
                    key={d.address}
                    type="button"
                    onClick={() => { setAddress(d.address); setName(d.name); setError(null); }}
                    className={`w-full rounded-md border px-2 py-2 text-start text-xs ${address === d.address ? "border-primary bg-primary/10 font-bold" : "border-border"}`}
                  >
                    <span className="block">{d.name || t("بدون اسم")}</span>
                    <span className="block text-muted-foreground" dir="ltr">{d.address}</span>
                  </button>
                ))}
              </div>
            )}
            {!btDevices.length && address && (
              <p className="mt-2 text-xs text-muted-foreground">{t("المحفوظ:")} <span dir="ltr">{name || address}</span></p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {t("الطابعة لازم تكون مقترنة من إعدادات البلوتوث في الموبايل الأول، وشغالة.")}
            </p>
          </div>
        )}

        {kind === "lan" && (
          <div className="rounded-lg border border-border p-2">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <Label htmlFor="printer-host" className="text-xs">{t("عنوان الطابعة (IP)")}</Label>
                <Input id="printer-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.50" inputMode="decimal" dir="ltr" />
              </div>
              <div>
                <Label htmlFor="printer-port" className="text-xs">{t("البورت")}</Label>
                <Input id="printer-port" value={port} onChange={(e) => setPort(e.target.value)} placeholder="9100" inputMode="numeric" dir="ltr" />
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {t("الموبايل لازم يكون على نفس شبكة الطابعة. البورت الغالب 9100.")}
            </p>
          </div>
        )}

        {kind === "usb" && (
          <div className="rounded-lg border border-border p-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold">{t("طابعات USB")}</p>
              <Button variant="outline" size="sm" disabled={!native || busy === "usb"} onClick={() => void findUsb()}>
                <RefreshCw className={busy === "usb" ? "size-4 animate-spin" : "size-4"} /> {t("تحديث")}
              </Button>
            </div>
            {usbDevices.length > 0 && (
              <div className="mt-2 space-y-1">
                {usbDevices.map((d) => (
                  <button
                    key={d.deviceId}
                    type="button"
                    onClick={() => void pickUsb(d)}
                    className={`w-full rounded-md border px-2 py-2 text-start text-xs ${deviceId === d.deviceId ? "border-primary bg-primary/10 font-bold" : "border-border"}`}
                  >
                    <span className="block">{d.name || `USB ${d.deviceId}`}</span>
                    <span className="block text-muted-foreground">VID {d.vendorId} · PID {d.productId}</span>
                  </button>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {t("وصّل الطابعة بكابل OTG، ووافق على إذن الوصول لما يطلبه الموبايل.")}
            </p>
          </div>
        )}

        <div>
          <Label className="text-xs font-bold">{t("عرض الورق")}</Label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {([58, 80] as WidthMm[]).map((w) => (
              <Button key={w} variant={width === w ? "default" : "outline"} className="h-9 text-xs" onClick={() => setWidth(w)}>
                {w} {t("مم")}
              </Button>
            ))}
          </div>
        </div>

        {error && <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive-deep">{error}</p>}

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" disabled={!native || busy === "test"} onClick={() => void test()}>
            {busy === "test" ? <RefreshCw className="size-4 animate-spin" /> : <PrinterIcon className="size-4" />} {t("طباعة تجريبية")}
          </Button>
          <Button onClick={save}>{t("حفظ الطابعة")}</Button>
        </div>
        {current && (
          <Button variant="ghost" className="text-destructive-deep" onClick={forget}>
            <Trash2 className="size-4" /> {t("نسيان الطابعة")} ({printerLabel(current)})
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
