"use client";

import { explainError, MoeRequestError, request, post, useData } from "@/lib/moe-client";
import { usePendingApprovalCount } from "@/lib/moe-pending-count";
import { RescoreButton } from "@/components/rescore-button";
import { formatJudgeScore } from "@/components/score-inline";
import { MoePendingBadge } from "@/components/moe-pending-badge";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BackLink, Button, Checkbox, ConfirmDialog, Dialog, EmptyState, InlineAlert, Input, Pagination, Tabs, Textarea, tabButtonId, tabPanelId } from "@/components/ui";
import { BackArrowIcon } from "@/components/ui/icons";
import { formatDateTime } from "@/components/batch-ui";
import { MoeSingleRunButton } from "@/components/moe-single-run-button";
import { moeQuestionCardTitle, moeQuestionTitle } from "@/lib/moe-question";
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
type JudgeSummary = { status?: string | null; total?: number | null; reviewCount?: number; mode?: string | null; contentQuality?: number | null;
  performance?: Array<{ name: string; value: string; unit?: string; verified?: boolean }> | null };
type RunSnapshot = { attemptId?: string | null; outputCleared?: boolean; runId: string; status: string; executionStatus?: string | null; startedAt?: string | null; finishedAt?: string | null;
  judges?: { deepSeekScore?: JudgeSummary; qwenScore?: JudgeSummary } | null; review?: { decision?: string | null } | null };
type ScoredRun = RunSnapshot & { outcome?: Outcome | null };
type Question = QuestionRef & { question: string; domainKey: string | null; standardId: string | null; taskType?: string | null; inBatch?: boolean;
  selection?: "needs_standard" | "new" | "retry" | "passed" | "in_progress" | "scored" | null; outcome: Outcome | null;
  timing?: { startedAt: string | null; finishedAt: string | null } | null;
  latest?: RunSnapshot | null; scored?: ScoredRun | null; history?: RunSnapshot[] };
type Batch = { id: string; date: string; trigger: "manual" | "nightly"; state: "active" | "completed"; createdAt: string; finishedAt: string | null; count?: number; settings: VersionedSettings };
type SingleRun = { id: string; trigger: "single"; createdAt: string; question: string; taskType: string | null; outcome: Outcome };
type Catalog = {
  settings: VersionedSettings; storageReady: boolean; automaticAvailable: boolean; scoringAvailable: boolean; canRescore?: boolean; serviceAvailable?: boolean;
  domains: Record<string, string>; model: string; canManage: boolean; canUpload: boolean; testSet: string; maxQuestionLength: number;
  questions: Question[]; total: number; queued: number; records?: { items: (Batch | SingleRun)[]; hasNext: boolean }; active: { id: string | null } | null;
  runningSingles?: number; scoredWithoutThreshold?: number;
  queueBreakdown?: { first: number; retry: number } | null; awaitingStandards?: number; nextStandard?: QuestionRef | null;
};
type BatchDetail = Batch & {
  counts: Record<"total" | "new" | "retry" | "passed" | "below" | "failed" | "unscored" | "cancelled" | "pending", number>;
  items: Array<{ questionId: string; datasetVersion: string; question: string; taskType?: string | null; reason: "new" | "retry"; previousScore: number | null; judges?: { deepSeekScore?: JudgeSummary; qwenScore?: JudgeSummary } | null; outcome: Outcome }>;
};
type ProposalRecord = { eventId: string; questionId: string; datasetVersion: string; batchId: string | null; kind: string;
  proposalId: string; status: string; submittedBy: string | null; createdAt: string; question: string | null };
type ProposalList = { page: number; hasNext: boolean; items: ProposalRecord[] };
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


const pendingKey = "evaluation-moe-pending-launch";
const labels: Record<string, string> = { passed: "已达标", below: "未达标", failed: "执行失败", unscored: "待复核", scored: "已评分，未设合格线",
  not_run: "待派发", queued: "排队中", running: "运行中", scoring: "评分中", cancelled: "已取消" };
const reviewLabels: Record<string, string> = { accepted: "已复核·采信", passed: "已复核·达标", below: "已复核·未达标", retest: "已复核·重测", standard_issue: "已复核·标准有误" };
const modeLabels: Record<string, string> = { model_inference: "模型直接推理", code_execution: "写代码执行", model_training: "训练模型", mixed: "推理与代码/训练混合", unclear: "无法判断" };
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
const pollCatalog = (catalog: Catalog) => Boolean(catalog.active || catalog.runningSingles || catalog.questions.some(q => q.scored?.status === "scoring") || catalog.records?.items.some(item =>
  item.trigger === "single" && ["queued", "running", "scoring"].includes(item.outcome.status)));

function workspaceHref(view: string, page: number, historyPage: number) {
  return "/moe" + listQuery({ tab: view === "history" ? view : undefined, page: page > 1 ? page : undefined, historyPage: historyPage > 1 ? historyPage : undefined });
}
function questionHref(question: QuestionRef, from: string, standards = false) {
  return appendFrom(`/question-bank/${encodeURIComponent(question.questionId)}${listQuery({ datasetVersion: question.datasetVersion, tab: standards ? "standards" : undefined })}`, from);
}
function questionRecordsHref(question: QuestionRef, from: string) {
  return appendFrom(`/question-bank/${encodeURIComponent(question.questionId)}${listQuery({ datasetVersion: question.datasetVersion, tab: "records" })}`, from);
}

function OutcomeLabel({ outcome, retry = false, judges = null }: { outcome: Outcome; retry?: boolean; judges?: { deepSeekScore?: JudgeSummary; qwenScore?: JudgeSummary } | null }) {
  const isReference = outcome.status === "unscored" && outcome.score !== null;
  const showDuration = outcome.runId && outcome.timing !== undefined && !["not_run", "queued", "running", "scoring"].includes(outcome.status);
  const duration = showDuration ? formatRunTotalDuration(outcome.timing) : null;
  const ds = judgeTotal(judges?.deepSeekScore); const qw = judgeTotal(judges?.qwenScore);
  const mode = judges?.deepSeekScore?.mode || judges?.qwenScore?.mode || null;
  const contentScores = [judges?.deepSeekScore?.contentQuality, judges?.qwenScore?.contentQuality].filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const contentQuality = contentScores.length ? Math.round(contentScores.reduce((sum, value) => sum + value, 0) / contentScores.length) : null;
  const acceptedUncertain = outcome.reviewDecision === "accepted" && outcome.status === "unscored";
  return <div className={styles.rowStatus}>
    {judges && <span className={styles.judgeInline}>DS {ds ?? "—"} / QW {qw ?? "—"}</span>}
    {mode && <span className={styles.muted}>{modeLabels[mode] || "输出方式未知"}</span>}
    {contentQuality !== null && <span className={styles.muted}>内容质量 {contentQuality}</span>}
    <span className={styles.status} data-status={outcome.status}>
      {!judges && (outcome.score === null ? "" : `${outcome.score} / 100${isReference ? "（参考）" : ""} · `)}{acceptedUncertain ? "已采信·待补证" : labels[outcome.status] || "状态未知"}
    </span>
    {showDuration && <span className={styles.muted}>{duration ? `总耗时 ${duration}` : "总耗时未记录"}</span>}
    {outcome.needsReview && <span className={styles.muted}>有复核项</span>}
    {outcome.reviewDecision && !acceptedUncertain && <span className={styles.reviewTag}>{reviewLabels[outcome.reviewDecision] || "已复核"}</span>}
    {retry && <span className={styles.muted}>待复测</span>}
  </div>;
}

function questionCardStatus(item: Question) {
  const { outcome, selection } = item;
  if (selection === "in_progress") return { label: outcome?.status === "queued" ? "排队中" : outcome?.status === "scoring" ? "正在评分" : "正在测评" };
  if (item.inBatch) return { label: "本轮待测" };
  if (selection === "needs_standard") return { label: "待确认评分标准", tone: "needs_standard" };
  if (selection === "new") return { label: "等待首次测评" };
  if (selection === "retry") {
    const reasons: Record<string, string> = {
      unscored: "上次评分不足以判断是否通过。", below: "上次测评未通过。",
      failed: "上次测评未能完成。", cancelled: "上次测评已取消。",
    };
    const note = outcome?.reviewDecision === "standard_issue" ? "评分标准需要调整。"
      : outcome?.reviewDecision === "retest" ? undefined : reasons[outcome?.status || ""];
    return { label: "下轮再测", tone: "unscored", note };
  }
  if (selection === "passed" || outcome?.status === "passed") return { label: "已通过", tone: "passed" };
  if (selection === "scored" || outcome?.status === "scored") return { label: "已评分", note: "本次测评未设合格线。" };
  return { label: "暂无可见结果", tone: "cancelled" };
}

function QuestionCard({ item, data, ownPath, reload }: { item: Question; data: Catalog; ownPath: string; reload: () => void }) {
  const title = moeQuestionCardTitle(item.question, item.taskType);
  const status = questionCardStatus(item);
  const scoreRun = item.scored ?? item.latest;
  const scoreLabel = scoreRun?.startedAt ? `最近一次评分 · ${formatDateTime(scoreRun.startedAt)}` : "模型评分";
  const unavailable = !item.standardId ? "请先确认评分细则" : !data.serviceAvailable ? "Physics MoE 尚未配置" : !data.scoringAvailable ? "评分模型尚未配置" : undefined;
  const reviewRun = item.scored?.outcome?.needsReview ? item.scored.runId : item.outcome?.needsReview ? item.outcome.runId : null;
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
      <Link className={`${styles.title} ${styles.cardTitle}`} href={questionHref(item, ownPath)} title={title}>{title}</Link>
      <span className={styles.conclusion} data-status={status.tone}>{status.label}</span>
    </div>
    <div className={styles.cardScores} role="group" aria-label={scoreLabel} title={scoreLabel}>
      {([["DeepSeek", "deepSeekScore"], ["千问", "qwenScore"]] as const).map(([name, key]) => {
        const judge = scoreRun?.judges?.[key];
        const retry = key === "qwenScore" && judge?.status === "failed" && scoreRun?.status === "done" && !scoreRun.outputCleared;
        const total = judge?.status === "ready" ? judgeTotal(judge) : null;
        return <div className={styles.cardJudge} key={key}>
          <div className={styles.judgeHeading}>{name}</div>
          {total !== null && total >= 0 && total <= 100 ? <div className={styles.cardScoreValue}>{total}<small> / 100</small></div>
            : <div className={styles.scoreStateRow}>
              <span className={styles.cardScoreState} data-failed={judge?.status === "failed"}>{formatJudgeScore(judge?.status ? { status: judge.status, total: judge.total } : undefined)}</span>
              {retry && data.canRescore && data.scoringAvailable && <RescoreButton key={scoreRun.runId} runId={scoreRun.runId} judge="qwenScore" allowed
                revision={scoreRun.attemptId || scoreRun.runId} onRefresh={reload} className={styles.retryScore} />}
            </div>}
        </div>;
      })}
    </div>
    {status.note && <p className={styles.muted}>{status.note}</p>}
    <div className={styles.questionCardFoot}>
      <Link className={styles.recordsLink} href={questionRecordsHref(item, ownPath)} aria-label={`查看测评记录 · ${title}`}>
        测评记录<BackArrowIcon width={13} height={13} />
      </Link>
      <CardMenu menuLabel={`题目操作 · ${title}`} items={[
        item.inBatch && data.active?.id
          ? { label: "查看本轮进度", href: appendFrom(`/moe/batches/${data.active.id}`, ownPath) }
          : item.selection === "in_progress" && item.outcome?.runId
            ? { label: "查看单题进度", href: appendFrom(`/runs/${item.outcome.runId}`, ownPath) }
            : data.canManage
              ? { label: "单题测评", node: <MoeSingleRunButton questionId={item.questionId} datasetVersion={item.datasetVersion} title={title} from={ownPath} disabledReason={unavailable} onRefresh={reload} triggerClassName={styles.cardMenuItem} /> }
              : null,
        { label: item.standardId || !data.canUpload ? "查看细则" : "准备细则", href: questionHref(item, ownPath, true) },
        ...(reviewRun ? [{ label: "核对评分", href: appendFrom(`/runs/${encodeURIComponent(reviewRun)}?review=1`, ownPath) }] : []),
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

function ApprovalQueueLink() {
  const count = usePendingApprovalCount();
  return <Link href="/moe/approvals" className={styles.approvalLink}>
    提案审批<MoePendingBadge count={count} />
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h15m-6-6 6 6-6 6" /></svg>
  </Link>;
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
  const [records, setRecords] = useState<ProposalList | null>(null);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [recordsBusy, setRecordsBusy] = useState(false);
  const [recordsError, setRecordsError] = useState("");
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
      <div><div className={styles.headingLinks}><h1>MOE 专项</h1>{data?.canManage && <ApprovalQueueLink />}</div>
        {data?.storageReady && <p className={styles.byline}>Physics MoE 作答 · {data.model} 评分</p>}</div>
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
          <h2>题目 <span className={styles.count}>{data.total}</span></h2>
          <div className={styles.actions}>
            {data.canUpload && data.total > 0 && <Button variant="secondary" onClick={() => openDialog("import")}>上传题目</Button>}
          </div>
        </div>
        {data.questions.length > 0 && <ul className={styles.cardGrid} aria-label="MOE 专项题目">
          {data.questions.map(item => <QuestionCard key={`${item.questionId}/${item.datasetVersion}`} item={item} data={data} ownPath={ownPath} reload={reload} />)}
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
      {recordsOpen && <Dialog open onClose={() => setRecordsOpen(false)} title="训练提交记录"
        description="保留本站以往提交的记录。打开提案可查看 MoE 当前阶段。"
        footer={<><Button variant="secondary" disabled={recordsBusy} onClick={() => void refreshRecords()}>{recordsBusy ? "刷新中…" : "刷新状态"}</Button><Button variant="secondary" disabled={!records || records.page <= 1 || recordsBusy} onClick={() => void openRecords((records?.page || 1) - 1)}>上一页</Button><Button variant="secondary" disabled={!records?.hasNext || recordsBusy} onClick={() => void openRecords((records?.page || 1) + 1)}>下一页</Button><Button variant="primary" onClick={() => setRecordsOpen(false)}>关闭</Button></>}>
        {recordsError && <InlineAlert tone="danger">{recordsError}</InlineAlert>}
        {recordsBusy && !records && <EmptyState state="loading" compact title="正在读取提交记录…" />}
        {records?.items.length ? <ul className={styles.recordsList}>{records.items.map(record => <li className={styles.recordRow} key={record.eventId}>
          <div className={styles.recordHead}><strong>{moeQuestionTitle(record.question || record.questionId)}</strong><span className={styles.muted}>{recordStatusLabels[record.status] || record.status}</span></div>
          <p className={styles.muted}>{formatDateTime(record.createdAt)} · {record.kind === "new_physics" ? "新增专家" : record.kind === "model_quality" ? "微调" : record.kind} · <Link href={`/moe/approvals?proposal=${encodeURIComponent(record.proposalId)}`}>查看提案 {record.proposalId}</Link></p>
          {record.status === "published" && <div><Button variant="secondary" size="sm" href={questionHref({ questionId: record.questionId, datasetVersion: record.datasetVersion }, "/moe")}>查看题目并重测</Button></div>}
        </li>)}</ul> : !recordsBusy && <EmptyState state="empty" title="还没有训练提交记录"  />}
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
      <div className={styles.actions}><BackLink href={backHref}>{new URLSearchParams(backHref.split("?")[1]).get("tab") === "history" ? "返回测评记录" : "返回专项题库"}</BackLink><Button variant="secondary" onClick={() => setRefresh(value => value + 1)}>刷新</Button></div>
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
            {item.outcome.runId && <div className={styles.batchActions}>
              {item.outcome.needsReview && <Link href={appendFrom(`/runs/${encodeURIComponent(item.outcome.runId)}?review=1`, ownPath)} className="secondary-button">处理复核</Link>}
              <Link href={appendFrom(`/runs/${encodeURIComponent(item.outcome.runId)}`, ownPath)} className="secondary-button">查看运行</Link>
            </div>}
          </li>;
        })}
      </ul>
    </>}
  </div>;
}
