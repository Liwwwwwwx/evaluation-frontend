"use client";

import { useActionMessage } from "@/components/ui/action-message";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RerunButton } from "@/components/rerun-button";
import { RescoreButton } from "@/components/rescore-button";
import { RunActionIcon } from "@/components/ui/icons";
import { MoreActions } from "@/components/ui/more-actions";
import { appendFrom } from "@/lib/navigation";
import type { MoeRerunTarget } from "@/lib/rerun-request";

type RunDetail = {
  runId: string; status: string; serviceKey: string; origin: string; batchId?: string | null;
  questionId?: string; datasetVersion?: string; question?: string; canRerun?: boolean; canRescore?: boolean; rerunPreservesOutput?: boolean;
  run?: { outputClearedAt?: string; scoring?: { attemptId?: string; finishedAt?: string | null } };
};

type Actions = { rerun: boolean; rescore: boolean; preservesOutput: boolean; moeSingle: boolean; rerunDisabledReason?: string; revision: string };

export function RunRecordActions({ runId, label, from, moeTarget, hasStandard, onRescored, children }: {
  runId: string; label: string; from: string; moeTarget?: MoeRerunTarget; hasStandard?: boolean; children?: (close: () => void) => ReactNode; onRescored: () => void;
}) {
  const router = useRouter();
  const showMessage = useActionMessage();
  const [actions, setActions] = useState<Actions | null>(null);
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const detailHref = (id: string) => appendFrom(`/runs/${encodeURIComponent(id)}`, from);

  async function loadActions() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setActions(null);
    setError(false);
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error();
      const detail: RunDetail = await response.json();
      if (detail.runId !== runId) throw new Error();
      const moeSingle = Boolean(moeTarget && !detail.canRerun && detail.serviceKey === "physics-moe" && detail.origin === "manual"
        && !detail.batchId && !detail.run?.outputClearedAt && ["done", "error"].includes(detail.status)
        && detail.questionId === moeTarget.questionId && detail.datasetVersion === moeTarget.datasetVersion);
      const standardRequired = "请先确认这道题的评分细则";
      let rerunDisabledReason = moeSingle && hasStandard === false ? standardRequired : undefined;
      if (moeSingle && moeTarget && hasStandard === undefined) {
        try {
          const query = new URLSearchParams(moeTarget);
          const response = await fetch(`/api/evaluation/question-standards?${query}`, { cache: "no-store", signal: controller.signal });
          if (!response.ok) throw new Error();
          const { items } = await response.json();
          const confirmed = items.find((item: { state: string }) => item.state === "confirmed");
          if (!confirmed || confirmed.question !== detail.question?.trim()) rerunDisabledReason = standardRequired;
        } catch {
          rerunDisabledReason = "暂时无法读取评分细则，请重新打开菜单";
        }
      }
      const scoring = detail.run?.scoring;
      if (!controller.signal.aborted) setActions({
        rerun: moeSingle || detail.canRerun === true, rescore: detail.canRescore === true,
        preservesOutput: moeSingle || detail.rerunPreservesOutput === true,
        moeSingle, rerunDisabledReason, revision: JSON.stringify([scoring?.attemptId, scoring?.finishedAt]),
      });
    } catch {
      if (!controller.signal.aborted) setError(true);
    }
  }

  return <MoreActions variant="row" label={label} onOpen={() => void loadActions()}>{close => <>
    <Link className="run-action-item" href={detailHref(runId)} onClick={close}><RunActionIcon action="details" />查看详情</Link>
    {!actions && (error
      ? <button type="button" className="run-action-item" onClick={() => { showMessage("info", "正在重新读取可用操作…"); void loadActions(); }}>重试加载操作</button>
      : <p className="run-action-status" role="status">正在读取操作…</p>)}
    <RerunButton runId={runId} allowed={actions?.rerun} preservesOutput={actions?.preservesOutput === true}
      moeTarget={actions?.moeSingle ? moeTarget : undefined} disabledReason={actions?.rerunDisabledReason}
      onSelect={close} onCreated={id => {
        try { sessionStorage.setItem("evaluation-unified-run", id); } catch { /* 仍可进入新运行。 */ }
        window.dispatchEvent(new Event("evaluation-unified-change"));
        router.push(detailHref(id));
      }} />
    <RescoreButton runId={runId} allowed={actions?.rescore} revision={actions?.revision ?? ""} onRefresh={() => { close(); onRescored(); }} />
    {children?.(close)}
  </>}</MoreActions>;
}
