"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, Checkbox, ConfirmDialog, Dialog, EmptyState, InlineAlert, Input, Pagination, Tabs, Textarea, tabButtonId, tabPanelId } from "@/components/ui";
import { formatDateTime } from "@/components/batch-ui";
import { MoeSingleRunButton } from "@/components/moe-single-run-button";
import { moeQuestionPreview, moeQuestionTitle } from "@/lib/moe-question";
import { moeImportNoticeKey, saveMoeImportDraft, type ExtractedCase } from "@/lib/moe-import-draft";
import { appendFrom, listQuery } from "@/lib/navigation";
import { createRequestKey } from "@/lib/request-key";
import { formatRunTotalDuration } from "@/lib/run-status";
import { parseXlsxFirstSheet } from "@/lib/xlsx-parser";
import styles from "./moe-workspace.module.css";

type Settings = { nightly: boolean; time: string; passScore: number | null; requireCritical: boolean };
type VersionedSettings = { config: Settings; version: number };
type Outcome = { status: string; score: number | null; reason: string; needsReview?: boolean; reviewDecision?: string | null; runId?: string | null; issue?: string | null; suggestion?: string; repeatCount?: number;
  cause?: string | null; passScore?: number | null;
  timing?: { startedAt: string | null; finishedAt: string | null } | null };
type QuestionRef = { questionId: string; datasetVersion: string };
type JudgeSummary = { status?: string | null; total?: number | null; reviewCount?: number };
type RunSnapshot = { runId: string; status: string; executionStatus?: string | null; startedAt?: string | null; finishedAt?: string | null;
  judges?: { deepSeekScore?: JudgeSummary; qwenScore?: JudgeSummary } | null; review?: { decision?: string | null } | null };
type ScoredRun = RunSnapshot & { outcome?: Outcome | null };
type Question = QuestionRef & { question: string; domainKey: string | null; standardId: string | null; taskType?: string | null; inBatch?: boolean;
  selection?: "needs_standard" | "new" | "retry" | "passed" | "in_progress" | "scored" | null; outcome: Outcome | null;
  timing?: { startedAt: string | null; finishedAt: string | null } | null;
  latest?: RunSnapshot | null; scored?: ScoredRun | null; history?: RunSnapshot[] };
type Batch = { id: string; date: string; trigger: "manual" | "nightly"; state: "active" | "completed"; createdAt: string; finishedAt: string | null; count?: number; settings: VersionedSettings };
type SingleRun = { id: string; trigger: "single"; createdAt: string; question: string; taskType: string | null; outcome: Outcome };
type Catalog = {
  settings: VersionedSettings; storageReady: boolean; automaticAvailable: boolean; scoringAvailable: boolean; serviceAvailable?: boolean;
  domains: Record<string, string>; model: string; canManage: boolean; canUpload: boolean; testSet: string; maxQuestionLength: number;
  questions: Question[]; total: number; queued: number; records?: { items: (Batch | SingleRun)[]; hasNext: boolean }; active: { id: string | null } | null;
  runningSingles?: number; scoredWithoutThreshold?: number;
  queueBreakdown?: { first: number; retry: number } | null; awaitingStandards?: number; nextStandard?: QuestionRef | null;
};
type BatchDetail = Batch & {
  counts: Record<"total" | "new" | "retry" | "passed" | "below" | "failed" | "unscored" | "cancelled" | "pending", number>;
  items: Array<{ questionId: string; datasetVersion: string; question: string; taskType?: string | null; reason: "new" | "retry"; previousScore: number | null; judges?: { deepSeekScore?: JudgeSummary; qwenScore?: JudgeSummary } | null; outcome: Outcome }>;
};
type SignalMapping = { caseId: string; expertRef: string; kind: string; rationale?: string;
  acceptance?: { probes?: Array<{ input?: Record<string, unknown>; max_metrics?: Record<string, number>; require_figures?: boolean }> } | null };
type SignalSuggestion = { metric: string; limit: number; requireFigures: boolean };
type SignalSubmission = { proposalId: string; status: string; submittedAt?: string | null };
type AcceptanceSpec = { expected_cases?: string[]; probes?: Array<{ input?: Record<string, unknown>; max_metrics?: Record<string, number>; require_figures?: boolean }> };
type SignalItem = { questionId: string; datasetVersion: string; title: string; mappingReady: boolean;
  payload: { kind: string; event_id: string; case_id?: string; expert_ref?: string; metrics?: Record<string, number>; acceptance_spec?: AcceptanceSpec; rationale: string };
  mapping?: SignalMapping | null; suggestion?: SignalSuggestion | null; submission?: SignalSubmission | null };
type SignalPreview = { batchId: string; date: string; mappingReady: boolean; note: string; configured?: boolean; items: SignalItem[] };
type ProposalRecord = { eventId: string; questionId: string; datasetVersion: string; batchId: string | null; kind: string;
  proposalId: string; status: string; submittedBy: string | null; createdAt: string; question: string | null };
type ProposalList = { page: number; hasNext: boolean; items: ProposalRecord[] };
type EvolutionCatalog = { generation: string | null; cases: string[]; experts: Array<{ caseId: string; expertRef: string; label: string }> };
type Draft = { question: string; domainKey?: string };
type ExtractResult = { cases: ExtractedCase[]; model: string | null; document: { filename: string; characters: number } };

function fileBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => { const value = String(reader.result || ""); const index = value.indexOf(","); resolve(index >= 0 ? value.slice(index + 1) : ""); };
    reader.onerror = () => reject(new Error("文件读取失败，请重试"));
    reader.readAsDataURL(file);
  });
}

const api = "/api/evaluation/unified/moe";
const pendingKey = "evaluation-moe-pending-launch";
const labels: Record<string, string> = { passed: "已达标", below: "未达标", failed: "执行失败", unscored: "待复核", scored: "已评分，未设合格线",
  not_run: "待派发", queued: "排队中", running: "运行中", scoring: "评分中", cancelled: "已取消" };
const reviewLabels: Record<string, string> = { accepted: "已复核·采信", passed: "已复核·达标", below: "已复核·未达标", retest: "已复核·重测", standard_issue: "已复核·标准有误" };
const recordStatusLabels: Record<string, string> = { submitted: "待审批", approved: "已批准", rejected: "已拒绝",
  dispatched: "已派发", queued: "排队中", training: "训练中", report_review: "待验收", fused: "候选通过",
  published: "已发布", rolled_back: "已回滚" };
function belowCauseText(outcome: Outcome) {
  if (outcome.cause === "score") return `低于合格线${typeof outcome.passScore === "number" ? `（${outcome.passScore} 分）` : ""}。`;
  if (outcome.cause === "critical") return "关键要求未全部满足。";
  if (outcome.cause === "criteria") return "关键准则缺失。";
  if (outcome.cause === "review") return "人工复核判定。";
  return "";
}
function CardMenu({ items, menuLabel = "更多操作" }: { items: Array<{ label: string; href?: string; onSelect?: () => void; danger?: boolean; node?: ReactNode }>; menuLabel?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", onKey); };
  }, [open]);
  if (!items.length) return null;
  return <div className={styles.cardMenu} ref={ref}>
    <button type="button" className={styles.cardMenuButton} aria-label={menuLabel} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>···</button>
    {open && <div className={styles.cardMenuList} role="menu">
      {items.map(item => item.node
        ? <div key={item.label} className={styles.cardMenuNode} role="none">{item.node}</div>
        : item.href
          ? <Link key={item.label} className={styles.cardMenuItem} role="menuitem" href={item.href} onClick={() => setOpen(false)}>{item.label}</Link>
          : <button key={item.label} type="button" role="menuitem" className={[styles.cardMenuItem, item.danger ? styles.cardMenuDanger : ""].filter(Boolean).join(" ")} onClick={() => { setOpen(false); item.onSelect?.(); }}>{item.label}</button>)}
    </div>}
  </div>;
}

const views = [{ value: "questions", label: "专项题库" }, { value: "history", label: "测评记录" }];
function judgeTotal(judge?: JudgeSummary | null) {
  const value = judge?.total;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function runReviewCount(run: RunSnapshot) {
  return (run.judges?.deepSeekScore?.reviewCount || 0) + (run.judges?.qwenScore?.reviewCount || 0);
}
function runTone(run: RunSnapshot) {
  if (run.status === "cancelled") return "muted";
  if (run.status === "error" || run.executionStatus === "error") return "danger";
  if (["queued", "running", "scoring"].includes(run.status)) return "info";
  return runReviewCount(run) > 0 ? "warning" : "success";
}
function runStatusText(run: RunSnapshot) {
  if (run.status === "cancelled") return "已取消";
  if (run.status === "error" || run.executionStatus === "error") return "失败";
  if (["queued", "running", "scoring"].includes(run.status)) return labels[run.status] || "进行中";
  return "已完成";
}
const pollCatalog = (catalog: Catalog) => Boolean(catalog.active || catalog.runningSingles || catalog.records?.items.some(item =>
  item.trigger === "single" && ["queued", "running", "scoring"].includes(item.outcome.status)));

function workspaceHref(view: string, page: number, historyPage: number) {
  return "/moe" + listQuery({ tab: view === "history" ? view : undefined, page: page > 1 ? page : undefined, historyPage: historyPage > 1 ? historyPage : undefined });
}
const explainError = (error: unknown) => error instanceof Error ? error.message : "请求失败，请稍后重试";

class MoeRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(api + path, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new MoeRequestError(typeof data?.error === "string" ? data.error : data?.error?.message || "专项服务暂不可用，请稍后重试", response.status);
  return data as T;
}

function post<T>(path: string, body: unknown, key = createRequestKey()) {
  return request<T>(path, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(body) });
}

function questionHref(question: QuestionRef, from: string, standards = false) {
  return appendFrom(`/question-bank/${encodeURIComponent(question.questionId)}${listQuery({ datasetVersion: question.datasetVersion, tab: standards ? "standards" : undefined })}`, from);
}
function questionRecordsHref(question: QuestionRef, from: string) {
  return appendFrom(`/question-bank/${encodeURIComponent(question.questionId)}${listQuery({ datasetVersion: question.datasetVersion, tab: "records" })}`, from);
}

function useData<T>(path: string, refresh: number, poll?: (item: T) => boolean) {
  const [result, setResult] = useState<{ path: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ path: string; message: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const item = await request<T>(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResult({ path, data: item });
        setFailure(null);
        if (poll?.(item)) timer = setTimeout(load, 5000);
      } catch (error) {
        if (!controller.signal.aborted) setFailure({ path, message: explainError(error) });
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, refresh, poll]);
  return { data: result?.path === path ? result.data : null, error: failure?.path === path ? failure.message : "" };
}

function OutcomeLabel({ outcome, retry = false, judges = null }: { outcome: Outcome; retry?: boolean; judges?: { deepSeekScore?: JudgeSummary; qwenScore?: JudgeSummary } | null }) {
  const isReference = outcome.status === "unscored" && outcome.score !== null;
  const showDuration = outcome.runId && outcome.timing !== undefined && !["not_run", "queued", "running", "scoring"].includes(outcome.status);
  const duration = showDuration ? formatRunTotalDuration(outcome.timing) : null;
  const ds = judgeTotal(judges?.deepSeekScore); const qw = judgeTotal(judges?.qwenScore);
  return <div className={styles.rowStatus}>
    {judges && <span className={styles.judgeInline}>DS {ds ?? "—"} / QW {qw ?? "—"}</span>}
    <span className={styles.status} data-status={outcome.status}>
      {!judges && (outcome.score === null ? "" : `${outcome.score} / 100${isReference ? "（参考）" : ""} · `)}{labels[outcome.status] || "状态未知"}
    </span>
    {showDuration && <span className={styles.muted}>{duration ? `总耗时 ${duration}` : "总耗时未记录"}</span>}
    {outcome.needsReview && <span className={styles.muted}>有复核项</span>}
    {outcome.reviewDecision && <span className={styles.reviewTag}>{reviewLabels[outcome.reviewDecision] || "已复核"}</span>}
    {retry && <span className={styles.muted}>待复测</span>}
  </div>;
}

type MappingValues = { caseId: string; expertRef: string; metric: string; limit: string; figures: boolean; rationale: string };

function TrainingSignalDialog({ signals, error, canSend, catalog, onSend, onSaveMapping, onClose }: {
  signals: SignalPreview | null; error: string; canSend: boolean; catalog: EvolutionCatalog | null;
  onSend: (item: SignalItem, options?: { resend?: boolean; rationale?: string }) => Promise<{ proposalId: string; state: string; reused: boolean }>;
  onSaveMapping: (item: SignalItem, values: MappingValues) => Promise<void>; onClose: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sent, setSent] = useState<{ proposalId: string; reused: boolean } | null>(null);
  const [resent, setResent] = useState(false);
  const [caseId, setCaseId] = useState("");
  const [expertRef, setExpertRef] = useState("");
  const [metric, setMetric] = useState("");
  const [limit, setLimit] = useState("");
  const [figures, setFigures] = useState(false);
  const [rationale, setRationale] = useState("");
  const [saving, setSaving] = useState(false);
  const [mappingError, setMappingError] = useState("");
  const [mappingSaved, setMappingSaved] = useState(false);
  const item = signals && signals.items.length === 1 ? signals.items[0] : null;
  useEffect(() => {
    const saved = item?.mapping;
    const hasSaved = Boolean(saved && (saved.caseId || saved.expertRef || saved.kind || saved.acceptance));
    const probe = saved?.acceptance?.probes?.[0];
    const [metricName, metricLimit] = Object.entries(probe?.max_metrics || {})[0] || [];
    setCaseId(saved?.caseId || "");
    setExpertRef(saved?.expertRef || "");
    setMetric(hasSaved ? metricName || "" : item?.suggestion?.metric || "");
    setLimit(hasSaved ? (metricLimit != null ? String(metricLimit) : "") : item?.suggestion?.limit != null ? String(item.suggestion.limit) : "");
    setFigures(hasSaved ? probe?.require_figures === true : item?.suggestion?.requireFigures === true);
    setRationale(saved?.rationale || item?.payload.rationale || "");
    setMappingError(""); setMappingSaved(false); setResent(false); setSent(null);
  }, [item]);
  async function saveMapping() {
    if (!item || saving) return;
    if (Boolean(metric.trim()) !== Boolean(limit.trim())) { setMappingError("验收指标和上限需同时填写，或都留空"); return; }
    if (limit.trim() && !Number.isFinite(Number(limit))) { setMappingError("上限需为数字"); return; }
    setSaving(true); setMappingError(""); setMappingSaved(false);
    try {
      await onSaveMapping(item, { caseId: caseId.trim(), expertRef: expertRef.trim(), metric: metric.trim(), limit: limit.trim(), figures, rationale: rationale.trim() });
      setMappingSaved(true);
    } catch (reason) { setMappingError(explainError(reason)); }
    finally { setSaving(false); }
  }
  if (!signals) return null;
  const submission = sent ? { proposalId: sent.proposalId, state: "submitted" } : item?.submission ? { proposalId: item.submission.proposalId, state: item.submission.status } : null;
  const sendable = Boolean(canSend && item && signals.configured === true && item.payload.kind === "new_physics" && !submission);
  const resendable = Boolean(canSend && item && signals.configured === true && item.payload.kind === "new_physics");
  async function send(resend = false) {
    if (!item || sending) return;
    if (resend ? !resendable : !sendable) return;
    if (!rationale.trim() || rationale.trim().length < 8) { setSendError("训练结论至少 8 个字符"); return; }
    setSending(true); setSendError("");
    try {
      const result = await onSend(item, { resend, rationale: rationale.trim() });
      setSent(result);
      setResent(resend && !result.reused);
    } catch (reason) { setSendError(explainError(reason)); }
    finally { setSending(false); }
  }
  return <Dialog open onClose={onClose} title="训练建议" className={styles.signalDialog}
    description="确认后提交到 Physics MoE RSI，仅创建待审提案；管理员审批并派发后才训练。"
    footer={<><Button variant="secondary" onClick={onClose}>关闭</Button>{submission ? (resendable && <Button variant="secondary" loading={sending} onClick={() => void send(true)}>重新发送（新提案）</Button>)
      : (item && canSend && <Button variant="primary" loading={sending} disabled={!sendable} onClick={() => void send()}>确认发送</Button>)}</>}>
    <div className={styles.signalContent}>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    {sendError && <InlineAlert tone="danger">{sendError}</InlineAlert>}
    {submission && <InlineAlert tone="success">已提交：提案 {submission.proposalId}（{submission.state}）。</InlineAlert>}
    {resent && <InlineAlert tone="warning">已创建新的训练提案；同一题之前的提案仍在平台，需要管理员拒绝或忽略。</InlineAlert>}
    {item && signals.configured !== true && <InlineAlert tone="warning">训练通知尚未配置（服务端缺少 Physics MoE RSI 地址或外部训练通知 Key），当前只能查看和保存，不能发送。</InlineAlert>}
    {item ? <>
      <div className={styles.signalHead}><strong>{item.title}</strong><span className={styles.muted}>{item.payload.kind === "new_physics" ? "新增专家 · 首次提交" : `微调 · ${item.mappingReady ? "映射已配置" : "映射待配置"}`}</span></div>
      {canSend && <section className={styles.mappingForm}>
        <div className={styles.mappingHead}><strong>训练目标映射</strong><span className={styles.muted}>可从平台目录选择，也可填新名称；仅 admin 可改</span></div>
        <datalist id="moe-evolution-cases">{catalog?.cases.map(value => <option key={value} value={value} />)}</datalist>
        <datalist id="moe-evolution-experts">{catalog?.experts.map(option => <option key={option.expertRef} value={option.expertRef}>{option.caseId}</option>)}</datalist>
        {!item.mapping && item.suggestion && <p className={styles.muted}>验收指标和上限已按细则给出建议值（{item.suggestion.metric} ≤ {item.suggestion.limit}），请核对后保存。</p>}
        <div className={styles.mappingRow}>
          <Input label="算例名" list="moe-evolution-cases" placeholder="pu_heat_1d" value={caseId} onChange={event => setCaseId(event.target.value)} disabled={saving} />
          <Input label="专家名" list="moe-evolution-experts" placeholder="pinn4science_pu_heat_1d" value={expertRef} onChange={event => setExpertRef(event.target.value)} disabled={saving} />
        </div>
        <div className={styles.mappingRow}>
          <Input label="验收指标" placeholder="relative_l2" value={metric} onChange={event => setMetric(event.target.value)} disabled={saving} />
          <Input label="上限" type="number" min={0} step="any" placeholder="0.05" value={limit} onChange={event => setLimit(event.target.value)} disabled={saving} />
        </div>
        <div className={styles.mappingActions}>
          <Checkbox label="要求出图" checked={figures} disabled={saving} onChange={setFigures} />
          <Button variant="secondary" size="sm" loading={saving} onClick={() => void saveMapping()}>保存映射</Button>
          {mappingSaved && <span className={styles.muted}>已保存</span>}
        </div>
        {mappingError && <InlineAlert tone="danger">{mappingError}</InlineAlert>}
      </section>}
      <section className={styles.signalSection}>
        <div className={styles.signalSectionHead}><strong>训练结论（发送给物理泛化）</strong><span className={styles.muted}>可直接修改；点“保存映射”会记住这份正文，发送时使用当前内容。</span></div>
        <Textarea aria-label="训练结论" rows={11} maxLength={2000}
          value={rationale} onChange={event => setRationale(event.target.value)} disabled={sending} />
      </section>
    </> : <EmptyState state="empty" title="没有需要发送的题目" description={signals.note || "只发送未达标的题目。"} />}
    </div>
  </Dialog>;
}

function QuestionCard({ item, data, ownPath, reload, onOpenSignals }: { item: Question; data: Catalog; ownPath: string; reload: () => void; onOpenSignals: (item: Question) => void }) {
  const title = moeQuestionTitle(item.question, item.taskType);
  const preview = moeQuestionPreview(item.question, title);
  const unavailable = !item.standardId ? "请先确认评分细则" : !data.serviceAvailable ? "Physics MoE 尚未配置" : !data.scoringAvailable ? "评分模型尚未配置" : undefined;
  const latest = item.latest || null;
  const scored = item.scored || null;
  const displayRun = scored || latest;
  const history = item.history || [];
  const judgeKeys = [["DeepSeek", "deepSeekScore"], ["千问", "qwenScore"]] as const;
  const conclusion = scored?.outcome || item.outcome;
  const acceptedUncertain = conclusion?.reviewDecision === "accepted" && conclusion.status === "unscored";
  const statusText = acceptedUncertain ? "已采信·待补证" : conclusion ? labels[conclusion.status] || "状态未知" : !item.standardId ? "待确认细则" : "待首测";
  const statusTone = acceptedUncertain ? "unscored" : conclusion?.status || (item.standardId ? "new" : "needs_standard");
  const duration = formatRunTotalDuration(scored ? { startedAt: scored.startedAt || null, finishedAt: scored.finishedAt || null } : item.timing);
  const latestNote = latest && scored && latest.runId !== scored.runId ? ` · 最新 ${formatDateTime(latest.startedAt || null)} ${labels[latest.status] || "未评分"}` : "";
  const [stopOpen, setStopOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState("");
  async function stopQuestion() {
    if (stopping) return;
    setStopping(true); setStopError("");
    try {
      const response = await fetch("/api/question-bank/delete", { method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.questionId, datasetVersion: item.datasetVersion }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "停用失败，请稍后重试");
      setStopOpen(false);
      reload();
    } catch (reason) { setStopError(explainError(reason)); }
    finally { setStopping(false); }
  }
  return <>
  <li className={styles.questionCard}>
    <div className={styles.questionCardHead}>
      <div className={styles.questionCardTitle}><Link className={styles.title} href={questionHref(item, ownPath)} title={title}>{title}</Link>
        {preview && <p className={styles.questionPreview}>{preview}</p>}
        <p className={styles.muted}>{[item.domainKey ? data.domains[item.domainKey] || item.domainKey : "", item.standardId ? "细则已确认" : "待确认细则"].filter(Boolean).join(" · ")}</p></div>
      <div className={styles.conclusionWrap}><span className={styles.conclusion} data-status={statusTone}>{statusText}</span>
        {conclusion?.reviewDecision && !acceptedUncertain && <span className={styles.reviewTag}>{reviewLabels[conclusion.reviewDecision] || "已复核"}</span>}</div>
    </div>
    <div className={styles.judgeGrid}>
      {judgeKeys.map(([name, key]) => {
        const judge = displayRun?.judges?.[key];
        const total = judgeTotal(judge);
        return <div className={styles.judgeCard} key={key} data-status={judge?.status || "absent"}>
          <span className={styles.judgeName}>{name}</span>
          <strong className={styles.judgeScore}>{total === null ? "—" : total}</strong>
          <span className={styles.judgeMeta}>{total === null ? (judge?.status ? labels[judge.status] || "未评分" : "未评分") : (judge?.reviewCount ? `待复核 ${judge.reviewCount}` : "已评分")}</span>
        </div>;
      })}
    </div>
    {conclusion && conclusion.status !== "passed" && conclusion.reason && <p className={styles.cardReason}>{conclusion.status === "below" && belowCauseText(conclusion) && <strong className={styles.causeLabel}>{belowCauseText(conclusion)}</strong>}{conclusion.reason}</p>}
    <div className={styles.historyBlock}>
      <div className={styles.historyHead}><strong>最近 5 次</strong><span className={styles.historyHeadRight}>{item.selection === "retry" && <span className={styles.retryTag} title="已采信自动结论，下一轮会补证重测">待复测</span>}<Link className={styles.historyAll} href={questionRecordsHref(item, ownPath)}>全部记录</Link></span></div>
      {history.length ? <ul className={styles.historyList}>{history.map(run => {
        const ds = judgeTotal(run.judges?.deepSeekScore); const qw = judgeTotal(run.judges?.qwenScore);
        const tone = runTone(run);
        return <li className={styles.historyItem} key={run.runId} data-current={run.runId === displayRun?.runId ? "true" : undefined}>
          <span className={styles.historyDot} data-tone={tone} />
          <span className={styles.historyTime}>{formatDateTime(run.startedAt || null)}</span>
          <span className={styles.historyScore}>{ds === null && qw === null ? "无评分" : `DS ${ds ?? "—"} / QW ${qw ?? "—"}`}</span>
          <span className={styles.historyStatus} data-tone={tone}>{runStatusText(run)}{run.review?.decision ? " · 已复核" : runReviewCount(run) > 0 ? " · 有复核" : ""}</span>
        </li>;
      })}</ul> : <p className={styles.muted}>暂无历史记录</p>}
    </div>
    <div className={styles.questionCardFoot}>
      <span className={`${styles.muted} ${styles.cardMeta}`}>{displayRun?.startedAt ? `${scored ? "最近有评分" : "最近"} ${formatDateTime(displayRun.startedAt)}` : item.timing?.startedAt ? `最近 ${formatDateTime(item.timing.startedAt)}` : "尚未运行"}{duration ? ` · ${duration}` : ""}{latestNote}</span>
      <CardMenu menuLabel={`题目操作 · ${title}`} items={[
        item.inBatch && data.active?.id
          ? { label: "查看本轮进度", href: appendFrom(`/moe/batches/${data.active.id}`, ownPath) }
          : item.selection === "in_progress" && item.outcome?.runId
            ? { label: "查看单题进度", href: appendFrom(`/runs/${item.outcome.runId}`, ownPath) }
            : data.canManage
              ? { label: "单题测评", node: <MoeSingleRunButton questionId={item.questionId} datasetVersion={item.datasetVersion} title={title} from={ownPath} disabledReason={unavailable} onRefresh={reload} triggerClassName={styles.cardMenuItem} /> }
              : null,
        ...(data.canManage && conclusion?.status === "below" ? [{ label: "训练建议", onSelect: () => onOpenSignals(item) }] : []),
        { label: item.standardId || !data.canUpload ? "查看细则" : "准备细则", href: questionHref(item, ownPath, true) },
        ...(displayRun && conclusion?.needsReview ? [{ label: "处理复核", href: appendFrom(`/runs/${encodeURIComponent(displayRun.runId)}?review=1`, ownPath) }] : []),
        ...(data.canUpload ? [{ label: "停用", danger: true, onSelect: () => { setStopError(""); setStopOpen(true); } }] : []),
      ].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))} />
    </div>
  </li>
  <ConfirmDialog open={stopOpen} onClose={() => { if (!stopping) setStopOpen(false); }} onConfirm={() => void stopQuestion()}
    title="停用这道题？" description="停用后题目不再出现在 MOE 题库，也不再参与评测；历史运行、评分、细则和训练记录会保留。"
    hint="此操作无法通过本页面撤销" danger busy={stopping} confirmLabel={stopping ? "停用中…" : "停用"}>
    {stopError && <InlineAlert tone="danger">{stopError}</InlineAlert>}
  </ConfirmDialog>
  </>;
}

function ImportDialog({ data, onClose, onSaved, onRecognized }: { data: Catalog; onClose: () => void; onSaved: (count: number, note?: string) => void; onRecognized: () => void }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Draft[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractingName, setExtractingName] = useState("");
  const candidates = rows.length ? rows : text.trim() ? [{ question: text.trim() }] : [];
  const busyAll = busy || reading || extracting;
  async function read(file: File) {
    setReading(true);
    setError("");
    setRows([]);
    try {
      const parsed = await parseXlsxFirstSheet(file);
      const domains = Object.entries(data.domains);
      setRows(parsed.map((item, index) => {
        const domain = item.domainKey.trim();
        const domainKey = domains.find(([key, label]) => key === domain || label === domain)?.[0];
        if (!domainKey) throw new Error(`第 ${index + 1} 道题的领域无效`);
        return { domainKey, question: item.question.trim() };
      }));
    } catch (reason) { setError(explainError(reason)); }
    finally { setReading(false); }
  }
  async function readDocument(file: File) {
    if (!/\.(docx|pdf)$/i.test(file.name)) { setError("请上传 .docx 或 .pdf 文件"); return; }
    if (file.size > 20 * 1024 * 1024) { setError("单个文档不能超过 20 MB"); return; }
    setExtracting(true);
    setExtractingName(file.name);
    setError("");
    try {
      const content = await fileBase64(file);
      if (!content) throw new Error("文件内容为空");
      const result = await post<ExtractResult>("/extract-document", { filename: file.name, content });
      if (!Array.isArray(result.cases) || !result.cases.length) throw new Error("未识别到可用案例");
      saveMoeImportDraft({ filename: file.name, content, model: typeof result.model === "string" ? result.model : null,
        cases: result.cases, domains: data.domains, maxQuestionLength: data.maxQuestionLength });
      onRecognized();
    } catch (reason) { setError(explainError(reason)); }
    finally { setExtracting(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    const invalid = candidates.findIndex(item => item.question.length < 8 || item.question.length > data.maxQuestionLength);
    if (!candidates.length || invalid >= 0) { setError(`题面需为 8 至 ${data.maxQuestionLength} 字符`); return; }
    setBusy(true);
    setError("");
    try {
      const result = await post<{ items: unknown[] }>("/import", { items: candidates });
      onSaved(result.items.length);
    } catch (reason) { setError(explainError(reason)); }
    finally { setBusy(false); }
  }
  return <Dialog open onClose={onClose} title="上传 MOE 题目" busy={busyAll}
    description={`支持粘贴完整题面、导入 Excel，或从 Word / PDF 识别题目和验收准则。每道题最多 ${data.maxQuestionLength} 字符。`}
    footer={<><Button variant="secondary" onClick={onClose} disabled={busyAll}>取消</Button><Button variant="primary" type="submit" form="moe-import" disabled={!candidates.length || busyAll} loading={busy}>确认上传{candidates.length > 0 ? `（${candidates.length}）` : ""}</Button></>}>
    {extracting || reading ? <EmptyState state="loading" compact
      title={extracting ? `正在解析${extractingName ? ` ${extractingName}` : "文档"}…` : "正在读取文件…"}
      description={extracting ? "正在提取正文并抽取题目与验收准则，通常需要 1–2 分钟。完成后会打开确认页。" : undefined} />
    : <form id="moe-import" onSubmit={save} className={styles.form}>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {!rows.length && <Textarea label="题面和参数" rows={7} value={text} maxLength={data.maxQuestionLength} onChange={event => setText(event.target.value)} disabled={busyAll} />}
      <div className={styles.uploadRow}>
        <label className="secondary-button">选择 Excel<input type="file" accept=".xlsx" disabled={busyAll} className={styles.fileInput}
          onChange={event => { const file = event.target.files?.[0]; if (file) void read(file); event.target.value = ""; }} /></label>
        <label className="secondary-button">从 Word / PDF 识别<input type="file" accept=".docx,.pdf" disabled={busyAll} className={styles.fileInput}
          onChange={event => { const file = event.target.files?.[0]; if (file) void readDocument(file); event.target.value = ""; }} /></label>
      </div>
      <p className={styles.muted}>Excel 第一张表填写「领域」和「题目」两列，一次最多 100 道。文档识别由 DS 抽取题面、参数和验收准则，识别完成后在确认页生成题目与待确认细则；单个文件不超过 20 MB。</p>
      {!!rows.length && <div className={styles.preview}><ol>{rows.map((row, index) => <li key={index}>{moeQuestionTitle(row.question)}</li>)}</ol>
        <Button variant="secondary" size="sm" onClick={() => setRows([])} disabled={busyAll}>清除文件预览</Button></div>}
    </form>}
  </Dialog>;
}

function SettingsDialog({ data, onClose, onSaved }: { data: Catalog; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState({ ...data.settings.config, passScore: data.settings.config.passScore?.toString() ?? "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("/settings", { version: data.settings.version, config: { ...draft, passScore: draft.passScore.trim() ? Number(draft.passScore) : null } });
      onSaved();
    } catch (reason) { setError(explainError(reason)); }
    finally { setBusy(false); }
  }
  return <Dialog open onClose={onClose} title="专项设置" busy={busy}
    footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>取消</Button><Button variant="primary" type="submit" form="moe-settings" loading={busy}>保存设置</Button></>}>
    <form id="moe-settings" className={styles.form} onSubmit={save}>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      <Input label="专项合格线（百分制）" hint="分数低于合格线的题会在下一轮重测。可暂时留空，确定后再开始测评。" type="number" min={0} max={100} step="any"
        value={draft.passScore} disabled={busy} onChange={event => setDraft({ ...draft, passScore: event.target.value })} />
      <Checkbox label="同时要求关键验收项全部通过" checked={draft.requireCritical} disabled={busy} onChange={requireCritical => setDraft({ ...draft, requireCritical })} />
      <hr className={styles.divider} />
      <Checkbox label="启用每天夜间测评" checked={draft.nightly} disabled={busy} onChange={nightly => setDraft({ ...draft, nightly })} />
      {draft.nightly && <Input label="每天开始时间（北京时间）" type="time" value={draft.time} required disabled={busy} onChange={event => setDraft({ ...draft, time: event.target.value })} />}
      {!data.automaticAvailable && <InlineAlert>当前环境的自动调度处于关闭状态。</InlineAlert>}
    </form>
  </Dialog>;
}

function RoundOverview({ data, from, onUpload, onSettings, onLaunch }: {
  data: Catalog; from: string; onUpload: () => void; onSettings: () => void; onLaunch: () => void;
}) {
  const { config } = data.settings;
  let title = `本轮待测 ${data.queued} 道`;
  let message: string;
  let action: ReactNode;
  if (data.active) {
    title = "本轮测评进行中";
    message = data.active.id ? "答题和评分完成后，可在测评记录里查看逐题结论。" : "已有其他账号发起测评，本轮结束后可开始下一轮。";
    if (data.active.id) action = <Button variant="primary" href={appendFrom(`/moe/batches/${data.active.id}`, from)}>查看本轮进度</Button>;
  } else if (!data.total) {
    title = "添加第一道 MOE 题目";
    message = "支持粘贴题面或上传 Excel。确认每道题的评分细则后，就能加入待测名单。";
    if (data.canUpload) action = <Button variant="primary" onClick={onUpload}>上传题目</Button>;
  } else if (!data.queued && data.runningSingles) {
    title = "单题测评进行中";
    message = "可从题目旁查看作答和评分进度。";
  } else if (!data.queued && data.scoredWithoutThreshold && !data.awaitingStandards) {
    title = "单题评分已完成";
    message = "设置合格线后，可以开始整轮测评。";
    if (data.canManage) action = <Button variant="primary" onClick={onSettings}>设置合格线</Button>;
  } else if (!data.queued) {
    const missing = data.nextStandard || data.questions.find(item => !item.standardId);
    title = missing ? "先确认题目的评分细则" : "本轮没有待测题";
    message = missing ? `${data.awaitingStandards ? `有 ${data.awaitingStandards} 道题待确认。` : ""}确认后即可加入待测名单。` : "当前规则下的题目均已达标。新增题目或更新评分规则后会重新纳入测评。";
    if (missing && data.canUpload) action = <Button variant="primary" href={questionHref(missing, from, true)}>查看待确认题目</Button>;
  } else if (config.passScore === null) {
    message = data.canManage ? "可以先在题目旁单独测评。整轮测评需要设置合格线。" : "等待管理员设置整轮测评的合格线。";
    if (data.canManage) action = <Button variant="primary" onClick={onSettings}>设置合格线</Button>;
  } else if (!data.serviceAvailable || !data.scoringAvailable) {
    message = !data.serviceAvailable ? "Physics MoE 作答服务尚未配置。" : "专项评分模型尚未配置。";
  } else {
    message = `合格线 ${config.passScore} 分${config.requireCritical ? "，且关键项须全部通过" : ""}。`;
    if (data.canManage) action = <Button variant="primary" onClick={onLaunch}>开始本轮测评</Button>;
  }
  return <section className={styles.overview} aria-labelledby="moe-round-title">
    <div className={styles.overviewText}>
      <h2 id="moe-round-title">{title}</h2>
      {!data.active && data.queued > 0 && data.queueBreakdown && <p className={styles.breakdown}>首测 {data.queueBreakdown.first} 道 · 复测 {data.queueBreakdown.retry} 道{Boolean(data.awaitingStandards) && ` · 另有 ${data.awaitingStandards} 道待确认细则`}</p>}
      <p className={styles.muted}>{message}</p>
    </div>
    {action}
  </section>;
}

export function MoeWorkspace({ view, page, historyPage, autoUpload = false }: { view: "questions" | "history"; page: number; historyPage: number; autoUpload?: boolean }) {
  const router = useRouter();
  const ownPath = workspaceHref(view, page, historyPage);
  const navigate = (tab: string, nextPage = page, nextHistory = historyPage) => router.replace(workspaceHref(tab, nextPage, nextHistory), { scroll: false });
  const [refresh, setRefresh] = useState(0);
  const [dialog, setDialog] = useState<"import" | "settings" | "launch" | null>(null);
  const [note, setNote] = useState("");
  const [actionError, setActionError] = useState("");
  const [launching, setLaunching] = useState(false);
  const [signals, setSignals] = useState<SignalPreview | null>(null);
  const [signalError, setSignalError] = useState("");
  const [signalBusy, setSignalBusy] = useState(false);
  const [records, setRecords] = useState<ProposalList | null>(null);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [recordsBusy, setRecordsBusy] = useState(false);
  const [recordsError, setRecordsError] = useState("");
  const [catalog, setCatalog] = useState<EvolutionCatalog | null>(null);
  const requestKey = useRef("");
  useEffect(() => {
    let notice = "";
    try {
      notice = sessionStorage.getItem(moeImportNoticeKey) || "";
      if (notice) sessionStorage.removeItem(moeImportNoticeKey);
    } catch { /* 存储不可用。 */ }
    if (notice) setNote(notice);
  }, []);
  useEffect(() => {
    if (!autoUpload) return;
    setDialog("import");
    router.replace(workspaceHref(view, page, historyPage), { scroll: false });
  }, [autoUpload, router, view, page, historyPage]);
  const { data, error } = useData<Catalog>(listQuery({ page, historyPage, history: view === "history" ? "all" : undefined }), refresh, pollCatalog);
  const reload = () => setRefresh(value => value + 1);
  async function openQuestionSignals(item: Question) {
    setSignalBusy(true); setSignalError(""); setSignals(null);
    try {
      setSignals(await request<SignalPreview>(`/signals?questionId=${encodeURIComponent(item.questionId)}&datasetVersion=${encodeURIComponent(item.datasetVersion)}`));
    } catch (reason) { setSignalError(explainError(reason)); }
    finally { setSignalBusy(false); }
    if (data?.canManage) void request<EvolutionCatalog>("/evolution-catalog").then(setCatalog).catch(() => { /* 目录不可用时仍可手填。 */ });
  }
  function sendQuestionSignal(item: SignalItem, options?: { resend?: boolean; rationale?: string }) {
    return post<{ proposalId: string; state: string; reused: boolean }>("/signals", { questionId: item.questionId, datasetVersion: item.datasetVersion,
      resend: options?.resend === true, rationale: options?.rationale });
  }
  async function openRecords(page = 1) {
    setRecordsOpen(true); setRecordsBusy(true); setRecordsError("");
    try {
      if (page === 1) {
        try { await post("/evolution-proposals", {}); } catch { /* 刷新状态不可用时仍展示本地记录。 */ }
      }
      setRecords(await request<ProposalList>(`/evolution-proposals?page=${page}`));
    } catch (reason) { setRecordsError(explainError(reason)); }
    finally { setRecordsBusy(false); }
  }
  async function refreshRecords() {
    if (recordsBusy) return;
    setRecordsBusy(true); setRecordsError("");
    try {
      await post("/evolution-proposals", {});
      setRecords(await request<ProposalList>(`/evolution-proposals?page=${records?.page || 1}`));
    } catch (reason) { setRecordsError(explainError(reason)); }
    finally { setRecordsBusy(false); }
  }
  async function saveQuestionMapping(item: SignalItem, values: MappingValues) {
    const caseId = values.caseId.trim();
    if (values.metric && !caseId) throw new Error("填写验收指标前需要先填算例名");
    const acceptance = caseId && values.metric && values.limit
      ? { probes: [{ input: { case: caseId }, maxMetrics: { [values.metric]: Number(values.limit) }, ...(values.figures ? { requireFigures: true } : {}) }] }
      : null;
    await post("/evolution-cases", { questionId: item.questionId, datasetVersion: item.datasetVersion, caseId, expertRef: values.expertRef.trim(), acceptance, rationale: values.rationale });
    setSignals(await request<SignalPreview>(`/signals?questionId=${encodeURIComponent(item.questionId)}&datasetVersion=${encodeURIComponent(item.datasetVersion)}`));
  }
  async function launch() {
    setLaunching(true);
    setActionError("");
    try {
      try { requestKey.current ||= sessionStorage.getItem(pendingKey) || ""; } catch { /* 保留内存中的请求标识。 */ }
      const key = requestKey.current ||= createRequestKey();
      try { sessionStorage.setItem(pendingKey, key); } catch { /* 当前页面仍能用同一标识重试。 */ }
      const result = await post<{ batchId: string }>("/batches", {}, key);
      requestKey.current = "";
      try { sessionStorage.removeItem(pendingKey); } catch { /* 存储不可用。 */ }
      router.push(`/moe/batches/${encodeURIComponent(result.batchId)}`);
      setDialog(null);
    } catch (reason) {
      if (reason instanceof MoeRequestError && reason.status >= 400 && reason.status < 500) {
        requestKey.current = "";
        try { sessionStorage.removeItem(pendingKey); } catch { /* 存储不可用。 */ }
      }
      setActionError(explainError(reason));
      reload();
    } finally { setLaunching(false); }
  }

  const config = data?.settings.config;
  const setupPrimary = view === "questions" && !data?.active && Boolean(data?.queued) && config?.passScore === null;
  const openDialog = (next: "import" | "settings" | "launch") => {
    setNote(""); setActionError(""); setDialog(next);
  };
  return <div className={styles.workspace}>
    <header className={styles.header}>
      <div><h1>MOE 专项</h1>{data?.storageReady && <p className={styles.byline}>Physics MoE 作答 · {data.model} 评分</p>}</div>
      {data?.storageReady && <Tabs items={views} value={view} onChange={tab => navigate(tab)} variant="segmented" idBase="moe" ariaLabel="MOE 专项视图" />}
    </header>
    {error && <InlineAlert tone="danger" action={<Button variant="secondary" size="sm" onClick={reload}>重试</Button>}>{error}</InlineAlert>}
    {note && <InlineAlert tone="success">{note}</InlineAlert>}
    {!data && !error && <EmptyState state="loading" title="正在读取 MOE 专项…" />}
    {data && !data.storageReady && <EmptyState state="error" title="专项存储尚未初始化" description="初始化后可上传题目、设置评判条件和查看批次。" />}
    {data?.storageReady && config && <>
      <div className={styles.panel} role="tabpanel" id={tabPanelId("moe", view)} aria-labelledby={tabButtonId("moe", view)}>
      {view === "questions" ? <>
        <RoundOverview data={data} from={ownPath} onSettings={() => openDialog("settings")} onUpload={() => openDialog("import")} onLaunch={() => openDialog("launch")} />
        <div className={styles.toolbar}>
          <div><h2>题目 <span className={styles.count}>{data.total}</span></h2>
            <p className={styles.muted}>每轮测新题，重测上次未达标、执行失败或评分待核验的题。</p></div>
          <div className={styles.actions}>
            {data.canUpload && data.total > 0 && <Button variant="secondary" onClick={() => openDialog("import")}>上传题目</Button>}
          </div>
        </div>
        {data.questions.length > 0 && <ul className={styles.cardGrid} aria-label="MOE 专项题目">
          {data.questions.map(item => <QuestionCard key={`${item.questionId}/${item.datasetVersion}`} item={item} data={data} ownPath={ownPath} reload={reload} onOpenSignals={openQuestionSignals} />)}
        </ul>}
        {!data.questions.length && page > 1 && <Button variant="secondary" onClick={() => navigate("questions", 1)}>返回题库第一页</Button>}
        {data.total > 25 && <Pagination page={page} pages={Math.ceil(data.total / 25)} total={data.total} pageSize={25} onPageChange={next => navigate(view, next)} />}
        <div className={styles.toolbar}>
          <p className={styles.schedule}>{config.nightly ? `夜间计划每天 ${config.time}（北京时间）${data.automaticAvailable ? "开始" : " · 本地自动调度已关闭"}` : "夜间测评未启用"}</p>
          <div className={styles.actions}>
            {data.canManage && !setupPrimary && <Button variant="ghost" size="sm" onClick={() => openDialog("settings")}>专项设置</Button>}
            {data.canManage && <Button variant="ghost" size="sm" onClick={() => void openRecords(1)}>训练提交记录</Button>}
            <Button variant="ghost" size="sm" onClick={reload}>刷新题库</Button>
          </div>
        </div>
      </> : <>
        <div className={styles.toolbar}><h2>测评记录</h2><Button variant="ghost" onClick={reload}>刷新记录</Button></div>
        {data.records?.items.length ? <ul className={styles.list} aria-label="MOE 测评记录">
          {data.records.items.map(batch => batch.trigger === "single" ? <li className={styles.row} key={batch.id}>
            <div className={styles.rowInfo}><Link className={styles.title} href={appendFrom(`/runs/${batch.id}`, ownPath)}>{moeQuestionTitle(batch.question, batch.taskType)}</Link>
              <p className={styles.muted}>{formatDateTime(batch.createdAt)} · 单题测评</p></div>
            <OutcomeLabel outcome={batch.outcome} />
            <Button variant="secondary" size="sm" href={appendFrom(`/runs/${batch.id}`, ownPath)}>查看运行</Button>
          </li> : <li className={styles.row} key={batch.id}>
            <div className={styles.rowInfo}><strong>{batch.date} · {batch.trigger === "nightly" ? "夜间测评" : "手动测评"}</strong>
              <p className={styles.muted}>{formatDateTime(batch.createdAt)} · {batch.count ?? 0} 道 · {batch.state === "completed" ? "已完成" : "运行中"}</p></div>
            <Button variant="secondary" size="sm" href={appendFrom(`/moe/batches/${batch.id}`, ownPath)}>查看{batch.state === "completed" ? "结论" : "进度"}</Button>
          </li>)}
        </ul> : <EmptyState state="empty" title={historyPage > 1 ? "这一页没有测评记录" : "还没有专项测评记录"} description={historyPage > 1 ? undefined : "从专项题库发起测评后，在这里查看每道题的得分、未达标原因和改进建议。"} action={historyPage === 1 ? <Button variant="secondary" onClick={() => navigate("questions")}>返回专项题库</Button> : undefined} />}
        {(historyPage > 1 || data.records?.hasNext) && <div className={styles.actions}>
          <Button variant="secondary" disabled={historyPage === 1} onClick={() => navigate(view, page, historyPage - 1)}>上一页</Button>
          <Button variant="secondary" disabled={!data.records?.hasNext} onClick={() => navigate(view, page, historyPage + 1)}>下一页</Button>
        </div>}
      </>}
      </div>
      {signalBusy && <p className={styles.muted}>正在生成训练建议…</p>}
        <TrainingSignalDialog key={signals?.items[0]?.questionId || "none"} signals={signals} error={signalError} canSend={data.canManage} catalog={catalog} onSend={sendQuestionSignal} onSaveMapping={saveQuestionMapping} onClose={() => { setSignals(null); setSignalError(""); }} />
      {recordsOpen && <Dialog open onClose={() => setRecordsOpen(false)} title="训练提交记录"
        description="状态为提交时记录，可点“刷新状态”同步平台最新进度；审批与训练详情请到 Physics MoE RSI 审批台查看。"
        footer={<><Button variant="secondary" disabled={recordsBusy} onClick={() => void refreshRecords()}>{recordsBusy ? "刷新中…" : "刷新状态"}</Button><Button variant="secondary" disabled={!records || records.page <= 1 || recordsBusy} onClick={() => void openRecords((records?.page || 1) - 1)}>上一页</Button><Button variant="secondary" disabled={!records?.hasNext || recordsBusy} onClick={() => void openRecords((records?.page || 1) + 1)}>下一页</Button><Button variant="primary" onClick={() => setRecordsOpen(false)}>关闭</Button></>}>
        {recordsError && <InlineAlert tone="danger">{recordsError}</InlineAlert>}
        {recordsBusy && !records && <EmptyState state="loading" compact title="正在读取提交记录…" />}
        {records?.items.length ? <ul className={styles.recordsList}>{records.items.map(record => <li className={styles.recordRow} key={record.eventId}>
          <div className={styles.recordHead}><strong>{moeQuestionTitle(record.question || record.questionId)}</strong><span className={styles.muted}>{recordStatusLabels[record.status] || record.status}</span></div>
          <p className={styles.muted}>{formatDateTime(record.createdAt)} · {record.kind === "new_physics" ? "新增专家" : record.kind === "model_quality" ? "微调" : record.kind} · 提案 {record.proposalId}</p>
          {record.status === "published" && <div><Button variant="secondary" size="sm" href={questionHref({ questionId: record.questionId, datasetVersion: record.datasetVersion }, "/moe")}>查看题目并重测</Button></div>}
        </li>)}</ul> : !recordsBusy && <EmptyState state="empty" title="还没有训练提交记录" description="在未达标题目的训练建议里确认发送后会出现在这里。" />}
      </Dialog>}
      {dialog === "import" && <ImportDialog data={data} onClose={() => setDialog(null)} onRecognized={() => { setDialog(null); router.push("/moe/import"); }} onSaved={(count, note) => { setNote(note || `已上传 ${count} 道题，请在题目行打开「准备细则」。`); setDialog(null); navigate("questions", 1); reload(); }} />}
      {dialog === "settings" && <SettingsDialog data={data} onClose={() => setDialog(null)} onSaved={() => { setNote("专项设置已保存。"); setDialog(null); reload(); }} />}
      {dialog === "launch" && <ConfirmDialog open title="开始本轮测评？" description={`Physics MoE 将作答，${data.model} 按逐题细则评分。预计 ${data.queued} 道，以启动时的名单为准。`}
        onClose={() => setDialog(null)} onConfirm={() => void launch()} confirmLabel="开始测评" busy={launching}>{actionError && <InlineAlert tone="danger">{actionError}</InlineAlert>}</ConfirmDialog>}
    </>}
  </div>;
}

const activeBatch = (batch: BatchDetail) => batch.state === "active";

export function MoeBatchDetail({ batchId, backHref }: { batchId: string; backHref: string }) {
  const [refresh, setRefresh] = useState(0);
  const ownPath = appendFrom(`/moe/batches/${batchId}`, backHref);
  const { data, error } = useData<BatchDetail>(`/batches/${encodeURIComponent(batchId)}`, refresh, activeBatch);
  return <div className={styles.workspace}>
    <header className={styles.header}>
      <div><h1>MOE 测评结论</h1>{data && <p>{data.date} · {data.trigger === "nightly" ? "夜间测评" : "手动测评"} · {data.state === "completed" ? "已完成" : "进行中"}</p>}</div>
      <div className={styles.actions}><Button variant="secondary" href={backHref}>{new URLSearchParams(backHref.split("?")[1]).get("tab") === "history" ? "返回测评记录" : "返回专项题库"}</Button><Button variant="secondary" onClick={() => setRefresh(value => value + 1)}>刷新</Button></div>
    </header>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    {!data && !error && <EmptyState state="loading" title="正在读取本轮结果…" />}
    {data && <>
      <p className={styles.muted}>本轮合格线 {data.settings.config.passScore} 分 · 专项配置第 {data.settings.version} 版{data.settings.config.requireCritical && " · 关键验收项需通过"}</p>
      <div className={styles.metrics}>
        <div><strong>{data.counts.total}</strong><span>本轮题目（新题 {data.counts.new}，重跑 {data.counts.retry}）</span></div>
        <div><strong>{data.counts.passed}</strong><span>本轮达标</span></div>
        <div><strong>{data.counts.below}</strong><span>未达标</span></div>
        <div><strong>{data.counts.failed + data.counts.unscored + data.counts.cancelled}</strong><span>失败、取消或待复核</span></div>
        {data.counts.pending > 0 && <div><strong>{data.counts.pending}</strong><span>本轮待完成</span></div>}
      </div>
      {!data.counts.total && <EmptyState state="empty" title="本轮没有待测题" description="新题和未达标题在标准确认后进入下一轮。" />}
      <div className={styles.batchColumns}>
        {[data.items.slice(0, Math.ceil(data.items.length / 2)), data.items.slice(Math.ceil(data.items.length / 2))].map((column, columnIndex) => (
          <ul className={styles.list} key={columnIndex} aria-label={columnIndex === 0 ? "本轮题目结果（左列）" : "本轮题目结果（右列）"}>
            {column.map(item => {
              const title = moeQuestionTitle(item.question, item.taskType);
              return <li className={styles.row} key={`${item.questionId}/${item.datasetVersion}`}>
                <div className={styles.rowInfo}>
                  <Link className={styles.title} href={questionHref(item, ownPath)} title={title}>{title}</Link>
                  <p className={styles.muted}>{item.reason === "new" ? "首测" : "重跑"}{item.previousScore !== null && ` · 上次 ${item.previousScore} 分`}
                    {(item.outcome.repeatCount || 0) > 1 && ` · 同一验收项连续 ${item.outcome.repeatCount} 轮未通过`}</p>
                  {item.outcome.status !== "passed" && item.outcome.reason && <p className={styles.reason}>{item.outcome.status === "below" && belowCauseText(item.outcome) && <strong className={styles.causeLabel}>{belowCauseText(item.outcome)}</strong>}{item.outcome.issue && <strong>{item.outcome.issue} </strong>}{item.outcome.reason}</p>}
                  {item.outcome.status === "below" && item.outcome.suggestion && <p className={styles.reason}>{item.outcome.suggestion}</p>}
                </div>
                <OutcomeLabel outcome={item.outcome} judges={item.judges} />
                {item.outcome.runId && <div className={styles.batchActions}>
                  {item.outcome.needsReview && <Link href={appendFrom(`/runs/${encodeURIComponent(item.outcome.runId)}?review=1`, ownPath)} className="secondary-button">处理复核</Link>}
                  <Link href={appendFrom(`/runs/${encodeURIComponent(item.outcome.runId)}`, ownPath)} className="secondary-button">查看运行</Link>
                </div>}
              </li>;
            })}
          </ul>
        ))}
      </div>
    </>}
  </div>;
}
