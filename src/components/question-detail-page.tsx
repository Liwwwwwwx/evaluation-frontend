"use client";

import { RetryReadButton } from "@/components/ui/retry-read-button";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreActions } from "@/components/ui/more-actions";
import { RunActionIcon } from "@/components/ui/icons";
import { ScoreInline } from "@/components/score-inline";
import { isMoeQuestion, moeQuestionTitle, questionEditLimit } from "@/lib/moe-question";
import { RunRecordActions } from "@/components/run-record-actions";
import { MoeSingleRunButton } from "@/components/moe-single-run-button";
import type { ScoreSummaryValue } from "@/components/score-summary";
import { BackLink, Badge, Button, ConfirmDialog, EmptyState, InlineAlert, Pagination, StatusDot, Tabs, Textarea, tabButtonId, tabPanelId, useActionMessage, type StatusTone } from "@/components/ui";
import { questionDomains as domains } from "@/lib/question-domains";
import { createRequestKey } from "@/lib/request-key";
import { describeError } from "@/lib/error-message";
import { useAuth } from "@/components/auth-gate";
import { canEvaluateQuestion } from "@/lib/evaluation-access";
import { copyText } from "@/lib/clipboard";
import { isTerminalRun } from "@/lib/run-status";
import { backLabel } from "@/lib/navigation";
import { StandardRevisionReview } from "@/components/standard-revision-review";
import type { ReviewBaseline, StandardContent } from "@/lib/standard-review";
import styles from "./question-detail.module.css";
import { ScenarioPlanSections, scenarioTeamNames, type ScenarioPlan } from "@/components/scenario-plan";
import { ScenarioRunLauncher } from "@/components/scenario-run-launcher";

type Question = { id: string; question: string; domainKey?: string | null; serviceKey?: string | null; criteria?: unknown; sourceType: string; datasetVersion: string; createdAt?: string | null; testSet?: string | null; applicableServices?: string[] | null; scenarioPlan?: ScenarioPlan | null };
type Run = { runId: string; serviceLabel?: string; serviceKey: string; origin: string; status: string; scores?: ScoreSummaryValue | null; startedAt?: string | null };
type StandardItem = { id: string; reviewBaseline?: ReviewBaseline | null; state: "unsaved" | "draft" | "confirmed" | "superseded"; question?: string; content: StandardContent; model?: string | null; createdAt: string; confirmedAt?: string | null };

const serviceNames: Record<string, string> = { "mission-material": "Mission 主服务", advanced_research: "Mission 高级研究", literature: "文献检索", "literature-aircraft": "航空文献", alloy: "合金材料", synthesis: "合成制备", "new-material": "新材料", "new-material-rsi": "新材料 RSI", "alpha-rsi": "材料配比 RSI", "alpha-combined-rsi": "配比+制备 RSI", "physics-moe": "Physics MoE" };
const statusNames: Record<string, string> = { queued: "排队中", running: "运行中", scoring: "评分中", done: "已完成", cancelled: "已取消", error: "失败" };
const originNames: Record<string, string> = { manual: "人工", automation: "自动", legacy: "其他" };
const standardStates: Record<string, string> = { unsaved: "未保存", confirmed: "已确认", draft: "草稿", superseded: "历史" };
const categoryNames: Record<string, string> = { required: "题目明确要求", recommended: "建议检查项", needs_verification: "需另行核实" };
const PAGE_SIZE = 10;
// 保存题面会切换版本并重新挂载详情页，仅在新版本读取成功后触发一次生成。
let pendingGeneration: { id: string; datasetVersion: string; baseline: ReviewBaseline } | null = null;
function reviewKey(id: string, version: string, draftId = "") { return JSON.stringify(["standard-review", id, version, draftId]); }
function rememberReview(key: string, baseline: ReviewBaseline) {
  try { sessionStorage.setItem(key, JSON.stringify(baseline)); } catch { /* 内存中的审阅仍可继续。 */ }
}
function readReview(key: string): ReviewBaseline | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || "null");
    return Array.isArray(value?.content?.evaluationCriteria) && Array.isArray(value.content.explicitRequirements)
      && Array.isArray(value.content.missingInformation) && Array.isArray(value.supplements) ? value : null;
  } catch { return null; }
}
type DetailTab = "question" | "records" | "standards";
const detailTabs = [{ value: "question", label: "题目" }, { value: "records", label: "测评记录" }, { value: "standards", label: "测评标准" }];

function statusTone(status: string): StatusTone {
  if (status === "done") return "success";
  if (status === "error") return "danger";
  if (status === "queued" || status === "running" || status === "scoring") return "info";
  return "neutral";
}

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

function questionKind(question: Question) {
  if (question.sourceType === "scenario") return "多轮场景题";
  if (question.sourceType === "open-test") return "开放题";
  if (isMoeQuestion(question)) return "MOE 专项";
  return question.sourceType === "random" ? "随机题" : "固定题";
}



function StandardItemHeading({ title, label, source }: { title: string; label?: string; source?: string | null }) {
  const heading = <span className={styles.itemTitle}>{label && <small>{label}</small>}<strong>{title}</strong></span>;
  if (!source?.trim()) return <div className={styles.itemHead}>{heading}</div>;
  return <details className={styles.sourceQuote}>
    <summary className={styles.itemHead}>{heading}<span className={styles.sourceCue}>
      <span className={styles.showQuote}>查看出处</span><span className={styles.hideQuote}>收起出处</span>
    </span></summary>
    <blockquote><span className={styles.quoteLabel}>引用片段</span>{source}</blockquote>
  </details>;
}

function StandardList({ items, unit }: { items: ReactNode[]; unit: string }) {
  const previewCount = 6;
  return <>
    <ol className={styles.standardList}>{items.slice(0, previewCount)}</ol>
    {items.length > previewCount && <details>
      <summary>展开其余 {items.length - previewCount} 条{unit}</summary>
      <ol className={styles.standardList} start={previewCount + 1}>{items.slice(previewCount)}</ol>
    </details>}
  </>;
}

async function readJson<T>(response: Response): Promise<T> {
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof value.error === "string" ? value.error : value.error?.message || "请求失败，请稍后重试。");
  return value as T;
}

async function updateQuestionText(question: Question, text: string) {
  const response = await fetch("/api/question-bank/update", { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: question.id, datasetVersion: question.datasetVersion, question: text }) });
  const result = await readJson<{ question: Question }>(response);
  if (!result.question?.id || !result.question.datasetVersion) throw new Error("未收到保存后的题目版本，请刷新题库核对。");
  return result.question;
}

export function QuestionDetailPage({ questionId, datasetVersion, initialTab = "question", backHref = "/question-bank" }: { questionId: string; datasetVersion: string; initialTab?: DetailTab; backHref?: string }) {
  const router = useRouter();
  const { user } = useAuth();
  const [question, setQuestion] = useState<Question | null>(null);
  const [questionError, setQuestionError] = useState("");
  const [questionRetry, setQuestionRetry] = useState(0);
  const [canManage, setCanManage] = useState(false);
  const [canRunMoe, setCanRunMoe] = useState(false);
  const [runs, setRuns] = useState<{ items: Run[]; total: number; page: number; pageSize: number } | null>(null);
  const [runsPage, setRunsPage] = useState(1);
  const [runsError, setRunsError] = useState("");
  const [runsRetry, setRunsRetry] = useState(0);
  const [standards, setStandards] = useState<StandardItem[] | null>(null);
  const [standardsError, setStandardsError] = useState("");
  const [standardsRetry, setStandardsRetry] = useState(0);
  const [generatedStandard, setGeneratedStandard] = useState<StandardItem | null>(null);
  const [standardBusy, setStandardBusy] = useState<"generate" | "save" | "confirm" | "conditions" | "suggest" | null>(null);
  const reviewPanel = useRef<HTMLDivElement>(null);
  const [generationBaseline, setGenerationBaseline] = useState<ReviewBaseline | null>(null);
  const [suggestionNote, setSuggestionNote] = useState("");
  const [conditionAnswers, setConditionAnswers] = useState<Record<string, { text: string; aiSuggestion?: string }>>({});
  const [conditionError, setConditionError] = useState("");
  const [standardActionError, setStandardActionError] = useState("");
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const showMessage = useActionMessage();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [tab, setTab] = useState<DetailTab>(initialTab);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/question-bank/question?id=${encodeURIComponent(questionId)}&datasetVersion=${encodeURIComponent(datasetVersion)}`, { cache: "no-store", signal: controller.signal })
      .then(readJson<{ question: Question }>)
      .then((value) => { setQuestion(value.question); setQuestionError(""); })
      .catch((error) => { if (!controller.signal.aborted) { setQuestion(null); setQuestionError(describeError(error, "无法读取题目。")); } });
    return () => controller.abort();
  }, [questionId, datasetVersion, questionRetry]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/question-bank/access", { cache: "no-store", signal: controller.signal })
      .then(readJson<{ access?: { canManageQuestions?: boolean; canRunMoe?: boolean } }>)
      .then((value) => {
        setCanManage(value.access?.canManageQuestions === true);
        setCanRunMoe(value.access?.canRunMoe === true);
      })
      .catch(() => { if (!controller.signal.aborted) setCanManage(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ questionId, datasetVersion, page: String(runsPage), pageSize: String(PAGE_SIZE) });
    setRunsError("");
    fetch(`/api/evaluation/unified/runs?${query}`, { cache: "no-store", signal: controller.signal })
      .then(readJson<{ items: Run[]; total: number; page: number; pageSize: number }>)
      .then((value) => { setRuns(value); if (value.page !== runsPage) setRunsPage(value.page); })
      .catch((error) => { if (!controller.signal.aborted) { setRuns(null); setRunsError(describeError(error, "无法读取测评记录。")); } });
    return () => controller.abort();
  }, [questionId, datasetVersion, runsPage, runsRetry]);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ questionId, datasetVersion });
    setStandardsError("");
    fetch(`/api/evaluation/question-standards?${query}`, { cache: "no-store", signal: controller.signal })
      .then(readJson<{ items: StandardItem[] }>)
      .then((value) => { setStandards(Array.isArray(value.items) ? value.items : []); })
      .catch((error) => { if (!controller.signal.aborted) { setStandards(null); setStandardsError(describeError(error, "无法读取测评标准。")); } });
    return () => controller.abort();
  }, [questionId, datasetVersion, standardsRetry]);

  async function copyQuestion() {
    if (!question) return;
    try { await copyText(question.question); setActionError(""); showMessage("success", "题目已复制到剪贴板。"); }
    catch { showMessage("error", "无法访问剪贴板，请手动选择题目复制。"); }
  }

  async function generateStandard(afterUpdate = false, incomingBaseline?: ReviewBaseline) {
    if (!question || standardBusy) return;
    setStandardBusy("generate"); setStandardActionError("");
    try {
      const response = await fetch("/api/evaluation/standards", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: JSON.stringify({ question: question.question.trim(), questionRef: { questionId: question.id, datasetVersion: question.datasetVersion } }) });
      const result = await readJson<StandardContent & { model?: string | null }>(response);
      if (!Array.isArray(result.explicitRequirements) || !Array.isArray(result.evaluationCriteria) || !Array.isArray(result.missingInformation) || typeof result.verification?.message !== "string") throw new Error("返回结果格式异常，请稍后重试。");
      const baseline = incomingBaseline || (currentStandard ? { content: currentStandard.content, standardId: currentStandard.id, version: datasetVersion,
        createdAt: currentStandard.createdAt, supplements: [] } : generationBaseline || readReview(reviewKey(questionId, datasetVersion)));
      setGenerationBaseline(baseline);
      setGeneratedStandard({ id: "", state: "unsaved", content: result, model: result.model, createdAt: new Date().toISOString() });
      showMessage("success", isMoeQuestion(question) ? "评分细则已生成，审阅后可在这里确认启用。" : "标准已生成，保存草稿后可再次查看。");
    } catch (error) { setStandardActionError((afterUpdate ? "补充条件已保存，可直接重试生成。" : "") + (describeError(error, "生成失败，请稍后重试。"))); }
    finally { setStandardBusy(null); }
  }

  const generateForSavedVersion = useEffectEvent((baseline: ReviewBaseline) => { setGenerationBaseline(baseline); void generateStandard(true, baseline); });
  useEffect(() => {
    if (!question || !canManage || pendingGeneration?.id !== question.id || pendingGeneration.datasetVersion !== question.datasetVersion) return;
    const { baseline } = pendingGeneration;
    pendingGeneration = null;
    generateForSavedVersion(baseline);
  }, [question, canManage]);

  async function saveStandard(item: StandardItem, activate = false) {
    if (!question || !canManage || standardBusy || (activate && !isMoeQuestion(question))) return;
    setStandardBusy(activate ? "confirm" : "save"); setStandardActionError("");
    try {
      let saved = item;
      if (item.state === "unsaved") {
        const response = await fetch("/api/evaluation/question-standards", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: JSON.stringify({ questionId: question.id, datasetVersion: question.datasetVersion, question: question.question, content: item.content, model: item.model,
          reviewFrom: generationBaseline?.standardId ? { standardId: generationBaseline.standardId, supplements: generationBaseline.supplements } : undefined }) });
        const result = await readJson<{ id: string; state: string }>(response);
        if (typeof result.id !== "string" || !result.id || result.state !== "draft") throw new Error("保存结果格式异常，请刷新核实。");
        saved = { ...item, reviewBaseline: generationBaseline, id: result.id, state: "draft", question: question.question.trim() };
        if (generationBaseline) rememberReview(reviewKey(questionId, datasetVersion, saved.id), generationBaseline);
        setStandards(items => [saved, ...(items || [])]);
        setGeneratedStandard(saved);
      }
      if (activate && saved.state === "draft") {
        const response = await fetch(`/api/evaluation/question-standards/${encodeURIComponent(saved.id)}/confirm`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: "{}" });
        const result = await readJson<{ id: string; state: string }>(response);
        if (result.id !== saved.id || result.state !== "confirmed") throw new Error("确认结果格式异常，请刷新核实。");
        setGeneratedStandard(null);
        setStandards(items => (items || []).map(entry => entry.id === saved.id ? { ...entry, state: "confirmed" } : entry.state === "confirmed" ? { ...entry, state: "superseded" } : entry));
        showMessage("success", "评分细则已生效，下次专项测评将使用这份细则。");
      } else {
        showMessage("success", "草稿已保存，确认后生效。");
      }
    } catch (error) { showMessage("error", `${describeError(error, "保存失败。")} 若连接中断，请刷新核实当前状态。`); }
    finally { setStandardBusy(null); }
  }

  async function prepareEvaluation() {
    if (!question || !["fixed", "random"].includes(question.sourceType) || !canEvaluateQuestion(user.evaluationAccess, question)) return;
    if (isMoeQuestion(question)) { router.push("/moe"); return; }
    setActionError("");
    if (sessionStorage.getItem("evaluation-unified-pending")) { setActionError("上次提交结果尚未确认，请先返回测评页面处理。"); return; }
    try {
      const current = sessionStorage.getItem("evaluation-unified-run");
      if (current) {
        const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(current)}`, { cache: "no-store" });
        const run = await readJson<{ status: string }>(response);
        if (!isTerminalRun(run.status)) throw new Error("当前测评尚未结束或状态未知，请先返回查看。");
      }
      sessionStorage.setItem("evaluation-selected-question", JSON.stringify(question));
      sessionStorage.removeItem("evaluation-unified-run");
      router.push("/evaluate");
    } catch (error) { setActionError(describeError(error, "无法准备测评，请稍后重试。")); }
  }

  async function saveEdit() {
    if (!question || editBusy) return;
    const max = questionEditLimit(question);
    if (editText.trim().length < 8 || editText.trim().length > max) { setActionError(`题目需要 8–${max} 个字符。`); return; }
    setEditBusy(true); setActionError("");
    try {
      const updated = await updateQuestionText(question, editText.trim());
      setEditing(false);
      showMessage("success", "题目已更新，历史运行保留原版本。");
      if (updated.datasetVersion !== question.datasetVersion || updated.id !== question.id) router.replace(questionHref(updated));
      else setQuestion(updated);
    } catch (error) { showMessage("error", describeError(error, "保存失败，请稍后重试。")); }
    finally { setEditBusy(false); }
  }

  function questionHref(item: Question, showStandards = false) {
    const query = new URLSearchParams({ datasetVersion: item.datasetVersion });
    if (showStandards) query.set("tab", "standards");
    if (backHref !== "/question-bank") query.set("from", backHref);
    return `/question-bank/${encodeURIComponent(item.id)}?${query}`;
  }

  async function deleteQuestion() {
    if (!question || deleting) return;
    setDeleting(true); setDeleteError("");
    try {
      const response = await fetch("/api/question-bank/delete", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: question.id, datasetVersion: question.datasetVersion }) });
      await readJson(response);
      setDeleteOpen(false);
      router.replace(backHref);
    } catch (error) { setDeleteError(describeError(error, "停用失败，请稍后重试。")); }
    finally { setDeleting(false); }
  }

  const confirmedStandard = standards?.find((item) => item.state === "confirmed");
  const savedStandard = confirmedStandard || standards?.find((item) => item.state === "draft") || standards?.[0] || null;
  const currentStandard = generatedStandard || savedStandard;
  const draftId = currentStandard?.state === "draft" ? currentStandard.id : "";
  const savedReview = useMemo(() => draftId ? readReview(reviewKey(questionId, datasetVersion, draftId)) : null, [questionId, datasetVersion, draftId]);
  const review = currentStandard?.state === "unsaved" ? generationBaseline : draftId ? currentStandard?.reviewBaseline || savedReview : null;
  useEffect(() => {
    if (generatedStandard?.state === "unsaved") reviewPanel.current?.scrollIntoView({ block: "start" });
  }, [generatedStandard]);
  if (!question) {
    return <main className={styles.page}>
      {questionError ? <EmptyState state="error" title="无法读取题目" description={questionError} action={<div className={styles.actions}><RetryReadButton variant="secondary" onClick={() => setQuestionRetry((value) => value + 1)}>重试</RetryReadButton><Button href="/question-bank" variant="secondary">返回题库</Button></div>} /> : <EmptyState state="loading" title="正在读取题目…" />}
    </main>;
  }

  const moeQuestion = isMoeQuestion(question);
  const matchingStandard = confirmedStandard?.question === question.question.trim() ? confirmedStandard : null;
  const confirmedTopic = matchingStandard?.content.taskType;
  const newerDraft = moeQuestion && currentStandard?.state === "confirmed" && standards?.find(item => item.state === "draft" && Date.parse(item.createdAt) > Date.parse(currentStandard.confirmedAt || currentStandard.createdAt));
  const requirements = currentStandard?.content.explicitRequirements || [];
  const criteria = currentStandard?.content.evaluationCriteria || [];
  const missing = currentStandard?.content.missingInformation || [];
  const supplemented = missing.flatMap((item, index) => {
    const answer = conditionAnswers[`${index}:${item}`]?.text.trim();
    return answer ? [{ condition: item, answer }] : [];
  });
  const supplementedText = [question.question.trimEnd(), "补充条件", ...supplemented.map(s => `原细则提示：${s.condition}\n补充说明：${s.answer}`)].join("\n\n");
  const excess = supplementedText.length - questionEditLimit(question);
  const questionDraftChanged = editing && editText.trim() !== question.question.trim();
  async function saveConditions() {
    if (!question || !currentStandard || !canManage || standardBusy || editBusy || questionDraftChanged || !supplemented.length || excess > 0) return;
    setStandardBusy("conditions"); setConditionError(""); setStandardActionError("");
    try {
      const updated = await updateQuestionText(question, supplementedText);
      const baseline = { content: currentStandard.content, standardId: currentStandard.id, version: datasetVersion, createdAt: currentStandard.createdAt, supplements: supplemented };
      rememberReview(reviewKey(updated.id, updated.datasetVersion), baseline);
      showMessage("success", "补充条件已保存");
      pendingGeneration = { id: updated.id, datasetVersion: updated.datasetVersion, baseline };
      router.replace(questionHref(updated, true));
    } catch (error) {
      showMessage("error", describeError(error, "保存失败，填写的条件已保留。"));
      setStandardBusy(null);
    }
  }
  async function suggestConditions() {
    if (!question || !canManage || standardBusy || editBusy) return;
    const blanks = missing.map((condition, i) => ({ condition, key: `${i}:${condition}` })).filter(item => !conditionAnswers[item.key]?.text.trim());
    if (!blanks.length) return;
    setStandardBusy("suggest"); setConditionError(""); setSuggestionNote("");
    try {
      const response = await fetch("/api/evaluation/standards/condition-suggestions", { method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ question: question.question, questionRef: { questionId: question.id, datasetVersion: question.datasetVersion }, conditions: blanks.map(item => item.condition) }) });
      const { suggestions } = await readJson<{ suggestions: { index: number; answer: string }[] }>(response);
      if (!Array.isArray(suggestions) || suggestions.length !== blanks.length || new Set(suggestions.map(s => s.index)).size !== blanks.length ||
        suggestions.some(s => !Number.isInteger(s.index) || !blanks[s.index] || typeof s.answer !== "string")) throw new Error("建议与待填项不匹配，请重试。");
      const proposed = suggestions.filter(s => s.answer.trim());
      setConditionAnswers(existing => {
        const next = { ...existing };
        for (const { index, answer } of proposed) {
          const key = blanks[index].key;
          const text = answer.trim();
          if (!next[key]?.text.trim()) next[key] = { text, aiSuggestion: text };
        }
        return next;
      });
      setSuggestionNote(`AI 已拟填 ${proposed.length} 项，请核对后保存。${proposed.length < blanks.length ? "剩余空项需自行补充。" : ""}`);
    } catch (error) { setConditionError(describeError(error, "AI 建议生成失败，可重试。")); }
    finally { setStandardBusy(null); }
  }
  function editQuestionText() {
    if (!question || !canManage) return;
    if (!editing) setEditText(question.question);
    setActionError("");
    setTab("question");
    setEditing(true);
  }
  const originalRubric = moeQuestion && currentStandard?.model === "operator-reviewed-rubric" && criteria.length > 0
    && requirements.length === criteria.length && criteria.every((item, i) => item.source === requirements[i].source && requirements[i].requirement.includes(item.howToJudge));
  const runsPages = Math.max(1, Math.ceil((runs?.total || 0) / PAGE_SIZE));
  const selfHref = questionHref(question);
  function openStandardsAssistant() {
    if (!question) return;
    sessionStorage.setItem("evaluation-standards-selected-question", JSON.stringify({ id: question.id, datasetVersion: question.datasetVersion, question: question.question, domainKey: question.domainKey || null, sourceType: question.sourceType, testSet: question.testSet, standardId: currentStandard?.id }));
    router.push(`/standards?returnTo=${encodeURIComponent(`${selfHref}&tab=standards`)}`);
  }

  const scenarioPlan = question.sourceType === "scenario" && question.scenarioPlan ? question.scenarioPlan : null;
  const singleRunnable = !scenarioPlan && ["fixed", "random"].includes(question.sourceType) && canEvaluateQuestion(user.evaluationAccess, question);

  return <main className={`${styles.page}${scenarioPlan ? ` ${styles.scenarioPage}` : ""}`} aria-labelledby="question-detail-title">
    <header className={styles.header}>
      <div>
        <div className={styles.titleRow}><h1 id="question-detail-title" title={scenarioPlan ? scenarioPlan.title || question.question : moeQuestion ? question.question : "题目详情"}>{scenarioPlan ? scenarioPlan.title || question.question : moeQuestion ? moeQuestionTitle(question.question, confirmedTopic) : "题目详情"}</h1><Badge tone="info">{questionKind(question)}</Badge></div>
        {moeQuestion ? <p>{[domains[question.domainKey || ""], question.testSet].filter(Boolean).join(" · ")}</p> : <p>{domains[question.domainKey || ""] || "未分类"}{question.serviceKey && <> · 绑定服务 {serviceNames[question.serviceKey] || question.serviceKey}</>}{question.testSet && <> · {question.testSet}</>}{scenarioPlan && <> · {scenarioPlan.rounds.length} 轮</>} · 数据集版本 {question.datasetVersion} · 题目 ID <span className={styles.mono}>{question.id}</span> · 创建 {formatDate(question.createdAt)}</p>}
      </div>
      <div className={styles.actions}>
        <BackLink href={backHref}>{backLabel(backHref, "返回题库")}</BackLink>
      </div>
    </header>

      {actionError && <div className={styles.alerts}><InlineAlert tone="danger">{actionError}</InlineAlert></div>}

    <div className={styles.tabsWrap}>
      <Tabs variant="underline" ariaLabel="题目详情" idBase="question-detail" items={moeQuestion ? detailTabs.map(item => item.value === "standards" ? { ...item, label: "评分细则" } : item) : detailTabs} value={tab} onChange={(value) => setTab(value as DetailTab)} />
    </div>

    {tab === "question" && <section className={styles.panel} id={tabPanelId("question-detail", "question")} role="tabpanel" aria-labelledby={tabButtonId("question-detail", "question")}>
      <div className={styles.questionToolbar}>
        <span className={styles.eyebrow}>{scenarioPlan ? "场景方案" : "题目原文"}</span>
        {(!scenarioPlan || canManage) && <MoreActions label="题目操作">{close => <>
          <div className="run-menu-group">
            {!scenarioPlan && (moeQuestion ? canRunMoe ? <MoeSingleRunButton inDetailMenu questionId={question.id} datasetVersion={question.datasetVersion}
              title={moeQuestionTitle(question.question, confirmedTopic)} from={selfHref} disabledReason={matchingStandard ? undefined : "请先确认这道题的评分细则"} />
              : <Link className="run-action-item" href="/moe" onClick={close}><RunActionIcon action="rerun" />前往 MOE 专项</Link>
              : singleRunnable &&
                <button type="button" className="run-action-item" onClick={() => { close(); void prepareEvaluation(); }}><RunActionIcon action="rerun" />单题测评</button>)}
            {!scenarioPlan && <button type="button" className="run-action-item" onClick={() => { close(); void copyQuestion(); }}><RunActionIcon action="copy" />复制</button>}
            {canManage && !scenarioPlan && <button type="button" className="run-action-item" onClick={() => { close(); editQuestionText(); }}><RunActionIcon action="edit" />编辑</button>}
          </div>
          {canManage && <div className="run-menu-group">
            <button type="button" className="run-action-item run-action-danger" aria-haspopup="dialog" onClick={() => { close(); setDeleteError(""); setDeleteOpen(true); }}><RunActionIcon action="disable" />停用</button>
          </div>}
        </>}</MoreActions>}
      </div>
      <div className={styles.panelBody}>
        {scenarioPlan ? <div className={styles.scenarioOverview}>
          <div className={styles.panelHead}><div><h2>场景目标</h2><p>{scenarioPlan.goal}</p></div></div>
          <p className={styles.scenarioCoverage}><strong>计划覆盖能力</strong> · {scenarioPlan.teamKeys.map(key => scenarioTeamNames[key] || key).join("、")}</p>
          <ScenarioRunLauncher question={question} plan={scenarioPlan} />
          <ScenarioPlanSections plan={scenarioPlan} showAcceptance={false} />
        </div> : editing ? <div className={styles.editBox}>
          {missing.length > 0 && <details className={styles.editReference}><summary>对照细则中的 {missing.length} 项条件</summary>
            <ul>{missing.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
          <Textarea autoFocus className={styles.questionEditor} rows={14} label="题目内容" value={editText} onChange={(event) => setEditText(event.target.value)} maxLength={questionEditLimit(question)} disabled={editBusy} />
          <div className={styles.actions}><Button variant="secondary" size="sm" disabled={editBusy} onClick={() => setEditing(false)}>取消</Button><Button variant="primary" size="sm" loading={editBusy} onClick={() => void saveEdit()}>保存修改</Button></div>
        </div> : <p className={styles.questionText}>{question.question}</p>}
        {!scenarioPlan && question.criteria ? <InlineAlert tone="warning">该题带旧版专属评分规则，当前单题测评暂不支持，请选择无专属规则的题目。</InlineAlert> : null}
      </div>
    </section>}

    {tab === "records" && <section className={styles.panel} id={tabPanelId("question-detail", "records")} role="tabpanel" aria-labelledby={tabButtonId("question-detail", "records")}>
      <div className={styles.panelHead}><div><h2>测评记录</h2><p>该题在当前版本下的最近运行</p></div><span>{runs?.total || 0} 条</span></div>
      {runsError ? <EmptyState compact state="error" title="无法读取测评记录" description={runsError} action={<RetryReadButton variant="secondary" size="sm" onClick={() => setRunsRetry((value) => value + 1)}>重试</RetryReadButton>} /> : !runs ? <EmptyState compact state="loading" title="正在读取测评记录…" /> : runs.items.length === 0 ? <EmptyState compact state="empty" title="暂无测评记录" description="完成一次测评后，记录会显示在这里。" action={singleRunnable ? <Button variant="secondary" size="sm" onClick={() => void prepareEvaluation()}>{isMoeQuestion(question) ? "前往 MOE 专项" : "使用这道题测评"}</Button> : undefined} /> : <>
        <div key={runs.page} className={styles.tableWrap} role="region" aria-label="测评记录列表" tabIndex={0}
          onScroll={event => event.currentTarget.querySelector<HTMLElement>("[popover]:popover-open")?.hidePopover()}>
          <table className={styles.table}>
            <thead><tr><th>服务</th><th>状态</th><th>评分</th><th>开始时间</th><th><span className="sr-only">操作</span></th></tr></thead>
            <tbody>{runs.items.map((run) => <tr key={run.runId}>
              <td><span className={styles.serviceCell}>{run.serviceLabel || serviceNames[run.serviceKey] || run.serviceKey}</span><span className={styles.subtle}>{originNames[run.origin] || run.origin}</span></td>
              <td><StatusDot tone={statusTone(run.status)}>{statusNames[run.status] || "状态未知"}</StatusDot></td>
              <td><ScoreInline scores={run.scores} /></td>
              <td className={styles.time}>{formatDate(run.startedAt)}</td>
              <td className={styles.rowAction}><RunRecordActions runId={run.runId} from={`${selfHref}&tab=records`}
                label={`${run.serviceLabel || serviceNames[run.serviceKey] || run.serviceKey} · ${formatDate(run.startedAt)} · 记录操作`}
                moeTarget={moeQuestion && canRunMoe ? { questionId: question.id, datasetVersion: question.datasetVersion } : undefined}
                hasStandard={Boolean(matchingStandard)} onRescored={() => {
                  setRunsRetry(value => value + 1);
                }} /></td>
            </tr>)}</tbody>
          </table>
        </div>
        <Pagination page={runs.page || 1} pages={runsPages} total={runs.total} pageSize={PAGE_SIZE} onPageChange={setRunsPage} />
      </>}
    </section>}

    {tab === "standards" && scenarioPlan && <section className={styles.panel} id={tabPanelId("question-detail", "standards")} role="tabpanel" aria-labelledby={tabButtonId("question-detail", "standards")}>
      <div className={styles.panelHead}><div><h2>多轮题验收标准</h2><p>与出题方案使用同一份验收要点，按轮次核对交付物。</p></div><Badge tone="info">用于场景评分</Badge></div>
      <div className={styles.panelBody}>
        <div className={styles.standard}>
          <h3>整题目标</h3><p className={styles.notice}>{scenarioPlan.goal}</p>
          {scenarioPlan.rounds.map((round, index) => <section key={index} className={styles.scenarioStandardRound}>
            <h3>第 {index + 1} 轮</h3>
            <p className={styles.notice}>交付物：{round.deliverable}</p>
            <ol className={styles.standardList}>{round.acceptance.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ol>
          </section>)}
        </div>
      </div>
    </section>}

    {tab === "standards" && !scenarioPlan && <section className={styles.panel} id={tabPanelId("question-detail", "standards")} role="tabpanel" aria-labelledby={tabButtonId("question-detail", "standards")}>
      <div className={styles.panelHead}>
        <div><h2>{moeQuestion ? "本题评分细则" : "测评标准"}</h2>
          {moeQuestion ? currentStandard && ["unsaved", "draft"].includes(currentStandard.state) && <p>{savedStandard?.state === "confirmed" ? "启用后替换当前细则，历史测评沿用原版本。" : "确认后用于专项评分。"}</p> : <p>供审阅，不自动用于评分。</p>}</div>
        <div className={styles.actions}>
          {currentStandard && <Badge tone={currentStandard.state === "confirmed" ? "success" : currentStandard.state === "superseded" ? "neutral" : "warning"}>{moeQuestion && currentStandard.state === "confirmed" ? "已生效" : standardStates[currentStandard.state]}</Badge>}
          {canManage && currentStandard && <>
            {newerDraft && <Button variant="secondary" size="sm" disabled={!!standardBusy} onClick={() => { setGeneratedStandard(newerDraft); setStandardActionError(""); }}>审阅新草稿</Button>}
            {generatedStandard && (generatedStandard.state === "unsaved" || savedStandard?.id !== generatedStandard.id) && <Button variant="ghost" size="sm" disabled={!!standardBusy} onClick={() => { setGeneratedStandard(null); setStandardActionError(""); }}>{generatedStandard.state === "unsaved" ? "放弃未保存结果" : "查看已保存标准"}</Button>}
            {currentStandard.state === "unsaved" && <Button variant="secondary" size="sm" disabled={!!standardBusy} loading={standardBusy === "save"} onClick={() => void saveStandard(currentStandard)}>保存草稿</Button>}
            {currentStandard.state === "draft" && <Button variant="secondary" size="sm" disabled={!!standardBusy} onClick={openStandardsAssistant}>{moeQuestion ? "在助手中编辑" : "去助手确认"}</Button>}
            {moeQuestion && !review && ["unsaved", "draft"].includes(currentStandard.state) && <Button variant="primary" size="sm" disabled={!!standardBusy} loading={standardBusy === "confirm"} onClick={() => void saveStandard(currentStandard, true)}>确认并启用</Button>}
            {currentStandard.state !== "unsaved" && <Button variant="secondary" size="sm" loading={standardBusy === "generate"} disabled={!!standardBusy || !standards || !!standardsError} onClick={() => void generateStandard()}>重新生成</Button>}
          </>}
        </div>
      </div>
      <div className={styles.panelBody}>
        {standardActionError && <InlineAlert tone="danger">{standardActionError}</InlineAlert>}
        {standardBusy === "generate" && <p role="status" className={styles.notice}>正在理解题目并整理检查项，请稍候。</p>}
        {standardsError ? <InlineAlert tone="warning" action={<RetryReadButton variant="secondary" size="sm" onClick={() => setStandardsRetry((value) => value + 1)}>重试</RetryReadButton>}>{standardsError}</InlineAlert> : !standards ? <EmptyState compact state="loading" title="正在读取测评标准…" /> : !currentStandard ? <EmptyState compact state="empty" title={moeQuestion ? "这道题还没有评分细则" : "暂无测评标准"} description={canManage ? "可根据题面生成草稿，再逐项审阅。" : "管理员可以为这道题准备评分细则。"} action={canManage && <Button variant="primary" size="sm" loading={standardBusy === "generate"} disabled={!!standardBusy} onClick={() => void generateStandard()}>{standardBusy === "generate" ? "正在生成…" : moeQuestion ? "生成评分细则" : "生成测评标准"}</Button>} /> : <div className={styles.standard}>
          {review && <div ref={reviewPanel}><StandardRevisionReview baseline={review} current={currentStandard.content} />
            {moeQuestion && canManage && <div className={styles.actions}><Button variant="primary" size="sm" disabled={!!standardBusy}
              loading={standardBusy === "confirm"} onClick={() => void saveStandard(currentStandard, true)}>确认并启用</Button></div>}
          </div>}
          <details className={styles.standardMeta}>
            <summary>{!originalRubric && currentStandard.content.verification?.status === "not_verified" ? "细则信息 · 未经独立核验" : "细则信息"}</summary>
            <p>{[currentStandard.content.domain, currentStandard.content.taskType].filter(Boolean).join(" · ")}</p>
            <p>{originalRubric ? "沿用原复测细则" : currentStandard.model || "未记录模型"} · {formatDate(currentStandard.createdAt)}</p>
            {currentStandard.content.verification?.message && <p>{currentStandard.content.verification.message}</p>}
          </details>
          {originalRubric ? <>
            <h3>共 {criteria.length} 项，含 {requirements.filter(item => item.critical).length} 项关键项</h3>
            <ol className={styles.standardList}>{criteria.map((item, i) => <li key={item.id}>
              <StandardItemHeading title={item.name} label={requirements[i].critical ? "核心要求" : undefined} source={item.source} />
              <p>{item.howToJudge}</p>
            </li>)}</ol>
          </> : <>
            <h3>题目要求 · {requirements.length}</h3>
            <StandardList unit="要求" items={requirements.map(item => <li key={item.id}>
              <StandardItemHeading title={item.requirement} label={item.critical ? "核心要求" : undefined} source={item.source} />
            </li>)} />
            <h3>测评标准 · {criteria.length}</h3>
            <StandardList unit="标准" items={criteria.map(item => <li key={item.id}>
              <StandardItemHeading title={item.name} label={categoryNames[item.category] || item.category} source={item.source} />
              <p>{item.description}</p>
              <p>判断依据：{item.howToJudge}</p>
            </li>)} />
          </>}
          {missing.length > 0 && <section className={styles.missingConditions}>
            <div className={styles.conditionHeading}><h3>题目中待明确的条件</h3>
              {canManage && <Button variant="secondary" size="sm" loading={standardBusy === "suggest"} disabled={!!standardBusy || editBusy || supplemented.length === missing.length}
                title="用 AI 拟填空白条件" onClick={() => void suggestConditions()}>AI 拟填</Button>}
            </div>
            {canManage ? <>
              <p>填写已确认的条件，可留空，也可用 AI 拟填空项。保存时会把已填项追加到新版题目，并用新版题目生成细则。</p>
              {suggestionNote && <p role="status">{suggestionNote}</p>}
              <div className={styles.conditionFields}>{missing.map((item, index) => {
                const key = `${index}:${item}`;
                const entry = conditionAnswers[key];
                const source = !entry?.text.trim() ? null : !entry.aiSuggestion ? "我填写的"
                  : entry.text.trim() === entry.aiSuggestion ? "AI 建议" : "AI 建议 · 我已修改";
                return <Textarea key={key} rows={2} label={<span className={styles.conditionLabel}><span>{item}</span>
                  {source && <Badge tone={entry.aiSuggestion ? "info" : "neutral"}>{source}</Badge>}</span>}
                  placeholder="填写具体条件或可接受的范围" value={entry?.text || ""} disabled={!!standardBusy || editBusy}
                  onChange={event => {
                    const text = event.target.value;
                    setConditionAnswers(answers => ({ ...answers, [key]: { text, aiSuggestion: text.trim() ? answers[key]?.aiSuggestion : undefined } }));
                    setConditionError("");
                  }} />;
              })}</div>
              {conditionError && <InlineAlert tone="danger">{conditionError}</InlineAlert>}
              {questionDraftChanged && <p>题目页有未保存的正文修改，请先保存或取消编辑。</p>}
              {supplemented.length > 0 && excess > 0 && <InlineAlert tone="warning">合并后的题面超过 {questionEditLimit(question)} 字上限，请精简 {excess} 字。</InlineAlert>}
              <div className={styles.conditionActions}><span>已填 {supplemented.length} / {missing.length} 项</span>
                <Button size="sm" variant="primary" loading={standardBusy === "conditions"}
                  disabled={!supplemented.length || excess > 0 || !!standardBusy || editBusy || questionDraftChanged}
                  onClick={() => void saveConditions()}>保存并重新生成细则</Button>
              </div>
            </> : <><p>可请有题库编辑权限的成员补充以下条件。</p><ul>{missing.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
          </section>}
        </div>}
      </div>
    </section>}

    <ConfirmDialog open={deleteOpen} onClose={() => { if (!deleting) setDeleteOpen(false); }} onConfirm={() => void deleteQuestion()} title="停用这道题？" description="停用后题目不再出现在题库，也不再参与评测；历史运行、评分和细则会保留。" hint="此操作无法通过本页面撤销" danger busy={deleting} confirmLabel={deleting ? "停用中…" : "停用"}>
      <p className={styles.deleteText}>{question.question}</p>
      {deleteError && <InlineAlert tone="danger">{deleteError}</InlineAlert>}
    </ConfirmDialog>

  </main>;
}
