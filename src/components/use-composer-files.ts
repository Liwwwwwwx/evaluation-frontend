"use client";

import { useRef, useState, type ClipboardEvent } from "react";
import { addRunInputFiles, clipboardFiles } from "@/lib/run-input-upload";
import type { RunInputFile } from "@/lib/run-input-files";
import { useActionMessage } from "./ui/action-message";

export function useComposerFiles(files: RunInputFile[], onChange: (files: RunInputFile[]) => void, enabled: boolean, disabled: boolean) {
  const notify = useActionMessage();
  const lock = useRef(false);
  const [uploading, setUploading] = useState(false);
  async function addFiles(chosen: File[]) {
    if (!chosen.length || disabled || lock.current) return;
    if (!enabled) { notify("error", "当前服务不支持附件"); return; }
    lock.current = true;
    setUploading(true);
    try {
      const count = await addRunInputFiles(chosen, files, onChange, text => notify("error", text));
      if (count) notify("success", `已添加 ${count} 个附件`);
    } finally {
      lock.current = false;
      setUploading(false);
    }
  }
  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const chosen = clipboardFiles(event.clipboardData);
    if (!chosen.length) return;
    if (!event.clipboardData.getData("text/plain")) event.preventDefault();
    void addFiles(chosen);
  }
  return { uploading, addFiles, onPaste };
}
