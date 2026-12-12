"use client";

import { createContext, useEffect, useId, useMemo, useState } from "react";
import { AnswerMarkdown } from "@/components/answer-markdown";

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

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function list(value: unknown): Event[] {
  return Array.isArray(value) ? value.filter((item): item is Event => Boolean(item) && typeof item === "object" && !Array.isArray(item)) : [];
}

function StatusIcon({ status }: { status: string }) {
  if (status === "running") return <span className="conversation-step-spinner" aria-hidden="true" />;
  if (status === "success") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" /></svg>;
  if (status === "warning") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 8v4" /><path d="M12 16h.01" /></svg>;
  if (status === "failed" || status === "error") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg>;
  if (status === "interrupted") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="8" width="8" height="8" rx="1.5" /></svg>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 12h12" /></svg>;
}

function visibleDetail(step: { title: string; detail: string; status: string }) {
  const detail = step.detail.trim();
  if (!detail || detail === step.title) return "";
  return detail;
}

function normalizeSteps(steps: Event[], uncertain: boolean, live: boolean) {
  return steps.map((step, index) => {
    const storedStatus = text(step.status).trim() || "unknown";
    return {
      key: `${text(step.event_id) || text(step.step_id) || "step"}:${index}`,
      title: text(step.title).trim() || "处理步骤",
      detail: text(step.detail).trim(),
      metrics: list(step.metrics),
      status: uncertain && storedStatus === "running" ? "unknown" : storedStatus === "running" && !live ? "interrupted" : storedStatus,
    };
  });
}

export function InlineProcess({ steps, uncertain = false, live = true, inline = false }: { steps: Event[]; inline?: boolean; uncertain?: boolean; live?: boolean }) {
  const groups = normalizeSteps(steps, uncertain, live);
  const problem = groups.find(step => ["failed", "error"].includes(step.status)) || groups.find(step => step.status === "warning");
  const failures = groups.filter(step => ["failed", "error"].includes(step.status));
  const running = [...groups].reverse().find(step => step.status === "running");
  const autoExpanded = live && !uncertain;
  const [expanded, setExpanded] = useState(autoExpanded);
  const [detailsOpen, setDetailsOpen] = useState<Record<string, boolean>>({});
  const bodyId = useId();
  useEffect(() => { setExpanded(autoExpanded); }, [autoExpanded]);
  if (!steps.length) return null;
  const problemLabel = problem
    ? problem.status === "warning"
      ? "需留意"
      : failures.length === groups.length ? "失败" : "部分失败"
    : "";
  return <section className="conversation-steps" aria-label="处理过程">
    {!inline && <button type="button" className="conversation-steps-head" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setExpanded(value => !value)}>
      <span className={`conversation-steps-chevron${expanded ? " is-open" : ""}`} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m8 10 4 4 4-4" /></svg></span>
      <span className="conversation-steps-title">执行过程 · {steps.length} 步</span>
      {running ? <span className="conversation-steps-live"><span className="conversation-steps-live-dot" aria-hidden="true" />运行中</span> : problem && <span className={`conversation-steps-state tone-${problem.status}`}>{problemLabel}</span>}
    </button>}
    <div id={bodyId} className="conversation-steps-body" hidden={!inline && !expanded}>
      {groups.map(step => {
        const detail = visibleDetail(step);
        const cleanDetail = inline ? detail : detail.replace(/^(?:完成|失败|错误|报错)[，,：:、\s]*/, "");
        const file = /[^\s，,。；;]+\.(?:png|jpe?g|webp|gif|pdf|csv|tsv|json|md|txt|zip|log|lean|py)\b/i.exec(cleanDetail)?.[0] || "";
        const rowTitle = !inline && /思考|thinking|reason/i.test(step.title) ? "已思考" : step.title;
        const metrics = step.metrics.filter(metric => {
          const metricLabel = text(metric.label); const metricValue = String(metric.value ?? "");
          return !(detail && metricLabel && metricValue && detail.includes(metricLabel) && detail.includes(metricValue));
        });
        const metricText = metrics.map(metric => `${text(metric.label)}: ${String(metric.value ?? "")}${text(metric.unit) ? ` ${text(metric.unit)}` : ""}`).filter(Boolean).join(" · ");
        const showDetail = Boolean(cleanDetail) && (cleanDetail.length > 80 || Boolean(file));
        const detailOpen = detailsOpen[step.key] === true;
        return <div key={step.key} className={`conversation-step tone-${step.status}`}>
          <div className="conversation-step-row">
            <span className={`conversation-step-icon status-${step.status}`} aria-hidden="true"><StatusIcon status={step.status} /></span>
            <span className="conversation-step-title">{rowTitle}</span>
            <span className="conversation-step-status">{statusNames[step.status] || "状态未知"}</span>
            {file ? <span className="conversation-step-file" title={cleanDetail}>{file}</span> : cleanDetail && <span className="conversation-step-preview" title={cleanDetail}>{cleanDetail}</span>}
            {metricText && <span className="conversation-step-metrics" title={metricText}>{metricText}</span>}
            {showDetail && <button type="button" className="conversation-step-detail-toggle" aria-expanded={detailOpen} aria-controls={`${bodyId}-${step.key}`} onClick={() => setDetailsOpen(value => ({ ...value, [step.key]: !value[step.key] }))}>{detailOpen ? "收起" : "详情"}</button>}
          </div>
          {showDetail && <div id={`${bodyId}-${step.key}`} className="conversation-step-detail" hidden={!detailOpen}><div className="conversation-step-detail-text">{cleanDetail}</div></div>}
        </div>;
      })}
    </div>
  </section>;
}

export function TeamOutputBlock({ event, live, uncertain = false, plain = false, readOnlyShare = false }: { event: Event; live: boolean; uncertain?: boolean; plain?: boolean; readOnlyShare?: boolean }) {
  const ended = event.phase === "end" || event.phase === "exit";
  const status = text(event.status) || (ended ? "success" : "running");
  const settled = status === "running" && !live;
  const streaming = status === "running" && live;
  const [expanded, setExpanded] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [startedAt] = useState(() => Date.now());
  useEffect(() => {
    if (!streaming) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [streaming]);
  const team = event.team && typeof event.team === "object" ? event.team as Event : {};
  const teamName = (text(team.name) || "未命名团队").replace(/\(/g, "（").replace(/\)/g, "）");
  const body = ended && typeof event.content === "string" ? event.content : text(event.delta);
  const liveElapsed = streaming ? Math.max(0, Math.floor((now - startedAt) / 1000)) : null;
  const elapsedSeconds = typeof event.elapsed_s === "number" && Number.isFinite(event.elapsed_s) ? Math.round(event.elapsed_s) : liveElapsed;
  const elapsed = elapsedSeconds !== null ? ` · ${elapsedSeconds} 秒` : "";
  const callSeq = typeof event.call_seq === "number" && event.call_seq > 1 ? ` · 第 ${event.call_seq} 次` : "";
  const label = settled ? (uncertain ? "状态待确认" : "已结束") : status === "running" ? "生成中" : statusNames[status] || "状态未知";
  return <section className={`conversation-output${streaming ? " is-live" : ""}${plain ? " is-plain" : ""}`} aria-label="团队输出">
    <button type="button" data-disclosure-trigger="" className="conversation-output-head" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
      <span className="conversation-output-source">
        {plain ? <><span className="conversation-output-badge">团队输出</span><span className="conversation-output-team">{teamName}{callSeq}</span></> : <>团队输出 · {teamName}{callSeq}</>}
      </span>
      <span className="conversation-output-status" data-status={settled ? "settled" : status}>{streaming && <span className="conversation-output-dot" aria-hidden="true" />}{label}</span>
      {elapsed && <span className="conversation-output-elapsed">{elapsed}</span>}
      {plain && <span className={`conversation-output-chevron${expanded ? " is-open" : ""}`} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></span>}
    </button>
    {body && <div className="conversation-output-body" hidden={!expanded}>
      {event.fence_risk === true ? <pre>{body}</pre> : <AnswerMarkdown content={body} streaming={streaming} breaks readOnlyShare={readOnlyShare} />}
    </div>}
  </section>;
}

export const FollowupDraftContext = createContext<((prompt: string) => void) | undefined>(undefined);

export function RecommendationCard({ title, items, onSelect }: { title: string; items: Event[]; onSelect?: (prompt: string) => void }) {
  const list = items.filter((item) => text(item.text || item.question).trim().length > 0);
  if (!list.length) return null;
  return <section className="conversation-recommendation" aria-label={title}>
    <div className="conversation-recommendation-head">
      <svg className="conversation-recommendation-spark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 16l-1.7-5L6 9.3l4.3-1.7L12 3Z" /><path d="M19 15l.7 1.9L21.6 18l-1.9.7L19 20.6l-.7-1.9L16.4 18l1.9-1.1L19 15Z" /></svg>
      <span className="conversation-recommendation-title">{title}</span>
      <span className="conversation-recommendation-count">{String(list.length).padStart(2, "0")}</span>
    </div>
    <div className="conversation-recommendation-list">
      {list.map((item, index) => {
        const body = text(item.text) || text(item.question);
        const prompt = text(item.prompt).trim();
        const key = text(item.id) || index;
        const content = <>
          <span className="conversation-recommendation-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
          <span className="conversation-recommendation-body"><span className="conversation-recommendation-text">{body}</span>{prompt && prompt !== body && <span className="conversation-recommendation-prompt">{prompt}</span>}</span>
        </>;
        return onSelect
          ? <button key={key} type="button" className="conversation-recommendation-item" title="填入追问框" onClick={() => onSelect(prompt || body.trim())}>{content}</button>
          : <div key={key} className="conversation-recommendation-item">{content}</div>;
      })}
    </div>
  </section>;
}

export function FollowupAnswer({ event }: { event: Event }) {
  const answer = text(event.answer);
  const rows = useMemo(() => answer.split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const index = line.search(/[：:]/);
    return index <= 0 ? { label: "", value: line } : { label: line.slice(0, index).trim(), value: line.slice(index + 1).trim() };
  }), [answer]);
  if (!rows.length) return null;
  return <div className="conversation-followup-answer">
    <span className="conversation-followup-label">已答</span>
    <div className="conversation-followup-rows">{rows.map((row, index) => <div className="conversation-followup-row" key={`${index}:${row.label}`}>
      {row.label && <span className="conversation-followup-row-label" title={row.label}>{row.label}</span>}
      <span className="conversation-followup-row-value">{row.value}</span>
    </div>)}</div>
  </div>;
}
