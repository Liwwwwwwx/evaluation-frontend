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
type SignalItem = { questionId: string; datasetVersion: string; title: string; mappingReady: boolean; payload: { kind: string; event_id: string; case_id: string; expert_ref: string; metrics: Record<string, number>; rationale: string } };
type SignalPreview = { batchId: string; date: string; mappingReady: boolean; note: string; items: SignalItem[] };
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
function belowCauseText(outcome: Outcome) {
  if (outcome.cause === "score") return `低于合格线${typeof outcome.passScore === "number" ? `（${outcome.passScore} 分）` : ""}。`;
  if (outcome.cause === "critical") return "关键要求未全部满足。";
  if (outcome.cause === "criteria") return "关键准则缺失。";
  if (outcome.cause === "review") return "人工复核判定。";
  return "";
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

function TrainingSignalDialog({ signals, error, onClose }: { signals: SignalPreview | null; error: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!signals?.items.length) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(signals.items.map(item => item.payload), null, 2));
      setCopied(true);
    } catch { /* 复制失败时保留 JSON 供手动选择。 */ }
  }
  if (!signals) return null;
  return <Dialog open onClose={onClose} title="训练建议预览" description={signals.note}
    footer={<><Button variant="secondary" onClick={onClose}>关闭</Button><Button variant="primary" disabled={!signals.items.length} onClick={() => void copy()}>{copied ? "已复制" : "复制 JSON"}</Button></>}>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    {!signals.mappingReady && signals.items.length > 0 && <InlineAlert tone="warning">本题尚未配置平台算例或专家，预览中保留占位符；确认映射后再发送。</InlineAlert>}
    {signals.items.length ? <ul className={styles.signalList}>{signals.items.map(item => <li className={styles.signalItem} key={item.questionId}>
      <div className={styles.signalHead}><strong>{item.title}</strong><span className={styles.muted}>{item.payload.kind === "new_physics" ? "新增专家 · 首次提交" : `微调 · ${item.mappingReady ? "映射已配置" : "映射待配置"}`}</span></div>
      <pre className={styles.signalJson}>{JSON.stringify(item.payload, null, 2)}</pre>
    </li>)}</ul> : <EmptyState state="empty" title="没有需要发送的题目" description={signals.note || "只发送未达标的题目。"} />}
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
  const statusText = conclusion ? labels[conclusion.status] || "状态未知" : !item.standardId ? "待确认细则" : "待首测";
  const statusTone = conclusion?.status || (item.standardId ? "new" : "needs_standard");
  const duration = formatRunTotalDuration(scored ? { startedAt: scored.startedAt || null, finishedAt: scored.finishedAt || null } : item.timing);
  const latestNote = latest && scored && latest.runId !== scored.runId ? ` · 最新 ${formatDateTime(latest.startedAt || null)} ${labels[latest.status] || "未评分"}` : "";
  return <li className={styles.questionCard}>
    <div className={styles.questionCardHead}>
      <div className={styles.questionCardTitle}><Link className={styles.title} href={questionHref(item, ownPath)} title={title}>{title}</Link>
        {preview && <p className={styles.questionPreview}>{preview}</p>}
        <p className={styles.muted}>{[item.domainKey ? data.domains[item.domainKey] || item.domainKey : "", item.standardId ? "细则已确认" : "待确认细则"].filter(Boolean).join(" · ")}</p></div>
      <div className={styles.conclusionWrap}><span className={styles.conclusion} data-status={statusTone}>{statusText}</span>
        {conclusion?.reviewDecision && <span className={styles.reviewTag}>{reviewLabels[conclusion.reviewDecision] || "已复核"}</span>}</div>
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
      <div className={styles.historyHead}><strong>最近 5 次</strong>{item.selection === "retry" && <span className={styles.retryTag}>待复测</span>}</div>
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
      <span className={styles.muted}>{displayRun?.startedAt ? `${scored ? "最近有评分" : "最近"} ${formatDateTime(displayRun.startedAt)}` : item.timing?.startedAt ? `最近 ${formatDateTime(item.timing.startedAt)}` : "尚未运行"}{duration ? ` · ${duration}` : ""}{latestNote}</span>
      <div className={styles.actions}>
        {data.canManage && <Button variant="secondary" size="sm" onClick={() => onOpenSignals(item)}>训练建议</Button>}
        {displayRun && conclusion?.needsReview && <Button variant="secondary" size="sm" href={appendFrom(`/runs/${encodeURIComponent(displayRun.runId)}?review=1`, ownPath)}>处理复核</Button>}
        {item.inBatch && data.active?.id ? <Button variant="secondary" size="sm" href={appendFrom(`/moe/batches/${data.active.id}`, ownPath)}>查看本轮进度</Button>
          : item.selection === "in_progress" && item.outcome?.runId ? <Button variant="secondary" size="sm" href={appendFrom(`/runs/${item.outcome.runId}`, ownPath)}>查看单题进度</Button>
          : data.canManage && <MoeSingleRunButton questionId={item.questionId} datasetVersion={item.datasetVersion} title={title} from={ownPath} disabledReason={unavailable} onRefresh={reload} />}
        <Button variant="secondary" size="sm" href={questionHref(item, ownPath, true)} aria-label={`${item.standardId || !data.canUpload ? "查看" : "准备"}评分细则 · ${title}`}>{item.standardId || !data.canUpload ? "查看细则" : "准备细则"}</Button>
      </div>
    </div>
  </li>;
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
        <TrainingSignalDialog key={signals?.items[0]?.questionId || "none"} signals={signals} error={signalError} onClose={() => { setSignals(null); setSignalError(""); }} />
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
      <ul className={styles.list} aria-label="本轮题目结果">
        {data.items.map(item => {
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
            {item.outcome.runId && <>
              {item.outcome.needsReview && <Link href={appendFrom(`/runs/${encodeURIComponent(item.outcome.runId)}?review=1`, ownPath)} className="secondary-button">处理复核</Link>}
              <Link href={appendFrom(`/runs/${encodeURIComponent(item.outcome.runId)}`, ownPath)} className="secondary-button">查看运行</Link>
            </>}
          </li>;
        })}
      </ul>
    </>}
  </div>;
}
