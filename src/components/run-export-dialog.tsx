"use client";

import { useActionMessage } from "@/components/ui/action-message";
import { RunActionIcon } from "@/components/ui/icons";
import { Button, Dialog } from "@/components/ui";
import { buildRunMarkdown, buildRunRawAnswer, rawAnswerFilename, runMarkdownFilename } from "@/lib/run-markdown";
import { type UnifiedRunSnapshot } from "@/lib/unified-run-poll";

export function RunExportDialog({ run, readError, open, onClose, onDownloaded }: {
  run: UnifiedRunSnapshot; readError: string; open: boolean; onClose: () => void; onDownloaded?: () => void;
}) {
  const showMessage = useActionMessage();

  function download(raw: boolean) {
    let url = "";
    let link: HTMLAnchorElement | undefined;
    try {
      const content = raw ? buildRunRawAnswer(run, { origin: window.location.origin }) : buildRunMarkdown(run, { readError });
      url = URL.createObjectURL(new Blob([content], { type: raw ? "text/plain;charset=utf-8" : "text/markdown;charset=utf-8" }));
      link = document.createElement("a");
      link.href = url;
      link.download = raw ? rawAnswerFilename(run.runId) : runMarkdownFilename(run.runId);
      document.body.append(link);
      link.click();
      showMessage("success", raw ? "已导出原始内容" : "已导出 Markdown");
      onDownloaded?.();
      onClose();
    } catch {
      showMessage("error", raw ? "原始内容导出失败，请重试。" : "Markdown 导出失败，请重试。");
    } finally {
      link?.remove();
      if (url) window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }

  return <Dialog open={open} onClose={onClose} title="导出" description="选择导出格式"
    footer={<Button variant="secondary" onClick={onClose}>关闭</Button>}>
    <div className="run-export-options">
      <button type="button" className="run-export-option" onClick={() => download(false)}>
        <RunActionIcon action="export" />
        <span><strong>Markdown 报告</strong><small>回答、团队输出、最终总结和评分分数</small></span>
      </button>
      <button type="button" className="run-export-option" onClick={() => download(true)}>
        <RunActionIcon action="export" />
        <span><strong>原始内容</strong><small>完整保存的正文、过程和文件清单</small></span>
      </button>
    </div>
  </Dialog>;
}
