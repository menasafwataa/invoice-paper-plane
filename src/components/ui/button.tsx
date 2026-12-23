import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // **لون التعبئة الصلبة** (٢٧٢، ٢٣ ديسمبر ٢٠٢٦): الكتابة البيضا على `--primary` كانت 3.37:1
        // في الداكن و`--success` 3.08:1 في الفاتح — تحت 4.5:1. التعبئة ليها توكن `-fill` في
        // `styles.css` (مقاس على ٤٫٥:١ مع الأبيض في الوضعين)، والتوكن الأصلي بيفضل للنصوص والروابط.
        default: "bg-primary-fill text-primary-foreground shadow hover:bg-primary-fill/90",
        destructive: "bg-destructive-fill text-destructive-foreground shadow-sm hover:bg-destructive-fill/90",
        outline:
          "border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
        success: "bg-success-fill text-success-foreground shadow-sm hover:bg-success-fill/90",
        whatsapp: "bg-whatsapp text-whatsapp-foreground shadow-sm hover:bg-whatsapp/90",
        info: "bg-info-fill text-info-foreground shadow-sm hover:bg-info-fill/90",
        warning: "bg-warning-fill text-warning-foreground shadow-sm hover:bg-warning-fill/90",
        soft: "bg-primary-soft text-primary-deep hover:bg-primary-soft/80",
        chip: "rounded-full border border-border bg-card text-foreground hover:bg-secondary",
        chipActive: "rounded-full border border-primary bg-primary-fill text-primary-foreground",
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
