"use client";

import { describeError } from "@/lib/error-message";
import { RunActionIcon } from "@/components/ui/icons";
import { App, message } from "antd";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog } from "@/components/ui";
import { requestRerun, type MoeRerunTarget } from "@/lib/rerun-request";

export function RerunButton({ runId, allowed, preservesOutput, moeTarget, disabledReason, iconOnly = false, onSelect, onCreated }: { runId: string; allowed?: boolean; preservesOutput: boolean; moeTarget?: MoeRerunTarget; disabledReason?: string; iconOnly?: boolean; onSelect?: () => void; onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { message: pageMessage } = App.useApp();
  const host = useRef<HTMLDivElement>(null);
  const [dialogMessage, holder] = message.useMessage({ top: 24, getContainer: () => host.current || document.body });
  async function submit() {
    if (busy) return;
    setBusy(true); dialogMessage.destroy();
    try { const id = await requestRerun(runId, { moeTarget }); setOpen(false); void pageMessage.success({ key: "rerun", content: "已创建新一轮测评" }); onCreated(id); }
    catch (reason) { void dialogMessage.error({ key: "rerun", content: describeError(reason, "无法确认提交结果，请使用原请求重试。") }); }
    finally { setBusy(false); }
  }
  if (!allowed) return null;
  return <>
    <button type="button" className={iconOnly ? "run-copy-button" : "run-action-item"} aria-label={iconOnly ? "重新测评" : undefined} aria-haspopup="dialog" disabled={Boolean(disabledReason)} title={disabledReason || (iconOnly ? "重新测评" : undefined)} onClick={() => { onSelect?.(); setOpen(true); }}><RunActionIcon action={iconOnly ? "retry" : "rerun"} />{!iconOnly && "重新测评"}</button>
    {createPortal(<ConfirmDialog open={open} onClose={() => { if (!busy) setOpen(false); }} onConfirm={() => void submit()} title={preservesOutput ? "重新测评？" : "清除旧输出并重新测评？"} description={moeTarget ? "将按这条记录的题目版本和当前已确认的评分细则，新开一轮 Physics MoE 测评。原记录和评分会保留。" : preservesOutput ? "将使用相同题目、服务和规则创建新一轮测评，原记录和评分会保留。" : "将使用相同题目、服务和规则重新执行；本次保存的回答、成果索引和评分会被清除。"} hint={preservesOutput ? "重新执行会调用被测服务。" : "旧输出清除后无法恢复；重新执行会调用被测服务。"} danger={!preservesOutput} busy={busy} confirmLabel={busy ? "正在提交…" : preservesOutput ? "重新测评" : "清除并重新测评"}>
      <div ref={host}>{holder}</div>
    </ConfirmDialog>, document.body)}
  </>;
}
