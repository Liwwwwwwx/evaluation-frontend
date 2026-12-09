import type { ReactNode } from "react";
import styles from "./ui.module.css";

export type ScopeOption = { value: string; label: ReactNode };

export function ScopeSwitch({ items, value, onChange, ariaLabel, className }: {
  items: ScopeOption[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  return <div className={[styles.scopeSwitch, className].filter(Boolean).join(" ")} role="group" aria-label={ariaLabel}>
    {items.map(item => <button key={item.value} type="button" aria-pressed={item.value === value}
      onClick={() => onChange(item.value)}>{item.label}</button>)}
  </div>;
}
