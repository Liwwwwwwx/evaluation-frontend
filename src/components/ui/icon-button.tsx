import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./ui.module.css";

type SharedProps = {
  label: string;
  variant?: "plain" | "bordered";
  size?: "md" | "sm";
  active?: boolean;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
};

type ButtonProps = SharedProps & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className" | "disabled" | "aria-label" | "title"> & {
  href?: undefined;
};

type LinkProps = SharedProps & {
  href: string;
  target?: string;
  rel?: string;
  download?: string | boolean;
};

const sharedKeys = ["label", "variant", "size", "active", "disabled", "className", "children", "href", "target", "rel", "download"];

function attrsOf(props: SharedProps | LinkProps) {
  const rest = { ...props } as Record<string, unknown>;
  for (const key of sharedKeys) delete rest[key];
  return rest;
}

export function IconButton(props: ButtonProps | LinkProps) {
  const { label, variant = "plain", size = "md", active = false, disabled = false, className, children } = props;
  const classes = [styles.iconButton, className].filter(Boolean).join(" ");
  const common = {
    className: classes,
    "aria-label": label,
    title: label,
    "data-variant": variant,
    "data-size": size,
    "data-active": active || undefined,
  };

  if ("href" in props && props.href) {
    if (disabled) {
      return <span {...common} aria-disabled="true">{children}</span>;
    }
    const { href, target, rel, download } = props;
    return <Link {...common} {...(attrsOf(props) as Record<string, string | undefined>)} href={href} target={target} rel={rel} download={download}>{children}</Link>;
  }

  const { type = "button", ...rest } = attrsOf(props) as ButtonHTMLAttributes<HTMLButtonElement>;
  return <button {...common} {...rest} type={type} disabled={disabled}>{children}</button>;
}
