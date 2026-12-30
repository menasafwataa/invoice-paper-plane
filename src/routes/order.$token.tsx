import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Minus, Plus, ShoppingCart, Search, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { normalizeArabicName } from "@/lib/party-search";
import { latinDigits } from "@/lib/format";
import { Money } from "@/components/app/Money";

/**
 * صفحة الطلب العامة: العميل يفتح لينك الشركة من أي موبايل، من غير حساب ومن غير ما ينزّل البرنامج.
 *
 * الطلب بيروح لجدول الطلبيات في التطبيق. مفيش أي أثر على المخزون ولا على رصيد العميل: المندوب
 * بيسعّر الطلب ويحوّله فاتورة لما يراجعه.
 */
export const Route = createFileRoute("/order/$token")({
  head: () => ({
    meta: [
      { title: "طلب من المندوب" },
      { name: "description", content: "اختار الأصناف وابعت طلبك للمندوب." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PublicOrderPage,
});

type CatalogItem = {
  id: string;
  name: string;
  unit: string | null;
  price: number | null;
  category?: string | null;
};
type Catalog = {
  ok: boolean;
  reason?: string;
  company?: string;
  items?: CatalogItem[];
  currency?: string;
};

type Line = { id: string; name: string; unit: string | null; price: number | null; qty: number };

function PublicOrderPage() {
  const { token } = Route.useParams();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const catalog = useQuery({
    queryKey: ["public_order_catalog", token],
    queryFn: async (): Promise<Catalog> => {
      const { data, error: rpcError } = await supabase.rpc(
        "public_order_catalog" as never,
        { p_token: token } as never,
      );
      if (rpcError) throw rpcError;
      return (data ?? { ok: false }) as unknown as Catalog;
    },
    retry: 1,
  });

  const items = catalog.data?.items ?? [];

  // أقسام الأصناف: أزرار فوق، والعميل بيفلتر بيها. صنف من غير قسم بيظهر في «الكل» بس.
  const cats = useMemo(
    () => Array.from(new Set(items.map((i) => (i.category ?? "").trim()).filter(Boolean))),
    [items],
  );

  // **العميل بيكتب «شاى» والصنف «شاي»**: البحث في الصفحة العامة كان `includes` على الحروف الخام
  // فبيطلعله «مفيش» على صنف موجود (١٨ ديسمبر ٢٠٢٦).
  const shown = useMemo(() => {
    const q = normalizeArabicName(search.trim());
    if (!q) return items;
    return items.filter((i) => normalizeArabicName(i.name).includes(q));
  }, [items, search]);
  const shownCat = useMemo(
    () => (cat ? shown.filter((i) => (i.category ?? "").trim() === cat) : shown),
    [shown, cat],
  );

  const lines: Line[] = useMemo(
    () => items.filter((i) => (qty[i.id] ?? 0) > 0).map((i) => ({ ...i, qty: qty[i.id] ?? 0 })),
    [items, qty],
  );

  const total = lines.reduce((n, l) => n + (Number(l.price) || 0) * l.qty, 0);
  // A dead button tells him nothing: name the one thing still missing, in order.
  const missing = !lines.length
    ? "اختار الأصناف الأول"
    : !name.trim()
      ? "اكتب اسمك"
      : phone.replace(/[^0-9]/g, "").length < 8
        ? "اكتب رقم موبايل صح"
        : "";

  const submit = useMutation({
    mutationFn: async () => {
      const { data, error: rpcError } = await supabase.rpc(
        "public_submit_order" as never,
        {
          p_token: token,
          p_name: name.trim(),
          p_phone: phone.trim(),
          p_note: note.trim(),
          p_items: lines.map((l) => ({
            product_id: l.id,
            product_name: l.name,
            unit: l.unit ?? "",
            qty: l.qty,
          })),
        } as never,
      );
      if (rpcError) throw rpcError;
      return (data ?? {}) as { ok: boolean; number?: string; reason?: string };
    },
    onSuccess: (res) => {
      if (res.ok && res.number) {
        setSent(res.number);
        setError(null);
      } else {
        setError(
          res.reason === "name"
            ? "اكتب اسمك"
            : res.reason === "limit"
              ? "الطلبات النهاردة وصلت الحد — جرّب بكرة أو كلمنا"
              : "مقدرناش نستلم الطلب — جرّب تاني",
        );
      }
    },
    onError: () => setError("مفيش نت أو حصلت مشكلة — جرّب تاني"),
  });

  if (catalog.isLoading) {
    return <Center>{t("لحظة…")}</Center>;
  }
  if (catalog.isError || !catalog.data?.ok) {
    return <Center>{t("اللينك مش صحيح أو الشركة مش متاحة.")}</Center>;
  }

  if (sent) {
    return (
      <Center>
        <div className="space-y-3 text-center">
          <div className="mx-auto grid size-14 place-items-center rounded-full bg-success/15 text-success">
            <Send className="size-7" />
          </div>
          <p className="text-lg font-bold">{t("وصل طلبك")}</p>
          <p className="text-sm text-muted-foreground">
            {t("رقم الطلب {n}. المندوب هيراجعه ويبعتلك.", { n: String(sent) })}
          </p>
          <Button
            variant="outline"
            onClick={() => {
              setSent(null);
              setQty({});
              setNote("");
            }}
          >
            {t("طلب تاني")}
          </Button>
        </div>
      </Center>
    );
  }

  return (
    <div className="min-h-dvh bg-background pb-32">
      <header className="sticky top-0 z-10 border-b border-border bg-card px-4 py-3 shadow-card">
        <p className="text-xs text-muted-foreground">{t("طلب من")}</p>
        <h1 className="text-lg font-extrabold">{catalog.data.company || "المندوب"}</h1>
      </header>

      <div className="space-y-3 p-4">
        <div className="space-y-2 rounded-xl border border-border bg-card p-3 shadow-card">
          <div>
            <Label htmlFor="po-name" className="text-xs font-bold">
              {t("اسمك *")}
            </Label>
            <Input
              id="po-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="اسم المحل أو الشخص"
            />
          </div>
          <div>
            <Label htmlFor="po-phone" className="text-xs font-bold">
              {t("رقم الموبايل *")}
            </Label>
            <Input
              id="po-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="tel"
              dir="ltr"
              placeholder="01xxxxxxxxx"
            />
          </div>
          <div>
            <Label htmlFor="po-note" className="text-xs font-bold">
              {t("ملاحظات")}
            </Label>
            <Textarea
              id="po-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="أي حاجة تحب تقولها للمندوب"
              rows={2}
            />
          </div>
        </div>
        {cats.length > 0 && (
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            <Button
              size="sm"
              variant={cat ? "outline" : "default"}
              className="shrink-0 rounded-full"
              onClick={() => setCat("")}
            >
              {t("الكل")}
            </Button>
            {cats.map((c) => (
              <Button
                key={c}
                size="sm"
                variant={cat === c ? "default" : "outline"}
                className="shrink-0 rounded-full"
                onClick={() => setCat(c)}
              >
                {c}
              </Button>
            ))}
          </div>
        )}
        <div className="relative">
          <Search className="pointer-events-none absolute inset-y-0 end-3 my-auto size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="دوّر على صنف"
            className="pe-9"
          />
        </div>

        {items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {t("الشركة لسه مضافتش أصناف.")}
          </p>
        ) : (
          <ul className="space-y-2">
            {shownCat.map((i) => {
              const q = qty[i.id] ?? 0;
              return (
                <li
                  key={i.id}
                  className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-card"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">{latinDigits(i.name)}</p>
                    {/* الصفحة العامة من غير أسعار: الاسم والوحدة بس. السعر بيظهر لو الشركة فعّلت عرض الأسعار. */}
                    {i.unit || Number(i.price) > 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {i.unit ? i.unit : ""}
                        {i.unit && Number(i.price) > 0 ? " · " : ""}
                        {Number(i.price) > 0 ? (
                          <Money
                            value={Number(i.price)}
                            settings={{ currency: catalog.data?.currency ?? null }}
                          />
                        ) : (
                          ""
                        )}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="icon"
                      variant="outline"
                      className="size-8 rounded-lg"
                      aria-label="أقل"
                      onClick={() =>
                        setQty((m) => ({ ...m, [i.id]: Math.max(0, (m[i.id] ?? 0) - 1) }))
                      }
                    >
                      <Minus className="size-4" />
                    </Button>
                    <Input
                      value={q ? String(q) : ""}
                      onChange={(e) => {
                        const n = Number(e.target.value.replace(/[^\d]/g, "")) || 0;
                        setQty((m) => ({ ...m, [i.id]: Math.min(100000, n) }));
                      }}
                      inputMode="numeric"
                      className="h-8 w-12 px-1 text-center"
                      aria-label={t("كمية {name}", { name: i.name })}
                    />
                    <Button
                      size="icon"
                      variant="outline"
                      className="size-8 rounded-lg"
                      aria-label="أكتر"
                      onClick={() =>
                        setQty((m) => ({ ...m, [i.id]: Math.min(100000, (m[i.id] ?? 0) + 1) }))
                      }
                    >
                      <Plus className="size-4" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-card p-3 shadow-card">
        {error ? (
          <p className="mb-2 text-center text-xs font-bold text-destructive-deep">{error}</p>
        ) : null}
        <div className="mb-2 flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {lines.length ? t("{n} صنف", { n: String(lines.length) }) : t("لسه مختارتش أصناف")}
          </span>
          {total > 0 ? (
            <span className="font-bold">
              <Money value={total} settings={{ currency: catalog.data?.currency ?? null }} />
            </span>
          ) : null}
        </div>
        <p className="mb-2 text-center text-xs text-muted-foreground">
          {t("الأسعار هتتأكد مع المندوب")}
        </p>
        <Button
          className="w-full"
          disabled={!!missing || submit.isPending}
          onClick={() => submit.mutate()}
        >
          <ShoppingCart className="size-4" /> {submit.isPending ? "بنبعت…" : "ابعت الطلب"}
        </Button>
        {missing ? (
          <p className="mt-1.5 text-center text-xs text-muted-foreground">{missing}</p>
        ) : null}
      </div>
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-background p-6 text-center text-sm">
      {children}
    </div>
  );
}
