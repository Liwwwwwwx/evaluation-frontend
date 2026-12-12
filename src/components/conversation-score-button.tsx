"use client";

import { useActionMessage } from "@/components/ui/action-message";
import { Button } from "@/components/ui";
import { describeError } from "@/lib/error-message";
import { createRequestKey } from "@/lib/request-key";
import { useRef, useState } from "react";

export function ConversationScoreButton({ runId, allowed, busy = false, label, className, scenario = false, onRefresh }: {
  runId: string; allowed: boolean; busy?: boolean; label?: string; className?: string; scenario?: boolean; onRefresh: () => void;
}) {
  const showMessage = useActionMessage();
  const key = useRef<string | null>(null);
  const [working, setWorking] = useState(false);
  async function score() {
    if (!allowed || working || busy) return;
    setWorking(true);
    key.current ||= createRequestKey();
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}/conversation-score`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key.current },
        body: "{}",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message || "无法发起对话评分，请重试。");
      key.current = null;
      showMessage("success", scenario ? "已提交多轮评分，完成后会显示已测轮次和整题结果。" : "已提交对话评分，评分完成前可先查看首轮结果。");
      onRefresh();
    } catch (error) {
      showMessage("error", describeError(error, "对话评分结果未知，请用原请求重试。"));
    } finally {
      setWorking(false);
    }
  }
  return <Button type="button" variant="primary" className={className} loading={working || busy} disabled={!allowed || working || busy}
    title={scenario ? "按已完成轮次和场景验收标准进行多轮评分" : "按整段多轮对话评分，沿用首轮评判标准，不影响首轮评分"} onClick={() => void score()}>
    {busy ? "对话评分中…" : label || "对话评分"}
  </Button>;
}
