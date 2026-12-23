import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // **الأزرار الملوّنة في الداكن** (٢٧٢، ٢٣ ديسمبر ٢٠٢٦): الكتابة البيضا على `--primary` كانت
        // 3.37:1 وعلى `--destructive` 3.88:1 — تحت 4.5:1. الدرجة نفسها بتفضل للنصوص والروابط
        // (`text-primary` على الكارت 5.09:1)، والخلفية الصلبة بس هي اللي بتغمق في الداكن.
        default: "bg-primary text-primary-foreground shadow hover:bg-primary/90 dark:bg-[oklch(0.54_0.1_183)] dark:hover:bg-[oklch(0.5_0.1_183)]",
        destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90 dark:bg-[oklch(0.575_0.19_27)] dark:hover:bg-[oklch(0.53_0.19_27)]",
        outline:
          "border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
        success: "bg-success text-success-foreground shadow-sm hover:bg-success/90 dark:bg-[oklch(0.54_0.14_150)] dark:hover:bg-[oklch(0.5_0.14_150)]",
        whatsapp: "bg-whatsapp text-whatsapp-foreground shadow-sm hover:bg-whatsapp/90",
        info: "bg-info text-info-foreground shadow-sm hover:bg-info/90 dark:bg-[oklch(0.545_0.1_225)] dark:hover:bg-[oklch(0.5_0.1_225)]",
        warning: "bg-warning text-warning-foreground shadow-sm hover:bg-warning/90 dark:bg-[oklch(0.56_0.14_65)] dark:hover:bg-[oklch(0.52_0.14_65)]",
        soft: "bg-primary-soft text-primary-deep hover:bg-primary-soft/80",
        chip: "rounded-full border border-border bg-card text-foreground hover:bg-secondary",
        chipActive: "rounded-full border border-primary bg-primary text-primary-foreground dark:bg-[oklch(0.54_0.1_183)]",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-10 rounded-md px-8",
        icon: "h-9 w-9",
        xl: "h-12 rounded-xl px-6 text-base font-bold",
        chip: "h-8 px-3.5 text-sm",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
