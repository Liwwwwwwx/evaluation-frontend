"use client";

import { useActionMessage } from "@/components/ui/action-message";
import { useAuth } from "@/components/auth-gate";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Switch } from "antd";
import { BackLink, Button, Dialog, EmptyState, InlineAlert, Select, Textarea } from "@/components/ui";
import { createRequestKey } from "@/lib/request-key";
import { describeError } from "@/lib/error-message";
import styles from "./open-tests.module.css";

type OpenTestSet = { id: string; name: string; description: string; questionCount?: number; lastBatchAt?: string | null };
type OpenTestAccess = { canRunSingle: boolean; canRunBatch: boolean; canEdit: boolean };
type Question = { id: string; ordinal: string; scenario: string; prompt: string; acceptance: string; evidence: string; enabled?: boolean };
type JudgeScore = { status: string | null; total: string | number | null; qualification?: string | null; error?: string | null } | null;
type RunSummary = { status: string; executionStatus?: string | null; error?: string | null; deepSeekScore?: JudgeScore; qwenScore?: JudgeScore; startedAt?: string | null; finishedAt?: string | null };
type BatchItem = { questionId: string; ordinal: string; scenario: string; question: string; status: string; runId: string | null; error?: string | null; run?: RunSummary | null };
type Batch = { id: string; setId: string; serviceKey: string; concurrency: number; state: string; error?: string | null; createdAt: string; items: BatchItem[] };

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "请求失败");
  return data as T;
}

const runStateLabels: Record<string, string> = { queued: "排队中", running: "运行中", scoring: "评分中", done: "已完成", error: "失败", cancelled: "已取消", paused: "已暂停" };

type PendingRequest = { key: string; body: string; at: number };
function readPending(storageKey: string): PendingRequest | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) || "null");
    return value && typeof value.key === "string" && /^[\x21-\x7e]{1,128}$/.test(value.key) && typeof value.body === "string" ? value : null;
  } catch { return null; }
}
function writePending(storageKey: string, value: PendingRequest) {
  try { sessionStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* 存储不可用时仍允许单次重试。 */ }
}
function clearPending(storageKey: string) {
  try { sessionStorage.removeItem(storageKey); } catch { /* 忽略。 */ }
}

function itemState(item: BatchItem) {
  if (!item.runId) return { label: item.status === "error" ? "派发失败" : "待派发", tone: "error" as const };
  const status = item.run?.status || item.status;
  return { label: runStateLabels[status] || status || "未知", tone: ["error", "cancelled"].includes(status) ? "error" as const : status === "done" ? "success" as const : "processing" as const };
}

function judgeTotal(score: JudgeScore) {
  if (!score) return null;
  const raw = score.total;
  if (typeof raw !== "number" && typeof raw !== "string") return null;
  if (typeof raw === "string" && !raw.trim()) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function passLabel(item: BatchItem) {
  const deepseek = judgeTotal(item.run?.deepSeekScore ?? null);
  const qwen = judgeTotal(item.run?.qwenScore ?? null);
  if (deepseek === null || qwen === null) return null;
  return deepseek >= 80 && qwen >= 80;
}

function ItemResult({ item, onRetry, busy }: { item: BatchItem; onRetry?: () => void; busy: boolean }) {
  const state = itemState(item);
  const pass = passLabel(item);
  const failed = item.status === "error" || ["error", "cancelled"].includes(item.run?.status || "");
  return <div className={styles.resultLine}>
    <span className={styles.statusPill} data-tone={state.tone}><span className={styles.statusDot} aria-hidden="true" />{state.label}</span>
    <span className={styles.scoreChip}>DeepSeek<b>{judgeTotal(item.run?.deepSeekScore ?? null) ?? "—"}</b></span>
    <span className={styles.scoreChip}>Qwen<b>{judgeTotal(item.run?.qwenScore ?? null) ?? "—"}</b></span>
    {pass !== null && <span className={pass ? styles.pass : styles.fail}>{pass ? "已通过" : "未通过"}</span>}
    {item.runId && <Link className={styles.runLink} href={`/runs/${encodeURIComponent(item.runId)}`}>运行详情 →</Link>}
    {failed && onRetry && <button type="button" className={styles.textButton} disabled={busy} onClick={onRetry}>重跑</button>}
  </div>;
}

export function OpenTestHome() {
  const [setId, setSetId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    jsonRequest<{ items: OpenTestSet[] }>("/api/evaluation/unified/open-tests", { signal: controller.signal })
      .then(data => {
        const first = Array.isArray(data.items) ? data.items[0] : null;
        if (first) setSetId(first.id);
      })
      .catch(reason => { if (!controller.signal.aborted) setError(describeError(reason, "读取开放式测试失败")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);
  if (setId) return <OpenTestDetail setId={setId} />;
  return <section className={styles.page}>
    <BackLink href="/question-bank">返回题库</BackLink>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    {loading && !error && <p className={styles.muted} role="status">正在读取测试集…</p>}
    {!loading && !error && <EmptyState title="还没有开放式测试集" description="执行导入脚本后可在这里看到题库。" />}
  </section>;
}

export function OpenTestDetail({ setId, questionId, backHref = "/question-bank" }: { setId: string; questionId?: string; backHref?: string }) {
  const router = useRouter();
  const { user } = useAuth();
  const legacyWrite = Boolean(user.permissions?.includes("team-services:write") && !user.evaluationAccess);
  const [access, setAccess] = useState<OpenTestAccess>({ canRunSingle: false, canRunBatch: false, canEdit: false });
  const [set, setSet] = useState<OpenTestSet | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [error, setError] = useState("");
  const showMessage = useActionMessage();
  const [loading, setLoading] = useState(true);
  const [concurrency, setConcurrency] = useState("2");
  const [openCreate, setOpenCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Question | null>(null);
  const [editPrompt, setEditPrompt] = useState("");
  const [editAcceptance, setEditAcceptance] = useState("");
  const [editEvidence, setEditEvidence] = useState("");

  const loadSet = useCallback(async (signal?: AbortSignal) => {
    const data = await jsonRequest<{ set: OpenTestSet; questions: Question[]; batches: Batch[] } & Partial<OpenTestAccess>>(`/api/evaluation/unified/open-tests/${encodeURIComponent(setId)}`, { signal });
    setAccess({ canRunSingle: data.canRunSingle ?? legacyWrite, canRunBatch: data.canRunBatch ?? legacyWrite, canEdit: data.canEdit === true });
    setSet(data.set);
    setQuestions(Array.isArray(data.questions) ? data.questions : []);
    return Array.isArray(data.batches) ? data.batches : [];
  }, [legacyWrite, setId]);

  const loadBatch = useCallback(async (batchId: string, signal?: AbortSignal) => {
    const data = await jsonRequest<Batch>(`/api/evaluation/unified/open-tests/batches/${encodeURIComponent(batchId)}`, { signal });
    setBatch(data);
    return data;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    loadSet(controller.signal)
      .then(list => list[0]?.id ? loadBatch(list[0].id, controller.signal) : null)
      .catch(reason => { if (!controller.signal.aborted) setError(describeError(reason, "读取测试集失败")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [loadSet, loadBatch]);

  const active = Boolean(batch && (batch.state === "dispatching" || batch.items.some(item => !item.runId ? item.status !== "error" : ["queued", "running", "scoring"].includes(item.run?.status || ""))));
  useEffect(() => {
    if (!batch || !active) return;
    const timer = setInterval(() => { void loadBatch(batch.id).catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, [active, batch, loadBatch]);

  async function postIdempotent<T>(url: string, body: string, storageKey: string): Promise<T> {
    const pending = readPending(storageKey);
    const request = pending && pending.body === body ? pending : { key: createRequestKey(), body, at: Date.now() };
    writePending(storageKey, request);
    const response = await fetch(url, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "Idempotency-Key": request.key }, body: request.body });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500) clearPending(storageKey);
      throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "请求失败");
    }
    clearPending(storageKey);
    return data as T;
  }

  async function startBatch() {
    setBusy(true); setError("");
    const storageKey = `evaluation-open-test-batch:${setId}`;
    try {
      const body = JSON.stringify({ serviceKey: "advanced_research", mode: "batch", concurrency: Number(concurrency) || 2 });
      const data = await postIdempotent<{ batchId: string; state: string }>(`/api/evaluation/unified/open-tests/${encodeURIComponent(setId)}/batches`, body, storageKey);
      setOpenCreate(false);
      showMessage("success", "已发起整批测评，可在测评批次中查看。");
      await loadSet();
      await loadBatch(data.batchId);
    } catch (reason) {
      const retry = readPending(storageKey) ? " 上次结果未确认，再次点击会沿用同一请求。" : "";
      showMessage("error", `${describeError(reason, "发起批次失败")}${retry}`);
    } finally { setBusy(false); }
  }

  async function runOne(questionId: string) {
    setBusy(true); setError("");
    const storageKey = `evaluation-open-test-run:${setId}:${questionId}`;
    try {
      const data = await postIdempotent<{ runId: string }>(`/api/evaluation/unified/open-tests/${encodeURIComponent(setId)}/runs`, JSON.stringify({ questionId }), storageKey);
      router.push(`/runs/${encodeURIComponent(data.runId)}`);
    } catch (reason) {
      const retry = readPending(storageKey) ? " 上次结果未确认，再次点击会沿用同一请求。" : "";
      showMessage("error", `${describeError(reason, "发起单题测评失败")}${retry}`);
      setBusy(false);
    }
  }

  async function retryItem(questionId: string) {
    if (!batch) return;
    setBusy(true); setError("");
    try {
      await jsonRequest(`/api/evaluation/unified/open-tests/batches/${encodeURIComponent(batch.id)}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ questionId }),
      });
      showMessage("success", "已提交本题重跑请求");
      await loadBatch(batch.id);
    } catch (reason) { showMessage("error", describeError(reason, "重跑失败")); } finally { setBusy(false); }
  }

  function openEdit(question: Question) {
    setEditing(question); setEditPrompt(question.prompt || ""); setEditAcceptance(question.acceptance || ""); setEditEvidence(question.evidence || "");
  }

  async function saveEdit() {
    if (!editing) return;
    setBusy(true); setError("");
    try {
      await jsonRequest(`/api/evaluation/unified/open-tests/${encodeURIComponent(setId)}/questions/${encodeURIComponent(editing.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ prompt: editPrompt, acceptance: editAcceptance, evidence: editEvidence }),
      });
      showMessage("success", "验收要点已保存");
      setEditing(null);
      await loadSet();
    } catch (reason) { showMessage("error", describeError(reason, "保存验收要点失败")); } finally { setBusy(false); }
  }

  async function toggleEnabled(question: Question, enabled: boolean) {
    setBusy(true); setError("");
    try {
      await jsonRequest(`/api/evaluation/unified/open-tests/${encodeURIComponent(setId)}/questions/${encodeURIComponent(question.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ enabled }),
      });
      showMessage("success", enabled ? "题目已启用" : "题目已停用");
      setQuestions(current => current.map(item => item.id === question.id ? { ...item, enabled } : item));
    } catch (reason) { showMessage("error", describeError(reason, "更新参与状态失败")); } finally { setBusy(false); }
  }

  useEffect(() => {
    if (questionId && !loading) document.getElementById(`open-question-${questionId}`)?.focus({ preventScroll: false });
  }, [questionId, loading]);

  if (loading && !set) return <section className={styles.page}><p className={styles.muted} role="status">正在读取测试集…</p></section>;
  if (!set) return <section className={styles.page}><InlineAlert tone="danger">{error || "测试集不存在"}</InlineAlert></section>;

  const enabledCount = questions.filter(question => question.enabled !== false).length;

  return <section className={styles.page}>
    <header className={styles.head}>
      <div>
        <div className="question-library-heading"><BackLink href={backHref}>{questionId ? "返回全部题目" : "返回题库"}</BackLink><h1>{set.name}</h1></div>
        <p>{set.description || "暂无说明"}</p>
        <span className={styles.headMeta}>{enabledCount} 题参与整批 · 共 {questions.length} 题 · Mission 高级研究</span>
      </div>
      <div className={styles.toolbar}>
        <Button href="/batches?source=open&tab=batches" variant="secondary">在测评批次中查看 →</Button>
        {access.canRunBatch && <Button variant="primary" disabled={busy || !enabledCount} onClick={() => setOpenCreate(true)}>发起整批测评</Button>}
      </div>
    </header>
    {error && <InlineAlert tone="danger">{error}</InlineAlert>}

    <section className={styles.section}>
      <div className={styles.sectionHead}><h2>题目</h2><span className={styles.meta}>验收要点和应有证据只发送给 AI 评委</span></div>
      <div className={styles.questionList}>
        {questions.map(question => {
          const item = batch?.items.find(entry => entry.questionId === question.id);
          const enabled = question.enabled !== false;
          return <article id={`open-question-${question.id}`} tabIndex={-1} key={question.id} className={styles.questionCard} data-disabled={enabled ? undefined : true}>
            <div className={styles.questionHead}>
              <span className={styles.ordinal}>{question.ordinal}</span>
              <strong className={styles.scenario}>{question.scenario || "未命名场景"}</strong>
              <label className={styles.enable}>
                <Switch size="small" checked={enabled} disabled={busy || !access.canEdit} onChange={value => void toggleEnabled(question, value)} />
                参与整批
              </label>
              <div className={styles.cardActions}>
                {access.canRunSingle && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void runOne(question.id)}>单独测评</Button>}
                {access.canEdit && <Button size="sm" variant="secondary" disabled={busy} onClick={() => openEdit(question)}>编辑</Button>}
              </div>
            </div>
            <p className={styles.prompt}>{question.prompt}</p>
            <div className={styles.detailGrid}>
              <div className={styles.detailBlock}><span>验收要点</span><p>{question.acceptance || "待补"}</p></div>
              <div className={styles.detailBlock}><span>应有证据</span><p>{question.evidence || "待补"}</p></div>
            </div>
            {item && <ItemResult item={item} busy={busy} onRetry={access.canRunBatch ? () => void retryItem(item.questionId) : undefined} />}
          </article>;
        })}
      </div>
    </section>

    <Dialog open={openCreate && access.canRunBatch} onClose={() => setOpenCreate(false)} title="发起整批测评" busy={busy}
      footer={<><Button variant="secondary" disabled={busy} onClick={() => setOpenCreate(false)}>取消</Button><Button variant="primary" loading={busy} onClick={() => void startBatch()}>开始</Button></>}>
      <p className={styles.muted}>按当前参与整批的 {enabledCount} 道题逐条向 Mission 高级研究发起独立运行，单轮直接作答。</p>
      <Select label="并发" value={concurrency} onChange={setConcurrency} options={[1, 2, 3, 4, 5].map(value => ({ value: String(value), label: `${value}（上限 5）` }))} />
    </Dialog>

    <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? `编辑 ${editing.ordinal} · ${editing.scenario}` : "编辑"} busy={busy} className={styles.editDialog}
      footer={<><Button variant="secondary" disabled={busy} onClick={() => setEditing(null)}>取消</Button><Button variant="primary" loading={busy} onClick={() => void saveEdit()}>保存</Button></>}>
      <Textarea label="题面（发送平台的提示词）" rows={6} maxLength={500} value={editPrompt} onChange={event => setEditPrompt(event.target.value)} hint="8–500 字符；验收要点和应有证据不会随题面发送。" />
      <Textarea label="验收要点（AI 评分细则）" rows={5} maxLength={20000} value={editAcceptance} onChange={event => setEditAcceptance(event.target.value)} placeholder="例如：识别封装、热接触、环境与局部功率分布缺失……" />
      <Textarea label="应有证据" rows={4} maxLength={20000} value={editEvidence} onChange={event => setEditEvidence(event.target.value)} placeholder="例如：记录假设、代码/工具运行记录和可追溯的输出文件……" />
    </Dialog>
  </section>;
}
