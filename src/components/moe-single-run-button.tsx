"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, InlineAlert } from "@/components/ui";
import { RunActionIcon } from "@/components/ui/icons";
import { appendFrom } from "@/lib/navigation";
import { createRequestKey } from "@/lib/request-key";
import { describeError } from "@/lib/error-message";

type Props = { questionId: string; datasetVersion: string; title: string; from: string; disabledReason?: string; onRefresh?: () => void; triggerClassName?: string; inDetailMenu?: boolean };

export function MoeSingleRunButton({ questionId, datasetVersion, title, from, disabledReason, onRefresh, triggerClassName, inDetailMenu }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [navigating, startTransition] = useTransition();
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const requestKey = useRef("");
  const storageKey = `moe-single-run:${JSON.stringify([questionId, datasetVersion])}`;
  function clearKey() {
    requestKey.current = "";
    try { sessionStorage.removeItem(storageKey); } catch { /* 存储不可用。 */ }
  }
  async function launch() {
    if (submitting.current || disabledReason) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      try { requestKey.current ||= sessionStorage.getItem(storageKey) || ""; } catch { /* 当前页面可继续重试。 */ }
      const key = requestKey.current ||= createRequestKey();
      try { sessionStorage.setItem(storageKey, key); } catch { /* 使用内存中的标识。 */ }
      const response = await fetch("/api/evaluation/unified/moe/single-runs", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ questionId, datasetVersion }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.runId !== "string" || !result.runId) {
        if (response.status >= 400 && response.status < 500) clearKey();
        throw new Error(typeof result?.error === "string" ? result.error : result?.error?.message || "暂时无法确认提交结果，请重试");
      }
      clearKey();
      window.dispatchEvent(new Event("evaluation-unified-change"));
      startTransition(() => router.push(appendFrom(`/runs/${encodeURIComponent(result.runId)}`, from)));
    } catch (reason) {
      setError(describeError(reason, "提交失败，请重试"));
      onRefresh?.();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  if (triggerClassName || inDetailMenu) return <>
    <button type="button" role={inDetailMenu ? undefined : "menuitem"} className={triggerClassName || "run-action-item"} aria-label={`单题测评 · ${title}`} title={disabledReason}
      disabled={Boolean(disabledReason) || busy || navigating} onClick={() => void launch()}>{inDetailMenu && <RunActionIcon action="rerun" />}{busy || navigating ? "提交中…" : "单题测评"}</button>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
  </>;
  return <div>
    <Button type="button" variant="secondary" size="sm" aria-label={`单题测评 · ${title}`} title={disabledReason}
      disabled={Boolean(disabledReason) || busy || navigating} loading={busy || navigating} onClick={() => void launch()}>单题测评</Button>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
  </div>;
}
