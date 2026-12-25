import { mayPush, showsQueueWords } from "@/lib/local-only";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { saveListPriceOnDevice, settingsQuery } from "@/lib/data";
import { Money } from "@/components/app/Money";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Pencil, Plus, Search, Tag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { writeOrQueue } from "@/lib/write-queue";
import { usePriceListPricesWithPending, usePriceListsWithPending } from "@/lib/pending";
import {
  ensureDefaultPriceList,
  priceListPricesQuery,
  priceListsQuery,
  productsQuery,
  savePriceList,
} from "@/lib/data";
import { formatMoney, parseNumber, arabicCount} from "@/lib/format";
import { isStopped, type PriceList } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/lib/i18n";
import { COMPANY_ADMIN, deviceAllows } from "@/lib/role-gate";
import { storedUserId } from "@/lib/auth-session";
import { productsEmptyMessage } from "@/lib/product-search";
import { setDraftPrice, takeDraftPrices } from "@/lib/price-draft";
import { normalizeArabicName } from "@/lib/party-search";
import { errorHint } from "@/lib/errors";
import { useNotLoaded } from "@/lib/offline-status";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";
import { isLocalOnly } from "@/lib/local-only";

export const Route = createFileRoute("/_authenticated/price-lists")({
  head: () => ({
    meta: [
      { title: "قوائم الأسعار — المندوب" },
      { name: "description", content: "قوايم أسعار البيع لكل نوع عميل، وسعر كل صنف في كل قايمة." },
      { property: "og:title", content: "قوائم الأسعار — المندوب" },
      { property: "og:description", content: "سعر كل صنف في كل قايمة أسعار." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([
      qc.ensureQueryData(priceListsQuery()).catch(() => []),
      qc.ensureQueryData(priceListPricesQuery()).catch(() => []),
      qc.ensureQueryData(productsQuery()),
    ]),
  component: PriceListsPage,
});

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * قوائم الأسعار: صلاحية «قوائم الأسعار».
 */
function PriceListsPage() {
  const denied = useDenied("price_lists", "قوائم الأسعار");
  if (denied) return denied;
  return <PriceListsPageBody />;
}

function PriceListsPageBody() {
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const qc = useQueryClient();
  // Including what was typed on the device and not sent yet: the screen never shows a price or a
  // default list it has already replaced.
  const lists = usePriceListsWithPending();
  const prices = usePriceListPricesWithPending();
  const { data: products } = useSuspenseQuery(productsQuery());
  // نفس الحكاية: «مفيش قوايم» وهو شايف قايمة فاضية بيخليه يعمل قائمة جديدة بدل اللي عنده.
  // نفس القاعدة: الهوكس بتتندى دايماً، والجمع بعدها.
  const listsMissingLists = useNotLoaded("price_lists");
  const listsMissingProducts = useNotLoaded("products");
  const listsMissing = listsMissingLists || listsMissingProducts;
  const [openList, setOpenList] = useState<PriceList | null>(null);
  const [editing, setEditing] = useState<PriceList | null>(null);
  const [name, setName] = useState("");
  const [nameOpen, setNameOpen] = useState(false);
  const [toDelete, setToDelete] = useState<PriceList | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  // القايمة الافتراضية بتتعمل من هنا، مش من ملف SQL: الملف بيتشغّل من غير مستخدم مسجّل فمينفعش
  // يعمل صفوف. أول فتحة للشاشة بتنادي الدالة، وبعدها القايمة «تجزئة» موجودة.
  const ensured = useRef(false);
  useEffect(() => {
    if (ensured.current || lists.length > 0) return;
    ensured.current = true;
    void ensureDefaultPriceList()
      .then(() => qc.invalidateQueries({ queryKey: ["price_lists"] }))
      .catch(() => undefined);
  }, [lists, qc]);

  const countOf = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of prices) map.set(p.list_id, (map.get(p.list_id) ?? 0) + 1);
    return map;
  }, [prices]);

  const priceOf = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of prices) map.set(`${p.list_id}:${p.product_id}`, Number(p.price));
    return map;
  }, [prices]);

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["price_lists"] }),
      qc.invalidateQueries({ queryKey: ["price_list_prices"] }),
    ]);
  };

  const startNew = () => {
    setEditing(null);
    setName("");
    setNameOpen(true);
  };

  /**
   * **المندوب مش بيعدّل أسعار الشركة** (RLS: `price_lists` للمالك/المدير من `20261219100000`).
   * الشاشة كانت مفتوحة له: يعمل قايمة → «اتعملت القايمة» → السيرفر يرفض (42501) → رسالة إنجليزية
   * → القايمة تختفي بعد الـrefresh. رسالتين متضادتين على نفس الضغطة (١٨ ديسمبر ٢٠٢٦).
   */
  const canEdit = deviceAllows(storedUserId(), COMPANY_ADMIN);

  const saveName = async () => {
    if (!canEdit) {
      toast.error(t("قوائم الأسعار للمالك أو المدير بس"));
      return;
    }
    if (!name.trim()) {
      toast.error(t("اكتب اسم القايمة"));
      return;
    }
    setBusy(true);
    try {
      const how = await writeOrQueue({ op: "price_list", args: { name, ...(editing?.id ? { id: editing.id } : {}) } });
      await refresh();
      setNameOpen(false);
      // **«اتعملت» بتتقال لما القايمة تبان في الشاشة** (٢٣ ديسمبر ٢٠٢٦، ٢٨١): الرسالة كانت بتوعد
      // بنجاح ما بيظهرش. لو الحفظ على الجهاز بس، الكلام بيقول كده بالظبط.
      if (how === "queued") toast.success(editing ? t("اتحفظ الاسم على الجهاز") : t("اتحفظت القايمة على الجهاز"));
      else toast.success(editing ? t("اتعدل الاسم") : t("اتعملت القايمة"));
    } catch (error) {
      toast.error(
        errorHint(error) || t("مقدرتش أحفظ القايمة"),
      );
    } finally {
      setBusy(false);
    }
  };

  const makeDefault = async (list: PriceList) => {
    setBusy(true);
    try {
      const how = await writeOrQueue({ op: "price_list_default", args: { id: list.id } });
      toast.success(
        how === "queued"
          ? showsQueueWords()
            ? t("«{n}» بقت الافتراضية على الموبايل — هتتبعت لوحدها", { n: list.name })
            : t("«{n}» بقت الافتراضية على الجهاز", { n: list.name })
          : t("«{n}» بقت القايمة الافتراضية", { n: list.name }),
      );
    } catch (error) {
      toast.error(
        errorHint(error) || t("مقدرتش أظبط الافتراضية"),
      );
    } finally {
      setBusy(false);
    }
  };

  const remove = async (list: PriceList) => {
    setBusy(true);
    try {
      // The list leaves the screen now; the server hears about it in the background.
      const how = await writeOrQueue({ op: "price_list_delete", args: { id: list.id } });
      await refresh();
      toast.success(how === "queued" ? t("اتحذفت من الموبايل — هتتشال من السيرفر لوحدها") : t("اتحذفت القايمة"));
    } catch (error) {
      toast.error(
        errorHint(error) || t("مقدرتش أحذف القايمة"),
      );
    } finally {
      setBusy(false);
    }
  };

  /**
   * **الكتابة في خانة السعر بتتحفظ عند قفل اللوحة كمان** (٢٥ ديسمبر ٢٠٢٦، vc278): الحفظ كان على
   * `blur` بس، وقفل اللوحة بيشيل الخانة من الشجرة من غير `blur` — الرقم يضيع والقايمة تفضل «مفيش
   * أصناف مسعّرة».
   */
  const draftPrices = useRef(new Map<string, string>());
  const flushDraftPrices = () => {
    for (const p of takeDraftPrices(draftPrices.current)) void setPrice(p.listId, p.productId, p.value);
  };
  useEffect(() => () => flushDraftPrices(), []);
  // قفل اللوحة بيشيل الخانات من الشجرة — المسودة بتتفضّى هنا، مش بس عند `blur`.
  useEffect(() => {
    if (!openList) flushDraftPrices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openList]);
  const setPrice = async (listId: string, productId: string, value: string) => {
    // Arabic digits and «١٢٫٥» read the way they do everywhere else: Number() turned them into NaN
    // (nothing saved, no word said) and read a comma decimal «12,5» as 125.
    const price = parseNumber(value);
    if (!/[0-9٠-٩۰-۹]/.test(value) || !Number.isFinite(price) || price < 0) {
      toast.error(t("السعر مش مفهوم — اكتب رقم صحيح"));
      return;
    }
    try {
      // On the device first: a price typed in a shop must not wait on the signal.
      await writeOrQueue({ op: "list_price", args: { listId, productId, price } });
      // **وصف حقيقي على الجهاز كمان** (٢٥ ديسمبر ٢٠٢٦، vc278): الطابور لوحده معناه إن الشاشة
      // تقول «مفيش أصناف مسعّرة» والنسخة الاحتياطية تصدّر الجدول فاضي.
      if (!mayPush()) await saveListPriceOnDevice(listId, productId, price);
      await refresh();
    } catch (error) {
      toast.error(errorHint(error) || t("مقدرتش أحفظ السعر"));
    }
  };

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? products.filter((p) => !isStopped(p) && normalizeArabicName(`${p.name} ${p.code ?? ""}`).includes(normalizeArabicName(q)))
      : products;
    return list.slice(0, 200);
  }, [products, search]);

  return (
    <div>
      <PageHeader
        title={t("قوائم الأسعار")}
        back
        actions={
          canEdit ? (
            <Button size="sm" onClick={startNew}>
              <Plus className="size-4" /> {t("قائمة جديدة")}
            </Button>
          ) : null
        }
      />

      <p className="mb-3 rounded-xl bg-secondary p-3 text-xs leading-relaxed text-muted-foreground">
        {t(
          "كل عميل بيتحدد له قايمة من شاشة العملاء. سعر القايمة هو اللي بيظهر في الفاتورة، وجنبه آخر سعر باع بيه للعميل ده تقدر تدوس عليه.",
        )}
      </p>

      {listsMissing && !isLocalOnly() && (
        <p className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("قوائم الأسعار لسه ما نزلتش على الجهاز — القايمة تحت ناقصة، متسجّلش من الأول.")}
        </p>
      )}

      {lists.length === 0 &&
        (listsMissing ? (
          // «مفيش قوايم» كانت كذبة لما القوايم مش نازلة: اللافتة فوق بتقول ناقصة والسطر تحت بيدعوه
          // يعمل قائمة جديدة — والنتيجة قايمة مكررة (١٩ ديسمبر ٢٠٢٦).
          <NotLoadedState what={t("قوائم الأسعار")} queryKey={["price_lists"]} />
        ) : (
          /* ٢٧٦ (٢٣ ديسمبر ٢٠٢٦): الشاشة كانت بتقول «اعمل قايمة» ومفيش زرار — والحالة الفاضية
             ما كانتش بتقول مين اللي يقدر يعملها. دلوقتي الزر جوّه الحالة، ولو الدور مش مسموح
             السطر بيقول السبب بدل ما يفضل فاضي. */
          <div className="space-y-2">
            <EmptyState>{t("مفيش قوايم. اعمل قايمة «تجزئة» وابدأ تحط الأسعار.")}</EmptyState>
            {canEdit ? (
              <Button className="w-full" onClick={startNew}>
                <Plus className="size-4" /> {t("اعمل أول قايمة")}
              </Button>
            ) : (
              <p className="rounded-xl border border-border bg-card p-3 text-xs font-semibold text-muted-foreground">
                {t("قوايم الأسعار بتتعمل من صاحب الحساب أو المدير — حسابك بيستخدم القوايم اللي بتتحدد له.")}
              </p>
            )}
          </div>
        ))}

      <div className="space-y-2">
        {lists.map((list) => (
          <div key={list.id} className="rounded-xl border border-border bg-card p-3 shadow-card">
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                className="min-w-0 flex-1 text-start"
                onClick={() => {
                  setOpenList(list);
                  setSearch("");
                }}
              >
                <p className="flex items-center gap-1.5 text-sm font-bold">
                  {list.name}
                  {list.is_default && (
                    <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                      {t("الافتراضية")}
                    </span>
                  )}
                </p>
                {/* **صفر مش عدّاد** (٢٣ ديسمبر ٢٠٢٦): «0 صنف بسعر في القايمة» كانت بتتقري كأن
                    القايمة فيها صنف. الصفر ليه جملة بتقول إن مفيش حاجة مسعّرة. */}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {(countOf.get(list.id) ?? 0) === 0
                    ? t("مفيش أصناف مسعّرة في القايمة")
                    : t("{n} صنف بسعر في القايمة", { n: arabicCount(countOf.get(list.id) ?? 0, "صنف", "صنفين", "أصناف") })}
                </p>
              </button>
              <div className="flex shrink-0 gap-1">
                {!list.is_default && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("خليها الافتراضية")}
                    disabled={busy}
                    onClick={() => void makeDefault(list)}
                  >
                    <Check className="size-4" />
                  </Button>
                )}
                {canEdit && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("تعديل الاسم")}
                    onClick={() => {
                      setEditing(list);
                      setName(list.name);
                      setNameOpen(true);
                    }}
                  >
                    <Pencil className="size-4" />
                  </Button>
                )}
                {canEdit && !list.is_default && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-destructive-deep"
                    aria-label={t("حذف")}
                    onClick={() => setToDelete(list)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground shadow-card">
        <p className="flex items-center gap-1.5 font-bold text-foreground">
          <Tag className="size-4" /> {t("إزاي تظبط أسعار القايمة")}
        </p>
        <p className="mt-1">
          {t("دوس على القايمة، واكتب سعر كل صنف. الصنف اللي تسيبه فاضي بياخد سعر بيعه العادي.")}
        </p>
      </div>

      {/* Prices of one list */}
      <Dialog open={!!openList} onOpenChange={(o) => !o && setOpenList(null)}>
        <DialogContent className="max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("أسعار: {n}", { n: openList?.name ?? "" })}</DialogTitle>
          </DialogHeader>
          <div className="relative">
            <Search className="absolute start-2 top-2.5 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("دور على صنف")}
              className="ps-8"
            />
          </div>
          <div className="space-y-2">
            {shown.map((p) => {
              const current = openList ? priceOf.get(`${openList.id}:${p.id}`) : undefined;
              return (
                <div
                  key={p.id}
                  className="flex items-center gap-2 rounded-lg border border-border p-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{p.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {t("سعر البيع")}: <Money value={Number(p.sale_price) || 0} settings={settings} />
                    </p>
                  </div>
                  <Input
                    key={`${p.id}-${current ?? "none"}`}
                    defaultValue={current === undefined ? "" : String(current)}
                    onChange={(e) => {
                      if (openList) setDraftPrice(draftPrices.current, openList.id, p.id, e.target.value.trim());
                    }}
                    onBlur={(e) => {
                      if (!openList) return;
                      const next = e.target.value.trim();
                      draftPrices.current.delete(`${openList.id}:${p.id}`);
                      if (next === "" && current === undefined) return;
                      void setPrice(openList.id, p.id, next === "" ? "0" : next);
                    }}
                    inputMode="decimal"
                    dir="ltr"
                    className="h-9 w-24"
                    placeholder={String(Number(p.sale_price) || 0)}
                  />
                </div>
              );
            })}
            {shown.length === 0 && (
              // **«مفيش صنف بالاسم ده» مش بتتقال قبل ما يكتب** (٢٥ ديسمبر ٢٠٢٦، vc275): كانت
              // بتظهر والنافذة فاضية، فتبان كأن البحث رفض صنفًا لم يُكتب بعد.
              <EmptyState>
                {productsEmptyMessage(search).kind === "no-match"
                  ? t("مفيش صنف بالاسم ده.")
                  : t("مفيش أصناف على الجهاز — نزّل البيانات الأول")}
              </EmptyState>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Name dialog */}
      <Dialog open={nameOpen} onOpenChange={setNameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? t("اسم القايمة") : t("قائمة جديدة")}</DialogTitle>
          </DialogHeader>
          <div>
            <Label htmlFor="list-name" className="text-xs font-bold">
              {t("الاسم")}
            </Label>
            <Input
              id="list-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("مثال: جملة، نصف جملة، تجزئة")}
            />
          </div>
          <Button disabled={busy} onClick={() => void saveName()}>
            {t("حفظ")}
          </Button>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("حذف القايمة")}
        description={t("هتتحذف القايمة وأسعارها، والعملاء اللي عليها هيرجعوا للقايمة الافتراضية.")}
        confirmLabel={t("حذف")}
        onConfirm={() => {
          const list = toDelete;
          setToDelete(null);
          if (list) void remove(list);
        }}
      />

      <p className="mt-4 text-center text-xs text-muted-foreground">
        <Link to="/parties" search={{ kind: "customers" }} className="text-primary">
          {t("حدد قايمة كل عميل من شاشة العملاء")}
        </Link>
      </p>
    </div>
  );
}
