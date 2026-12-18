import { Link } from "@tanstack/react-router";
import { FileSpreadsheet, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { downloadXlsx } from "@/lib/xlsx";
import { featureUnlocked } from "@/lib/license";
import { t } from "@/lib/i18n";

/**
 * زرار تصدير Excel: بيطلّع اللي معروض على الشاشة بعد الفلاتر، ملف `.xlsx` حقيقي.
 *
 * التصدير ميزة مدفوعة (قرار مينا، ١٧ ديسمبر ٢٠٢٦). الزرار ظاهر في كل شاشة، وللمجاني بيبقى بقفل
 * ولينك التفعيل — زي باقي المدفوع. الطباعة وPDF مفتوحين للمجاني زي ما هم، مش هنا.
 */
export function ExportXlsx({
  filename,
  sheetName,
  rows,
  size = "icon",
  variant = "outline",
  label,
}: {
  filename: string;
  sheetName?: string;
  /** بتتبني وقت الضغط، عشان الملف يطلع نفس اللي على الشاشة دلوقتي مش نسخة قديمة. */
  rows: () => Array<Array<string | number | null | undefined>>;
  size?: "icon" | "sm" | "default";
  variant?: "outline" | "ghost" | "secondary";
  label?: string;
}) {
  if (!featureUnlocked("advancedReports")) {
    return (
      <Button asChild variant={variant} size={size} aria-label={t("تصدير Excel — بيتفتح بالتفعيل")} title={t("تصدير Excel — بيتفتح بالتفعيل")}>
        <Link to="/settings" search={{ sec: "general" }}>
          <Lock className="size-4" />
          {label ? <span className="ms-1">{t(label)}</span> : null}
        </Link>
      </Button>
    );
  }
  return (
    <Button
      variant={variant}
      size={size}
      aria-label={t("تصدير Excel")}
      title={t("تصدير Excel")}
      onClick={() => void downloadXlsx(filename, rows(), sheetName)}
    >
      <FileSpreadsheet className="size-4" />
      {label ? <span className="ms-1">{t(label)}</span> : null}
    </Button>
  );
}

/**
 * زرار تصدير جاهز لشاشة عندها دالة تصدير بتحسب صفوفها بنفسها: نفس الزرار، ونفس القفل.
 *
 * الشاشات القديمة بتعمل التصدير في دالة جوه الشاشة (`csv`, `exportCsv`, `csvList`). بدل ما كل واحدة
 * تتعاد كتابتها، الزرار ده بيلفّ الدالة الموجودة: للمدفوع بينفّذها، وللمجاني بيبقى قفل + لينك تفعيل —
 * فالزرار ظاهر في كل الأحوال، زي قرار مينا إن مفيش ميزة مدفوعة مخفية.
 */
export function ExportButton({
  onExport,
  disabled,
  size = "icon",
  variant = "outline",
  className,
  children,
}: {
  onExport: () => void;
  disabled?: boolean;
  size?: "icon" | "sm" | "default";
  variant?: "outline" | "ghost" | "secondary";
  className?: string;
  children: React.ReactNode;
}) {
  if (!featureUnlocked("advancedReports")) {
    return (
      <Button
        asChild
        size={size}
        variant={variant}
        className={className}
        aria-label={t("تصدير Excel — بيتفتح بالتفعيل")}
        title={t("تصدير Excel — بيتفتح بالتفعيل")}
      >
        <Link to="/settings" search={{ sec: "general" }}>
          <Lock className="size-5" />
        </Link>
      </Button>
    );
  }
  return (
    <Button size={size} variant={variant} className={className} aria-label={t("تصدير Excel")} onClick={onExport} disabled={disabled}>
      {children}
    </Button>
  );
}
