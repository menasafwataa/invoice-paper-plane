import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { NeedsConnectionError } from "@/lib/offline-errors";
import { routeTree } from "./routeTree.gen";
import { watchNavigation } from "./lib/nav-timing";
import { installLocalOnlyNetworkGuard } from "./lib/local-only";

// الوضع المحلي = صفر نداءات سيرفر: الحارس بيتركب قبل أي شاشة.
installLocalOnlyNetworkGuard();

export const getRouter = () => {
  // One client per request: a module-level QueryClient leaks cached data between SSR requests.
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        /**
         * **التفريغ السريع اترجع** (٢٢ ديسمبر ٢٠٢٦): جرّبت `gcTime` ٩٠ ثانية بدل ٥ دقايق عشان
         * القايمة الكبيرة تتشال من الرام بسرعة. **رجعتها**: بعد ما الذاكرة نزلت من ٤٩٧ لـ٩٫٥ ميجا
         * مبقاش فيه داعي، وفيه خطر حقيقي — القايمة اللي اتشالت لازم تتحوّل من نص كبير في التخزين
         * لكائنات تاني أول ما شاشة تفتح، وده بالظبط نوع الشغل اللي بيعمل التعليق. الافتراضي أرحم.
         *
         * **اتشغّل تاني ٣٠ ديسمبر ٢٠٢٦** (مينا: «تجميد أثناء التنقل بين الشاشات»): قياس المراجع على
         * جهازه: القمة ٦٨٩٫٦ ميجا، والتقارير لوحدها +١٩٧٫٩ ميجا، والفواتير +٦٠٫٧، والحسابات +٤٩،
         * والمخزون +٣٨٫٨. الرقم ده أكبر من إننا نسيب نسخة كل شاشة في الرام ٥ دقايق. القرار: ٣٠
         * ثانية — والرجوع لشاشة يعيد القراءة من قاعدة الجهاز، وده مقبول ومتوقع ومش عيب.
         * ومعاه `releaseHeavyQueries` (lib/heavy-cache.ts) بيشيل النتائج التقيلة أول ما مفيش شاشة
         * مفتوحة بتستخدمها.
         */
        gcTime: 30_000,
        // Run the query function even with no connection: it answers from the saved copy instead of waiting forever.
        networkMode: "offlineFirst",
        // A screen that answered from the device, or said it needs the connection, is not a
        // failure worth retrying: retrying it just adds seconds of spinner to every offline open.
        retry: (count, error) =>
          error instanceof NeedsConnectionError ? false : typeof navigator !== "undefined" && !navigator.onLine ? false : count < 2,
      },
    },
  });

  /**
   * **المسار الأساسي بيتقرا من البناء** (٢٣ ديسمبر ٢٠٢٦).
   *
   * الراوتر مالوش `basepath`، فأي لينك مباشر لشاشة (`/invoice/<id>`) كان بيفتح شاشة البداية بدل
   * الشاشة المطلوبة — على أي استضافة تحت مجلد (معاينة على GitHub Pages مثلًا). في الإنتاج
   * `BASE_URL` = `/` فمفيش أي فرق في السلوك؛ في المعاينة = `/Almandoub-app/` فاللينك يشتغل.
   *
   * بنشيل الـslash الأخير لأن الراوتر بيقبله من غير، و`/` نفسها معناها «مفيش base».
   */
  const envBase = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
  const basepath = envBase.replace(/\/+$/, "");

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    ...(basepath ? { basepath } : {}),
    // Lets Query own freshness; set caching defaults on the QueryClient, not the router.
    defaultPreloadStaleTime: 0,
    /**
     * **مفيش شاشة انتظار بين التنقلات** (٢٠ ديسمبر ٢٠٢٦، مينا: «البيانات لسه بتنزل دي مش عايزين
     * اي حاجه تبان منها خالص»). كانت شاشة تنزيل مشتركة بتقف مكان الشاشة الجديدة لحد ما كل حاجة
     * تنزل، فالتنقل في الأوفلاين كان بيقف على شاشة تنزيل. دلوقتي الشاشة بتترسم من المحلي، والناقص
     * بيتعرض جواها على إنه ناقص.
     */
    defaultPendingMs: 150,
  });

  // عدّاد التنقل: رقم مينا على موبايله هو اللي يهم، مش قياسنا على متصفح. تكلفته نداءين وقت لكل تنقل.
  watchNavigation(router);

  return router;
};
