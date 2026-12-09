"use client";

import { App } from "antd";
import { RunActionIcon } from "@/components/ui/icons";
import { copyText } from "@/lib/clipboard";

export function RunCopyButton({ label, getText, iconClassName }: { label: "提问" | "回答"; getText: () => string; iconClassName?: string }) {
  const { message } = App.useApp();
  async function copy() {
    const key = "run-copy";
    try {
      const value = getText();
      if (!value.trim()) { void message.info({ key, content: `暂无可复制的${label}` }); return; }
      await copyText(value);
      void message.success({ key, content: `${label}已复制` });
    } catch { void message.error({ key, content: "复制失败，请手动选择文本" }); }
  }
  return <span className="run-copy-control">
    <button type="button" className={iconClassName || "run-copy-button"} aria-label={`复制${label}`} title={`复制${label}`} onClick={() => void copy()}>
      <RunActionIcon action="copy" />
      {!iconClassName && <span>复制{label}</span>}
    </button>
  </span>;
}
