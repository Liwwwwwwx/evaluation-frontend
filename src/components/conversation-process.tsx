"use client";

import { useEffect, useId, useState } from "react";
import { AnswerMarkdown } from "@/components/answer-markdown";
import { FollowupAnswer, TeamOutputBlock } from "@/components/conversation-blocks";
import type { TimelineSegment } from "@/lib/conversation-layout";

type Event = Record<string, unknown>;

const statusNames: Record<string, string> = {
  running: "运行中",
  interrupted: "已中断",
  unknown: "状态待确认",
  success: "完成",
  warning: "需留意",
  failed: "失败",
  error: "失败",
  skipped: "已跳过",
  timeout: "超时",
};

const text = (value: unknown) => typeof value === "string" ? value : "";

function Chevron() {
  return <span className="conversation-tool-chevron" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></span>;
}

function ToolStatusIcon({ status }: { status: string }) {
  if (status === "running") return <span className="conversation-tool-spinner" aria-hidden="true" />;
  if (status === "failed" || status === "error" || status === "timeout") {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg>;
  }
  if (status === "warning") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 8v4" /><path d="M12 16h.01" /></svg>;
  if (status === "skipped" || status === "interrupted") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M8 12h8" /></svg>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" /></svg>;
}

function toolEntry(step: Event, index: number) {
  const title = text(step.title).trim().replace(/^正在/, "");
  const raw = text(step.detail).trim();
  const status = text(step.status).trim() || "success";
  const elapsed = typeof step.elapsed_s === "number" && Number.isFinite(step.elapsed_s) ? `${Math.round(step.elapsed_s)} 秒` : "";
  let label = title;
  let detail = raw;
  let file = "";
  let mono = false;
  let statusLabel = "";
  if (title === "写入") { label = "编辑文件"; file = raw.split("/").pop() || raw; detail = ""; }
  else if (title === "获取文件") { label = "获取文件"; detail = ""; }
  else if (title === "查看图片") { label = "查看图片"; detail = raw; }
  else if (title === "复制文件、查看目录") { label = "终端命令"; detail = raw; mono = true; if (status === "success") statusLabel = "已运行"; }
  else if (title === "进入总结") { label = "已思考"; detail = "进入总结"; }
  else if (title === "读取技能") { label = "读取技能"; detail = raw.replace(/^技能\s*/, ""); }
  else if (title === "查询可调度的团队") { label = "查询团队"; detail = raw; }
  else if (title === "搜索工具") { label = "搜索工具"; detail = ""; }
  else if (title === "搜索网页") { label = "搜索网页"; detail = raw; }
  if (status !== "success") statusLabel = statusNames[status] || "状态未知";
  const showDetail = Boolean(detail) && detail !== label && detail !== `正在${label}`;
  return <div className={`conversation-tool-entry status-${status}`} key={`${text(step.event_id) || text(step.step_id) || "step"}:${index}`}>
    <span className={`conversation-tool-check status-${status}`} aria-hidden="true"><ToolStatusIcon status={status} /></span>
    <span className="conversation-tool-label">{label}</span>
    {statusLabel && <span className="conversation-tool-status">{statusLabel}</span>}
    {elapsed && <span className="conversation-tool-status">{elapsed}</span>}
    {file && <span className="conversation-tool-file" title={file}>{file}</span>}
    {showDetail && <span className={`conversation-tool-detail${mono ? " is-mono" : ""}`} title={detail}>{detail}</span>}
  </div>;
}

function ToolGroup({ steps, live, uncertain }: { steps: Event[]; live: boolean; uncertain: boolean }) {
  const normalized = steps.map(step => {
    const stored = text(step.status).trim() || "unknown";
    const status = uncertain && stored === "running" ? "unknown" : stored === "running" && !live ? "interrupted" : stored;
    return { ...step, status };
  });
  const running = normalized.some((step) => text(step.status) === "running");
  const [open, setOpen] = useState(running);
  useEffect(() => { setOpen(running); }, [running]);
  const failed = normalized.filter((step) => ["failed", "error", "timeout"].includes(text(step.status))).length;
  const warned = normalized.filter((step) => text(step.status) === "warning").length;
  return <details open={open} className="conversation-tool-group"
    onToggle={(event) => { const next = event.currentTarget.open; if (next !== open) setOpen(next); }}>
    <summary className="conversation-tool-head">
      <Chevron />
      <span className="conversation-tool-title">执行工具</span>
      <span className="conversation-tool-count">{steps.length} 次</span>
      {failed > 0 ? <span className="conversation-tool-state tone-failed">{failed} 失败</span> : warned > 0 ? <span className="conversation-tool-state tone-warning">{warned} 需留意</span> : null}
    </summary>
    <div className="conversation-tool-body">
      {normalized.map(toolEntry)}
    </div>
  </details>;
}

export function ConversationProcess({ timeline, streaming, uncertain, processTiming, readOnlyShare = false }: {
  timeline: TimelineSegment[]; streaming: boolean; uncertain: boolean; processTiming?: string | null; readOnlyShare?: boolean;
}) {
  const [open, setOpen] = useState(streaming);
  const bodyId = useId();
  useEffect(() => { setOpen(streaming); }, [streaming]);
  const stepCount = timeline.reduce((count, segment) => count + (segment.kind === "steps" ? segment.steps.length : 0), 0);
  const toolGroups = timeline.filter((segment) => segment.kind === "steps").length;
  const teamCount = timeline.filter((segment) => segment.kind === "team").length;
  const failed = timeline.flatMap((segment) => segment.kind === "steps" ? segment.steps : [])
    .filter((step) => ["failed", "error", "timeout"].includes(text(step.status))).length;
  const meta = [
    stepCount ? `${stepCount} 步` : "",
    toolGroups ? `${toolGroups} 组工具` : "",
    teamCount ? `${teamCount} 段团队输出` : "",
    failed ? "部分失败" : "",
    uncertain ? "状态待确认" : "",
  ].filter(Boolean).join(" · ");
  let lastText = -1;
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    if (timeline[index].kind === "text") { lastText = index; break; }
  }
  return <section className="conversation-process" aria-label="处理过程">
    <button type="button" className="conversation-process-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((value) => !value)}>
      <span className={`conversation-process-chevron${open ? " is-open" : ""}`} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></span>
      <span className="conversation-process-title">{streaming ? "正在处理" : "已处理"}</span>
      {processTiming && <span className="conversation-process-time">{processTiming}</span>}
      {meta && <span className="conversation-process-meta">{processTiming ? ` · ${meta}` : meta}</span>}
    </button>
    <div id={bodyId} className="conversation-process-body" hidden={!open}>
      {timeline.map((segment, index) => {
        if (segment.kind === "text") return segment.content.trim()
          ? <div className="conversation-process-text" key={segment.key}><AnswerMarkdown content={segment.content} streaming={streaming && index === lastText} empty="" readOnlyShare={readOnlyShare} /></div>
          : null;
        if (segment.kind === "steps") return <ToolGroup key={segment.key} steps={segment.steps} live={streaming} uncertain={uncertain} />;
        if (segment.kind === "team") return <TeamOutputBlock key={segment.key} event={segment.event} live={streaming} uncertain={uncertain} plain readOnlyShare={readOnlyShare} />;
        return <FollowupAnswer key={segment.key} event={segment.event} />;
      })}
    </div>
  </section>;
}

export function ProcessPending({ show }: { show: boolean }) {
  if (!show) return null;
  return <div className="conversation-process-pending" role="status" aria-label="正在生成最终总结">
    <span className="conversation-typing" aria-hidden="true"><i /><i /><i /></span>
  </div>;
}
