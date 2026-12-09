"use client";
import { useActionMessage } from "@/components/ui/action-message";
import { describeError } from "@/lib/error-message";
import { RunActionIcon } from "@/components/ui/icons";
import { createRequestKey } from "@/lib/request-key";
import { useId, useRef, useState } from "react";
export function RescoreButton({ runId, allowed, revision, onRefresh, judge, label, className }: { runId: string; allowed?: boolean; judge?: "qwenScore"; label?: string; className?: string; revision: string; onRefresh: () => void }) {
  const showMessage = useActionMessage();
  const hintId = useId();
  const hint = judge ? "只用千问重评这条记录的已保存答案，保留 DeepSeek 评分" : "使用已保存的答案，不重新运行服务";
  const key = useRef<string | null>(null); const [busy, setBusy] = useState(false); const [accepted, setAccepted] = useState<string | null>(null);
  if (!allowed && !busy && accepted === null) return null;
  async function rescore() {
    if (busy || !allowed || accepted === revision) return;
    setBusy(true); key.current ||= createRequestKey();
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}/score`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key.current }, body: JSON.stringify(judge ? { judge } : {}) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message || "无法发起重评，请重试。");
      setAccepted(revision); key.current = null; showMessage("success", "已提交重新评分。"); onRefresh();
    } catch (error) { showMessage("error", describeError(error, "结果未知，请用原请求重试。")); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className={className || "run-action-item"} title={hint} aria-label={judge ? "只用千问重新评分" : undefined} aria-describedby={hintId} disabled={busy || !allowed || accepted === revision} onClick={() => void rescore()}>
      <RunActionIcon action="rescore" />
      <span>{busy ? "正在提交…" : accepted === revision ? "已提交重评" : label || (judge ? "重试" : "重新评分")}</span>
    </button>
    <span id={hintId} className="sr-only">{hint}。</span>
  </>;
}
