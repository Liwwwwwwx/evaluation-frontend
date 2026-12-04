"use client";

import { RunActionIcon } from "@/components/ui/icons";
import { useState } from "react";
import { buildRunMarkdown, runMarkdownFilename } from "@/lib/run-markdown";
import { type UnifiedRunSnapshot } from "@/lib/unified-run-poll";

export function RunMarkdownExport({ run, readError, onDownloaded }: { run: UnifiedRunSnapshot; readError: string; onDownloaded: () => void }) {
  const [error, setError] = useState("");
  function download() {
    setError("");
    let url = "";
    let link: HTMLAnchorElement | undefined;
    try {
      const content = buildRunMarkdown(run, { readError });
      url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
      link = document.createElement("a"); link.href = url; link.download = runMarkdownFilename(run.runId);
      document.body.append(link); link.click();
      onDownloaded();
    } catch { setError("Markdown 导出失败，请重试。"); }
    finally { link?.remove(); if (url) window.setTimeout(() => URL.revokeObjectURL(url), 30000); }
  }
  return <div className="run-export"><button type="button" className="run-action-item" aria-label="导出 Markdown 文件" onClick={download} title="导出 Markdown 文件"><RunActionIcon action="export" />导出</button>
    {error && <span className="run-score-note score-rescore-error" role="alert">{error}</span>}</div>;
}
