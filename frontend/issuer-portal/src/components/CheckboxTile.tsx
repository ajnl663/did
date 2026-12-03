import { Check } from "lucide-react";

interface CheckboxTileProps {
  checked: boolean;
  onChange: () => void;
  label: string;
  compact?: boolean;
}

export function CheckboxTile({
  checked,
  onChange,
  label,
  compact = false,
}: CheckboxTileProps) {
  return (
    <label
      className={`inline-flex items-center gap-2.5 cursor-pointer select-none rounded-lg border transition ${
        compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-xs sm:text-sm"
      } ${
        checked
          ? "border-blue-500 dark:border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 font-medium"
          : "border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800/60"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="sr-only"
      />
      <span
        className={`h-4 w-4 rounded flex items-center justify-center border transition shrink-0 ${
          checked
            ? "bg-blue-600 border-blue-600 text-white"
            : "border-slate-300 dark:border-zinc-600 bg-white dark:bg-zinc-900"
        }`}
      >
        {checked && <Check className="h-3 w-3 stroke-[3]" />}
      </span>
      <span>{label}</span>
    </label>
  );
}
