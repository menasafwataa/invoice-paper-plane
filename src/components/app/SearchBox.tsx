import type { ReactNode } from "react";
import { Search } from "lucide-react";

export function SearchBox({ value, onChange, placeholder, trailing }: { value: string; onChange: (v: string) => void; placeholder: string; trailing?: ReactNode }) {
  return (
    <div className="flex h-11 items-center gap-2 rounded-xl border border-input bg-card px-3 shadow-card focus-within:ring-2 focus-within:ring-ring/30">
      <Search className="size-4 shrink-0 text-muted-foreground" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      {trailing}
    </div>
  );
}
