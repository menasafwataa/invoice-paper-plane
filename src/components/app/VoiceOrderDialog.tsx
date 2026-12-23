import { useState } from "react";
import { Mic, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LockedFeature } from "@/components/app/LockedFeature";
import { t } from "@/lib/i18n";
import { featureUnlocked } from "@/lib/license";
import { parseVoiceOrder, type VoiceOrder } from "@/lib/voice-order";

/**
 * الأمر الصوتي: «فاتورة لأحمد 3 شاي» → فاتورة جاهزة.
 *
 * الصوت نفسه بيجي من مايك الكيبورد (جوجل كيبورد فيه مايك في كل خانة كتابة)، والبرنامج بيقرا الكلام
 * ويطلع منه العميل والأصناف والكميات. قبل ما يحط أي حاجة في الفاتورة بيعرض اللي فهمه، عشان الغلطة
 * تتصحح بالعين قبل ما تتحول لفاتورة.
 */
export function VoiceOrderDialog({
  open,
  onOpenChange,
  parties,
  products,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parties: { id: string; name: string }[];
  products: { id: string; name: string }[];
  onApply: (order: VoiceOrder) => void;
}) {
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<VoiceOrder | null>(null);
  const paid = featureUnlocked("voice");

  const read = () => {
    const order = parseVoiceOrder(text, { parties, products });
    setParsed(order);
  };

  const apply = () => {
    if (!parsed) return;
    onApply(parsed);
    setParsed(null);
    setText("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-[22rem] gap-3 rounded-2xl p-4">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-start text-base font-bold">
            <Mic className="size-5 text-primary" /> {t("الأمر الصوتي")}
          </DialogTitle>
          <DialogDescription className="text-start text-xs leading-relaxed">
            {t(
              "دوس المايك اللي في الكيبورد وقول الطلب: «فاتورة لأحمد 3 شاي». البرنامج يقراه ويجهزه لك.",
            )}
          </DialogDescription>
        </DialogHeader>

        {!paid ? (
          <LockedFeature feature="voice" />
        ) : (
          <>
            <Input
              id="voice-order-text"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setParsed(null);
              }}
              placeholder={t("فاتورة لأحمد 3 شاي")}
              className="text-start"
              autoFocus
            />
            <Button className="w-full" onClick={read} disabled={!text.trim()}>
              {t("اقرا الطلب")}
            </Button>

            {parsed && (
              <div className="space-y-2 rounded-xl border border-border bg-secondary/60 p-3 text-sm">
                <p>
                  <span className="text-muted-foreground">{t("العميل")}: </span>
                  <b>{parsed.customerName ?? t("من غير عميل")}</b>
                  {parsed.payment === "cash" && (
                    <span className="ms-1 text-xs text-muted-foreground">({t("نقدي")})</span>
                  )}
                  {parsed.payment === "credit" && (
                    <span className="ms-1 text-xs text-muted-foreground">({t("آجل")})</span>
                  )}
                </p>
                {parsed.items.length > 0 && (
                  <div>
                    <span className="text-muted-foreground">{t("الأصناف")}: </span>
                    {parsed.items.map((it) => (
                      <p key={it.productId} className="font-semibold">
                        {it.name} × {it.qty}
                      </p>
                    ))}
                  </div>
                )}
                {parsed.unmatched.length > 0 && (
                  <p className="rounded-lg bg-warning/10 p-2 text-xs font-semibold text-warning-deep">
                    {t("مش لاقي الأصناف دي في المخزن: {list}", {
                      list: parsed.unmatched.join("، "),
                    })}
                  </p>
                )}
                {parsed.items.length === 0 && parsed.unmatched.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("مفهمتش صنف ولا عميل. جرّب تقول: فاتورة لأحمد 3 شاي.")}
                  </p>
                )}
                <Button className="w-full" onClick={apply} disabled={parsed.items.length === 0}>
                  <Sparkles className="size-4" /> {t("حطّها في الفاتورة")}
                </Button>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
