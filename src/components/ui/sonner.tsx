import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      /**
       * **التوست فوق كل حاجة** (٢٣ ديسمبر ٢٠٢٦): نافذة الدفع `z-50` والتوست كان بيتقص تحتها،
       * فرسالة «ضيف صنف واحد على الأقل» كانت بتظهر ورا النافذة. التوست إشعار نظام لازم يبان
       * مهما كان مفتوح — الرقم فوق أي نافذة أو شيت في البرنامج.
       */
      /**
       * **التوست فوق الشريط السفلي، مش فوقه ولا فوق الزرار** (٢٣ ديسمبر ٢٠٢٦، مينا: «الرسالة بتغطي
       * صندوق الإجمالي وزرار حفظ»). المكان الافتراضي (تحت) كان بيقع على شريط الإجمالي والحفظ،
       * والمكان التاني (فوق) بيقع على الهيدر وزرار الرجوع. الحل: تحت في النص مع `offset` بقدر
       * الشريط الثابت، فالإشعار يبان كامل ومفيش زرار أو حقل بيتغطى.
       */
      position="bottom-center"
      offset={96}
      className="toaster group !z-[9999]"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
          description: "group-[.toast]:text-muted-foreground",
          actionButton: "group-[.toast]:bg-primary-fill group-[.toast]:text-primary-foreground",
          cancelButton: "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
