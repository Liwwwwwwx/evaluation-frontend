"use client";

import { App } from "antd";
import { useCallback } from "react";

export type MessageTone = "success" | "error" | "info";

export function useActionMessage() {
  const { message } = App.useApp();
  return useCallback((type: MessageTone, content: string, key = content) => {
    void message.open({ type, content, key, duration: type === "error" ? 5 : 3 });
  }, [message]);
}
