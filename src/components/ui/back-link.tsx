import Link from "next/link";
import type { MouseEventHandler } from "react";
import styles from "./ui.module.css";

function ReturnArrow() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M19 12H5m6-6-6 6 6 6" />
  </svg>;
}

export function BackLink({ href, children, onClick, className }: {
  href: string; children: string; onClick?: MouseEventHandler<HTMLAnchorElement>; className?: string;
}) {
  return <Link href={href} className={[styles.roundIconButton, className].filter(Boolean).join(" ")}
    onClick={onClick} title={children} aria-label={children}><ReturnArrow /></Link>;
}

export function BackButton({ children, onClick, disabled }: { children: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className={styles.roundIconButton} onClick={onClick} disabled={disabled}
    title={children} aria-label={children}><ReturnArrow /></button>;
}
