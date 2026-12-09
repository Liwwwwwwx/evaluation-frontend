"use client";

import type { ComponentProps } from "react";
import { Button } from "./button";
import { useActionMessage } from "./action-message";

export function RetryReadButton({ onClick, ...props }: Extract<ComponentProps<typeof Button>, { href?: undefined }>) {
  const showMessage = useActionMessage();
  return <Button type="button" {...props} onClick={event => {
    showMessage("info", "正在重新读取…", "retry-read");
    onClick?.(event);
  }} />;
}
