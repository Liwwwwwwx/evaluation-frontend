"use client";

import { RunActionIcon } from "@/components/ui/icons";
import { useActionMessage } from "@/components/ui/action-message";
import { buildRunMarkdown, buildRunRawAnswer, rawAnswerFilename, runMarkdownFilename } from "@/lib/run-markdown";
import { type UnifiedRunSnapshot } from "@/lib/unified-run-poll";

export function RunMarkdownExport({ run, readError, onDownloaded, raw = false }: { run: UnifiedRunSnapshot; readError: string; onDownloaded: () => void; raw?: boolean }) {
  const showMessage = useActionMessage();
  function download() {
    let url = "";
    let link: HTMLAnchorElement | undefined;
    try {
      const content = raw ? buildRunRawAnswer(run, { origin: window.location.origin }) : buildRunMarkdown(run, { readError });
      url = URL.createObjectURL(new Blob([content], { type: raw ? "text/plain;charset=utf-8" : "text/markdown;charset=utf-8" }));
      link = document.createElement("a"); link.href = url; link.download = raw ? rawAnswerFilename(run.runId) : runMarkdownFilename(run.runId);
      document.body.append(link); link.click();
      showMessage("success", raw ? "已导出原始回答" : "已导出 Markdown");
      onDownloaded();
    } catch { showMessage("error", raw ? "原始回答导出失败，请重试。" : "Markdown 导出失败，请重试。"); }
    finally { link?.remove(); if (url) window.setTimeout(() => URL.revokeObjectURL(url), 30000); }
  }
  return <div className="run-export"><button type="button" className="run-action-item" aria-label={raw ? "导出原始内容" : "导出 Markdown 文件"} onClick={download} title={raw ? "导出原始内容（正文 + 文件清单）" : "导出 Markdown 文件"}><RunActionIcon action="export" />{raw ? "导出原始内容" : "导出"}</button></div>;
}
