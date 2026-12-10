"use client";

import { RetryReadButton } from "@/components/ui/retry-read-button";
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { message } from "antd";
import { type ScoreSummaryValue } from "@/components/score-summary";
import { useRouter } from "next/navigation";
import { useGenerationServices } from "@/lib/use-generation-services";
import { Button, Checkbox, ConfirmDialog, Dialog, EmptyState, IconButton, InlineAlert, Input, Pagination, Select, Tabs, Textarea, useActionMessage, tabButtonId, tabPanelId } from "@/components/ui";
import { questionDomains as domains } from "@/lib/question-domains";
import { parseXlsxFirstSheet } from "@/lib/xlsx-parser";
import { isTerminalRun } from "@/lib/run-status";
import { copyText } from "@/lib/clipboard";
import { appendFrom, listQuery } from "@/lib/navigation";
import { isMoeQuestion, moeQuestionTitle, questionEditLimit } from "@/lib/moe-question";
import { dialogMessageConfig } from "@/components/ui/action-message";
import { describeError } from "@/lib/error-message";
import { useAuth } from "@/components/auth-gate";
import { canEvaluateQuestion } from "@/lib/evaluation-access";

type Question = { id: string; question: string; domainKey?: string | null; serviceKey: string | null; criteria?: unknown; sourceType: string; datasetVersion: string; createdAt?: string | null; testSet?: string | null; taskType?: string | null; applicableServices?: string[] | null; status?: string | null };
type QuestionScoreRow = { questionId: string; datasetVersion: string; runId: string; serviceKey: string; startedAt?: string; scores: ScoreSummaryValue };
type Draft = { domainKey?: string; serviceKey?: string; question: string };
type RowMenu = { row: Question; top: number; left: number; trigger: HTMLButtonElement };
type IconName = "search" | "close" | "trash" | "copy" | "chevron" | "more" | "restore";


const pageSize = 20;
const rowKey = (row: Question) => `${row.id}|${row.datasetVersion}`;

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    trash: <><path d="M4 7h16M9 7V5h6v2M6.5 7l.9 13h9.2l.9-13" /><path d="M10.5 11v5.5M13.5 11v5.5" /></>,
    copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" /></>,
    chevron: <path d="m6 9 6 6 6-6" />,
    more: <><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" /></>,
    restore: <><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v5h5" /></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
function getMessage(error: unknown) { return describeError(error, "请求失败，请稍后重试。"); }
async function jsonRequest(url: string, options?: RequestInit) {
  const response = await fetch(url, { ...options, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(typeof data.error === "string" ? data.error : typeof data.error?.message === "string" ? data.error.message : response.status === 403 ? "没有操作权限，请联系管理员。" : `请求失败（${response.status}）`);
  return data;
}
function canWrite(permissions: unknown) {
  if (Array.isArray(permissions)) return permissions.includes("team-services:write") || permissions.includes("teamServices:manage");
  if (permissions && typeof permissions === "object") { const p = permissions as Record<string, unknown>; return p["team-services:write"] === true || p["teamServices:manage"] === true; }
  return false;
}
function validate(items: Draft[], labels: Record<string, string> = serviceNames) {
  if (!items.length || items.length > 100) return "一次需要导入 1–100 条题目。";
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || (!!item.domainKey === !!item.serviceKey) || (item.domainKey ? !Object.hasOwn(domains, item.domainKey) : !Object.hasOwn(labels, item.serviceKey || ""))) return `第 ${i + 1} 条领域或服务无效。`;
    const max = item.serviceKey === "synthesis" ? 200 : 500;
    if (typeof item.question !== "string" || item.question.trim().length < 8 || item.question.trim().length > max) return `第 ${i + 1} 条题目需要 8–${max} 个字符。`;
    const key = `${item.domainKey || item.serviceKey}\n${item.question.trim()}`;
    if (seen.has(key)) return `第 ${i + 1} 条与本次导入中的题目重复。`;
    seen.add(key);
  }
  return "";
}
function domainLabel(row: Question) { return domains[row.domainKey || ""] || "未分类"; }
function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const serviceNames: Record<string, string> = { "mission-material": "Mission 主服务", advanced_research: "Mission 高级研究", literature: "文献检索", "literature-aircraft": "航空文献", alloy: "合金材料", synthesis: "合成制备", "new-material": "新材料", "new-material-rsi": "新材料 RSI", "alpha-rsi": "材料配比 RSI", "alpha-combined-rsi": "配比+制备 RSI" };
const shortServiceNames: Record<string, string> = { "mission-material": "Mission", advanced_research: "高级研究", literature: "文献", "literature-aircraft": "航空", alloy: "合金", synthesis: "合成", "new-material": "新材料", "new-material-rsi": "新材料 RSI", "alpha-rsi": "材料配比", "alpha-combined-rsi": "配比+制备" };
const scoreStateNames: Record<string, string> = { pending: "评分中", failed: "评分失败", unavailable: "未配置", absent: "无评分", skipped: "不适用" };
const taskStateNames: Record<string, string> = { partial: "部分完成", failed: "未完成", unclear: "无法确认" };

function scoreText(item: ScoreSummaryValue[string] | undefined) {
  if (!item) return "—";
  if (item.status === "ready") return typeof item.total === "number" && Number.isFinite(item.total) && item.total >= 0 && item.total <= 100 ? `${item.total}${item.provisional ? "*" : ""}` : "数据异常";
  return scoreStateNames[item.status || ""] || (item.status ? "状态未知" : "未评分");
}

function scoreDetail(item: ScoreSummaryValue[string] | undefined) {
  if (!item) return "无评分";
  if (item.status === "ready" && typeof item.total === "number" && Number.isFinite(item.total) && item.total >= 0 && item.total <= 100) return `${item.total} / 100${item.provisional ? "（参考）" : ""}`;
  return scoreText(item);
}

function taskText(row: QuestionScoreRow) {
  const statuses = [row.scores.deepSeekScore?.taskStatus, row.scores.qwenScore?.taskStatus].filter(Boolean);
  for (const key of ["failed", "partial", "unclear"]) if (statuses.includes(key)) return taskStateNames[key];
  return "";
}

function ScoreLine({ row, listHref, labels }: { row: QuestionScoreRow; listHref: string; labels: Record<string, string> }) {
  const deepSeek = row.scores.deepSeekScore;
  const qwen = row.scores.qwenScore;
  const items = [deepSeek, qwen].filter(Boolean);
  const summary = !items.length ? "未评分"
    : items.every((item) => item.status === "skipped") ? "不适用"
      : items.every((item) => item.status === "pending") ? "评分中"
        : `DeepSeek ${scoreText(deepSeek)} · 千问 ${scoreText(qwen)}`;
  const task = taskText(row);
  const service = labels[row.serviceKey] || row.serviceKey;
  const shortLabel = service === serviceNames[row.serviceKey] ? shortServiceNames[row.serviceKey] : service;
  const full = `${service} · DeepSeek ${scoreDetail(deepSeek)} · 千问 ${scoreDetail(qwen)}${task ? ` · ${task}` : ""}`;
  return <Link className="score-bank-line" href={appendFrom(`/runs/${row.runId}`, listHref)} title={full}>
    <span className="score-bank-service">{shortLabel || service}</span>
    <span className="score-bank-values">{summary}</span>
    {task && <span className="score-bank-task">{task}</span>}
  </Link>;
}

function QuestionScores({ rows, state, listHref, labels }: { rows: QuestionScoreRow[]; state: string; listHref: string; labels: Record<string, string> }) {
  if (state !== "ready") return <span className="run-score-note">{state === "failed" ? "评分读取失败" : "读取中…"}</span>;
  if (!rows.length) return <span className="run-score-note">未评分</span>;
  const ordered = [...rows].sort((a,b) => (Date.parse(b.startedAt || "") || 0) - (Date.parse(a.startedAt || "") || 0) || b.runId.localeCompare(a.runId));
  return <div className="score-bank-cell">
    <ScoreLine labels={labels} row={ordered[0]} listHref={listHref} />
    {ordered.length > 1 && <details data-popover="" className="score-bank-more">
      <summary>+{ordered.length - 1}</summary>
      <div className="score-bank-more-list">{ordered.slice(1).map((row) => <ScoreLine labels={labels} key={row.runId} row={row} listHref={listHref} />)}</div>
    </details>}
  </div>;
}

export function QuestionBank({ initialSource = "fixed", initialSearch = "", initialDomain = "", initialTestSet = "", initialPage = 1, initialStatus = "active" }: { initialSource?: "fixed" | "random"; initialSearch?: string; initialDomain?: string; initialTestSet?: string; initialPage?: number; initialStatus?: "active" | "retired" }) {
  const router = useRouter();
  const { user } = useAuth();
  const [scoreRows, setScoreRows] = useState<QuestionScoreRow[]>([]);
  const [scoresState, setScoresState] = useState("loading");
  const [quickBusy, setQuickBusy] = useState(false);
  const [rows, setRows] = useState<Question[]>([]); const [total, setTotal] = useState(0);
  const [source, setSource] = useState<"fixed" | "random">(initialSource); const [service, setService] = useState(initialDomain);
  const [testSet, setTestSet] = useState(initialTestSet); const [status, setStatus] = useState<"active" | "retired">(initialStatus); const [testSets, setTestSets] = useState<{ name: string; count: number }[]>([]); const [testSetsError, setTestSetsError] = useState(false);
  const [input, setInput] = useState(initialSearch); const [search, setSearch] = useState(initialSearch.trim()); const [page, setPage] = useState(Math.max(0, initialPage - 1)); const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  const [write, setWrite] = useState(false); const [permissionReady, setPermissionReady] = useState(false); const [permissionError, setPermissionError] = useState("");
  const [selected, setSelected] = useState<Record<string, Question>>({});
  const [detail, setDetail] = useState<Question | null>(null);
  const [detailDomain, setDetailDomain] = useState(""); const [domainBusy, setDomainBusy] = useState(false);
  const [editMode, setEditMode] = useState(false); const [editText, setEditText] = useState(""); const [editBusy, setEditBusy] = useState(false); const [editError, setEditError] = useState("");
  const [focus, setFocus] = useState("general"); const [topic, setTopic] = useState(""); const [generateCount, setGenerateCount] = useState(3); const [generating, setGenerating] = useState(false);
  const [generationMode, setGenerationMode] = useState<"domain" | "service">("domain"); const [generationService, setGenerationService] = useState("literature"); const [serviceTopic, setServiceTopic] = useState("");
  const [confirmRows, setConfirmRows] = useState<Question[]>([]); const [deleting, setDeleting] = useState<{ done: number; total: number } | null>(null); const [deleteError, setDeleteError] = useState("");
  const showMessage = useActionMessage();
  const [drafts, setDrafts] = useState<Draft[]>([]); const [draftDomain, setDraftDomain] = useState("materials-rd"); const [draftQuestion, setDraftQuestion] = useState("");
  const [importMode, setImportMode] = useState<"manual" | "excel" | "generate">("manual");
  const [importTarget, setImportTarget] = useState<"fixed" | "random">("fixed");
  const [importOpen, setImportOpen] = useState(false);
  const generationCatalog = useGenerationServices();
  const generationEntry = generationCatalog.services.find(item => item.key === generationService) ?? generationCatalog.services[0];
  const [scenarioChoice, setScenarioChoice] = useState("");
  const selectedScenario = generationEntry?.scenarios.find(item => item.id === scenarioChoice);
  const labels = { ...serviceNames, ...Object.fromEntries(generationCatalog.services.map(item => [item.key, item.label])) };
  const [importing, setImporting] = useState(false);
  const importMessageContainer = useRef<HTMLDivElement>(null);
  const detailMessageContainer = useRef<HTMLDivElement>(null);
  const [importMessage, importMessageHolder] = message.useMessage({ ...dialogMessageConfig, getContainer: () => importMessageContainer.current || document.body });
  const [detailMessage, detailMessageHolder] = message.useMessage({ ...dialogMessageConfig, getContainer: () => detailMessageContainer.current || document.body });
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null);
  const rowMenuRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  useEffect(() => { const controller = new AbortController(); jsonRequest("/api/question-bank/access", { signal: controller.signal }).then((data) => setWrite(canWrite(data.access?.permissions))).catch(() => { if (!controller.signal.aborted) { setWrite(false); setPermissionError("无法确认导入权限，请刷新页面重试。"); } }).finally(() => { if (!controller.signal.aborted) setPermissionReady(true); }); return () => controller.abort(); }, []);

  useEffect(() => {
    if (!permissionReady) return;
    const controller = new AbortController();
    jsonRequest("/api/question-bank/test-sets", { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted && Array.isArray(data.items)) { setTestSets(data.items.filter((item: { name?: unknown; count?: unknown }) => typeof item?.name === "string" && typeof item?.count === "number")); setTestSetsError(false); }
    }).catch(() => { if (!controller.signal.aborted) { setTestSets([]); setTestSetsError(true); } });
    return () => controller.abort();
  }, [permissionReady]);

  const load = useCallback(async () => {
    const request = ++requestId.current; setLoading(true); setError("");
    const params = new URLSearchParams({ source, status, limit: String(pageSize), offset: String(page * pageSize) });
    if (service) params.set("domain", service); if (source === "fixed" && testSet) params.set("testSet", testSet); if (search) params.set("search", search);
    try { const data = await jsonRequest(`/api/question-bank/questions?${params}`); if (request !== requestId.current) return; if (!Array.isArray(data.items) || typeof data.total !== "number") throw new Error("题库数据格式异常，请稍后重试。"); setRows(data.items); setScoreRows([]); setScoresState("loading"); setTotal(data.total); }
    catch (err) { if (request === requestId.current) { setError(getMessage(err)); setRows([]); setTotal(0); } }
    finally { if (request === requestId.current) setLoading(false); }
  }, [source, service, testSet, search, status, page]);
  useEffect(() => { if (!permissionReady) return; const activeRequest = requestId; const timeout = setTimeout(() => void load(), 0); return () => { clearTimeout(timeout); activeRequest.current++; }; }, [load, permissionReady, tick]);
  useEffect(() => { setSelected({}); }, [source, service, testSet, search, status, page]);

  useEffect(() => {
    const controller = new AbortController();
    if (!rows.length) return () => controller.abort();
    const items = rows.map(row => ({ id: row.id, datasetVersion: row.datasetVersion }));
    const query = new URLSearchParams({ items: JSON.stringify(items) });
    jsonRequest(`/api/evaluation/unified/question-scores?${query}`, { signal: controller.signal }).then(data => { if (!Array.isArray(data.items)) throw new Error("格式错误"); setScoreRows(data.items); setScoresState("ready"); }).catch(() => { if (!controller.signal.aborted) { setScoreRows([]); setScoresState("failed"); } });
    return () => controller.abort();
  }, [rows]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const canManage = write;
  const selectedRows = Object.values(selected);
  const allSelected = rows.length > 0 && rows.every((row) => Object.hasOwn(selected, rowKey(row)));
  const someSelected = rows.some((row) => Object.hasOwn(selected, rowKey(row)));
  const listHref = `/question-bank${listQuery({ source: source === "random" ? "random" : undefined, q: search, domain: service, testSet, status: status === "retired" ? "retired" : undefined, page: page > 0 ? page + 1 : undefined })}`;
  useEffect(() => {
    if (typeof window !== "undefined") window.history.replaceState(null, "", listHref);
  }, [listHref]);

  function openDetail(row: Question) {
    router.push(`/question-bank/${encodeURIComponent(row.id)}?datasetVersion=${encodeURIComponent(row.datasetVersion)}&from=${encodeURIComponent(listHref)}`);
  }
  function openRowMenu(event: ReactMouseEvent<HTMLButtonElement>, row: Question) {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 180;
    setRowMenu({ row, top: Math.min(rect.bottom + 6, window.innerHeight - 180), left: Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width)), trigger: event.currentTarget });
  }
  function closeRowMenu(restoreFocus = false) {
    const trigger = rowMenu?.trigger;
    setRowMenu(null);
    if (restoreFocus) trigger?.focus();
  }
  function toggleRow(row: Question) { setSelected((current) => { const next = { ...current }; const key = rowKey(row); if (Object.hasOwn(next, key)) delete next[key]; else next[key] = row; return next; }); }
  function toggleAll() { setSelected((current) => { if (allSelected) { const next = { ...current }; rows.forEach((row) => delete next[rowKey(row)]); return next; } const next = { ...current }; rows.forEach((row) => { next[rowKey(row)] = row; }); return next; }); }
  function clearFilters() { setInput(""); setSearch(""); setService(""); setTestSet(""); setPage(0); }
  const firstSearch = useRef(true);
  useEffect(() => {
    if (firstSearch.current) { firstSearch.current = false; return; }
    const timer = setTimeout(() => { setSearch(input.trim()); setPage(0); }, 250);
    return () => clearTimeout(timer);
  }, [input]);
  useEffect(() => {
    if (!rowMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (rowMenuRef.current?.contains(target as Node) || target?.closest?.(".bank-row-more")) return;
      setRowMenu(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      const trigger = rowMenu.trigger;
      setRowMenu(null);
      trigger.focus();
    };
    const onScroll = () => setRowMenu(null);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [rowMenu]);
  useEffect(() => {
    if (!rowMenu) return;
    const frame = requestAnimationFrame(() => rowMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [rowMenu]);

  function askDelete(target: Question[]) { if (!target.length) return; setDeleteError(""); setConfirmRows(target); }
  function shiftPage(removed: number) {
    const nextTotal = Math.max(0, total - removed);
    const lastPage = Math.max(0, Math.ceil(nextTotal / pageSize) - 1);
    if (page > lastPage) setPage(lastPage); else setTick((value) => value + 1);
  }
  async function submitDelete() {
    const target = confirmRows; if (!target.length || deleting) return;
    const failed: { row: Question; message: string }[] = [];
    setDeleting({ done: 0, total: target.length });
    for (let index = 0; index < target.length; index++) {
      try { await jsonRequest("/api/question-bank/delete", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: target[index].id, datasetVersion: target[index].datasetVersion }) }); }
      catch (err) { failed.push({ row: target[index], message: getMessage(err) }); }
      setDeleting({ done: index + 1, total: target.length });
    }
    const removedKeys = target.filter((row) => !failed.some((item) => rowKey(item.row) === rowKey(row))).map(rowKey);
    setSelected((current) => { const next = { ...current }; removedKeys.forEach((key) => delete next[key]); return next; });
    setDeleting(null);
    if (!failed.length) {
      setConfirmRows([]); setDetail(null);
      showMessage("success", `已停用 ${target.length} 道题目。`);
      shiftPage(target.length);
      return;
    }
    setDeleteError(`有 ${failed.length} 道题目未能停用：${failed[0].message}${failed.length > 1 ? " 请重试其余题目。" : ""}`);
    setConfirmRows(failed.map((item) => item.row));
    if (failed.length < target.length) { showMessage("success", `已停用 ${target.length - failed.length} 道题目。`); shiftPage(target.length - failed.length); }
  }

  async function restoreQuestion(row: Question) {
    try {
      await jsonRequest("/api/question-bank/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: row.id, datasetVersion: row.datasetVersion }) });
      showMessage("success", "已恢复题目。");
      shiftPage(1);
    } catch (err) { showMessage("error", getMessage(err)); }
  }

  async function prepareEvaluation(row: Question) {
    if (quickBusy || !canEvaluateQuestion(user.evaluationAccess, row) || !["fixed", "random"].includes(row.sourceType)) return;
    if (isMoeQuestion(row)) { router.push("/moe"); return; }
    if (sessionStorage.getItem("evaluation-unified-pending")) { showMessage("error", "上次提交结果尚未确认，请先返回测评页面处理。"); return; }
    setQuickBusy(true);
    try {
      const current = sessionStorage.getItem("evaluation-unified-run");
      if (current) {
        const run = await jsonRequest(`/api/evaluation/unified/runs/${encodeURIComponent(current)}`);
        if (!isTerminalRun(run.status)) throw new Error("当前测评尚未结束或状态未知，请先返回查看。");
      }
      sessionStorage.setItem("evaluation-selected-question", JSON.stringify(row));
      sessionStorage.removeItem("evaluation-unified-run");
      router.push("/evaluate");
    } catch (err) { showMessage("error", getMessage(err)); } finally { setQuickBusy(false); }
  }

  async function copyQuestion(text: string) {
    try { await copyText(text); if (detail) void detailMessage.success({ content: "题目已复制到剪贴板。", key: "detail-copy" }); else showMessage("success", "题目已复制到剪贴板。"); }
    catch { if (detail) void detailMessage.error({ content: "无法访问剪贴板，请手动选择文本复制。", key: "detail-copy" }); else showMessage("error", "无法访问剪贴板，请手动选择文本复制。"); }
  }
  function generateStandards(row: Question) {
    try {
      sessionStorage.setItem("evaluation-standards-selected-question", JSON.stringify({ id: row.id, datasetVersion: row.datasetVersion, question: row.question, domainKey: row.domainKey || null, sourceType: row.sourceType }));
      router.push(`/standards?returnTo=${encodeURIComponent(listHref)}`);
      setDetail(null);
    } catch { showMessage("error", "无法带入题目，请在测评助手重新选择。"); }
  }

  function openImport(mode: "manual" | "excel" | "generate") { setImportTarget(source); setImportMode(mode); setDrafts([]); setDraftQuestion(""); importMessage.destroy(); setImportOpen(true); }
  async function readFile(file: File) { importMessage.destroy(); try { const items = await parseXlsxFirstSheet(file); const cleaned = items.map(item => ({ domainKey: Object.entries(domains).find(([key, label]) => key === item.domainKey.trim() || label === item.domainKey.trim())?.[0] || item.domainKey.trim(), question: item.question.trim() })); const problem = validate(cleaned); if (problem) throw new Error(problem); setDrafts(cleaned); } catch (err) { setDrafts([]); void importMessage.error({ content: getMessage(err), key: "import-file" }); } }
  function addDraft() { const next = [...drafts, { domainKey: draftDomain, question: draftQuestion.trim() }]; const problem = validate(next, labels); if (problem) { void importMessage.error({ content: problem, key: "import-draft" }); return; } setDrafts(next); setDraftQuestion(""); importMessage.destroy(); }
  async function generateDrafts() {
    if (generating || (generationMode === "service" && !generationEntry?.scenarios.length) || (generationMode === "domain" && focus === "custom" && !topic.trim())) return;
    setGenerating(true); importMessage.destroy(); setDrafts([]);
    try {
      const request = generationMode === "service"
        ? { generationMode: "service", serviceKey: generationEntry?.key, ...(selectedScenario ? { scenarioId: selectedScenario.id } : {}), ...(serviceTopic.trim() ? { topic: serviceTopic.trim() } : {}), count: generateCount }
        : { domainKey: draftDomain, focus, ...(focus === "custom" ? { topic: topic.trim() } : {}), count: generateCount };
      const data = await jsonRequest("/api/question-bank/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
      if (!Array.isArray(data.items)) throw new Error("生成结果格式异常");
      const problem = validate(data.items, labels); if (problem) throw new Error(problem);
      if (data.items.some((item: Draft) => generationMode === "service" ? item.serviceKey !== generationEntry?.key : item.domainKey !== draftDomain)) throw new Error("生成结果与所选领域或服务不一致，请重试。");
      setDrafts(data.items); if (data.items.length < generateCount) void importMessage.warning({ content: `模型返回了 ${data.items.length} 道有效题目，少于所请求数量。`, key: "import-generate" });
    } catch (err) { void importMessage.error({ content: getMessage(err), key: "import-generate" }); } finally { setGenerating(false); }
  }
  async function saveDomain() {
    if (!detail || !detailDomain || domainBusy) return;
    setDomainBusy(true); setEditError("");
    try {
      const data = await jsonRequest("/api/question-bank/domain", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: detail.id, datasetVersion: detail.datasetVersion, domainKey: detailDomain }) });
      setDetail(data.question); setTick(value => value + 1); showMessage("success", "领域已更新。");
    } catch (err) { showMessage("error", getMessage(err)); } finally { setDomainBusy(false); }
  }
  async function saveEdit() {
    if (!detail || editBusy) return;
    const max = questionEditLimit(detail);
    if (editText.trim().length < 8 || editText.trim().length > max) { setEditError(`题目需要 8–${max} 个字符。`); return; }
    setEditBusy(true); setEditError("");
    try { await jsonRequest("/api/question-bank/update", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: detail.id, datasetVersion: detail.datasetVersion, question: editText.trim() }) });
      setDetail(null); setEditMode(false); showMessage("success", "题目已更新，历史记录保留原版本。"); setTick(value => value + 1);
    } catch (err) { showMessage("error", getMessage(err)); } finally { setEditBusy(false); }
  }
  async function submitImport() { const problem = validate(drafts, labels); if (problem) { void importMessage.error({ content: problem, key: "import-submit" }); return; } setImporting(true); importMessage.destroy(); try { const data = await jsonRequest(importTarget === "random" ? "/api/question-bank/random-save" : "/api/question-bank/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: drafts }) }); if (!Array.isArray(data.items)) throw new Error("保存结果格式异常，请刷新列表核实，避免重复提交。"); setImportOpen(false); showMessage("success", importTarget === "random" ? `已保存 ${data.created} 道随机题，复用 ${data.reused} 道已有题目。` : `已导入 ${data.items.length} 道固定题。`); setSource(importTarget); setService(""); setInput(""); setSearch(""); if (page !== 0) setPage(0); else setTick((value) => value + 1); }
    catch (err) { void importMessage.error({ content: `${getMessage(err)} 若连接中断，请先刷新列表核实结果，避免重复导入。`, key: "import-submit" }); } finally { setImporting(false); } }

  return <section className="bank-page" aria-labelledby="bank-title">
    <div className="bank-heading">
      <div><h1 id="bank-title">题库</h1><p>固定题由团队维护，随机题可由 AI 生成。</p></div>
      <div className="bank-heading-actions">
        {write && source === "fixed" && <Button variant="primary" onClick={() => openImport("manual")}>导入题目</Button>}
        {write && source === "random" && <Button variant="primary" onClick={() => openImport("generate")}>生成随机题</Button>}
      </div>
    </div>

    <div className="bank-toolbar">
      <Tabs
        variant="underline"
        bordered={false}
        ariaLabel="题目类型"
        idBase="bank-source"
        value={source}
        onChange={(value) => { const next = value as "fixed" | "random"; setSource(next); if (next === "random") setTestSet(""); setPage(0); }}
        items={[{ value: "fixed", label: "固定题" }, { value: "random", label: "随机题" }]}
      />
      <div className="bank-filters">
        <div className="search-field">
          <Icon name="search" />
          <label><span className="sr-only">搜索题目</span><input value={input} onChange={event => setInput(event.target.value)} placeholder="搜索题名或题目内容" /></label>
          {input && <button type="button" className="search-clear" aria-label="清除搜索" onClick={() => { setInput(""); setSearch(""); setPage(0); }}><Icon name="close" /></button>}
        </div>
        <Select
          variant="bare"
          hideLabel
          label="筛选领域"
          value={service}
          onChange={(value) => { setService(value); setPage(0); }}
          options={[{ value: "", label: "全部领域" }, { value: "unclassified", label: "未分类" }, ...Object.entries(domains).map(([key, label]) => ({ value: key, label }))]}
        />
        {source === "fixed" && <Select
          variant="bare"
          hideLabel
          label="筛选测试集"
          value={testSet}
          onChange={(value) => { setTestSet(value); setPage(0); }}
          options={[{ value: "", label: testSetsError ? "测试集读取失败" : testSets.length ? `全部测试集（${testSets.length}）` : "暂无测试集" }, ...testSets.map(set => ({ value: set.name, label: `${set.name}（${set.count}）` }))]}
        />}
        {canManage && <Button type="button" variant="ghost" onClick={() => { setStatus(status === "retired" ? "active" : "retired"); setPage(0); }}>
          {status === "retired" ? "返回有效题目" : "查看已停用"}
        </Button>}
      </div>
    </div>

    <div className="bank-source-panel" id={tabPanelId("bank-source", source)} role="tabpanel" aria-labelledby={tabButtonId("bank-source", source)}>
    {permissionError && <InlineAlert tone="danger">{permissionError}</InlineAlert>}

    {selectedRows.length > 0 && status === "active" && <div className="selection-bar" role="status">
      <span>已选 {selectedRows.length} 条</span>
      <div><Button type="button" variant="ghost" size="sm" onClick={() => setSelected({})}>取消选择</Button><button type="button" className="text-danger-button" onClick={() => askDelete(selectedRows)}>停用</button></div>
    </div>}

    {!permissionReady && <EmptyState state="loading" title="正在检查访问权限…" />}
    {permissionReady && loading && <EmptyState state="loading" title="正在加载题目…" />}
    {permissionReady && !loading && error && <EmptyState state="error" title={error} action={<RetryReadButton variant="secondary" onClick={() => void load()}>重试</RetryReadButton>} />}
    {permissionReady && !loading && !error && (rows.length > 0
      ? <div className="bank-table-wrap">
        <table className="bank-table">
          <colgroup>{canManage && status === "active" && <col className="col-check" />}<col /><col className="col-service" /><col className="col-time" /><col className="col-score" /><col className="col-action" /></colgroup>
          <thead><tr>
            {canManage && status === "active" && <th className="col-check"><Checkbox checked={allSelected} indeterminate={someSelected && !allSelected} onChange={toggleAll} aria-label="全选本页题目" /></th>}
            <th scope="col">题目</th>
            <th scope="col" className="col-service">领域</th>
            <th scope="col" className="col-time">创建时间</th>
            <th scope="col" className="col-score">评分（本版本最近运行）</th>
            <th scope="col" className="col-action"><span className="sr-only">操作</span></th>
          </tr></thead>
          <tbody>{rows.map((row) => {
            const key = rowKey(row); const checked = Object.hasOwn(selected, key);
            const title = isMoeQuestion(row) ? moeQuestionTitle(row.question, row.taskType) : row.question;
            return <tr key={key} className={checked ? "selected" : ""}>
              {canManage && status === "active" && <td className="col-check"><Checkbox checked={checked} onChange={() => toggleRow(row)} aria-label={`选择题目：${title.slice(0, 24)}`} /></td>}
              <td className="col-question"><button type="button" className="row-question" title={title} onClick={() => openDetail(row)}>{title}</button></td>
              <td className="col-service">{domainLabel(row)}{row.serviceKey && <> · 服务：{labels[row.serviceKey] || row.serviceKey}</>}{row.testSet && <> · {row.testSet}</>}</td>
              <td className="col-time">{formatDate(row.createdAt)}</td>
              <td className="col-score"><QuestionScores labels={labels} rows={scoreRows.filter(v => v.questionId === row.id && v.datasetVersion === row.datasetVersion)} state={scoresState} listHref={listHref} /></td>
              <td className="col-action"><IconButton className="bank-row-more" label={`更多操作：${title.slice(0, 24)}`} aria-haspopup="menu" aria-expanded={rowMenu?.row === row} onClick={(event) => openRowMenu(event, row)}><Icon name="more" /></IconButton></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      : <EmptyState
        state="empty"
        title={search || service || testSet ? "没有找到符合条件的题目。" : "题库还没有题目。"}
        action={search || service || testSet
          ? <Button variant="secondary" onClick={clearFilters}>清除筛选</Button>
          : write && (source === "fixed" ? <Button variant="secondary" onClick={() => openImport("manual")}>导入题目</Button> : <Button variant="secondary" onClick={() => openImport("generate")}>生成随机题</Button>)}
      />)}

    {permissionReady && !loading && !error && total > 0 && <Pagination page={page + 1} pages={pages} total={total} pageSize={pageSize} onPageChange={(next) => setPage(next - 1)} />}
    </div>

    <Dialog
      open={!!detail}
      onClose={() => setDetail(null)}
      title="题目详情"
      description={detail ? `${detail.testSet ? `${detail.testSet} · ` : ""}${domainLabel(detail)} · ${detail.sourceType === "random" ? "随机题" : "固定题"}` : undefined}
      footer={detail ? <>
        <Button type="button" variant="secondary" onClick={() => setDetail(null)}>关闭</Button>
        <Button type="button" variant="secondary" onClick={() => void copyQuestion(detail.question)}><Icon name="copy" />复制题目</Button>
        {!editMode && detail.status !== "retired" && <Button type="button" variant="secondary" onClick={() => generateStandards(detail)}>生成测评标准</Button>}
        {canEvaluateQuestion(user.evaluationAccess, detail) && ["fixed", "random"].includes(detail.sourceType) &&
          detail.status !== "retired" && !detail.criteria && (!detail.serviceKey || ["mission-material", "advanced_research", "literature", "literature-aircraft", "alpha-rsi", "alpha-combined-rsi"].includes(detail.serviceKey)) &&
          !editMode && <Button type="button" variant="secondary" disabled={quickBusy} onClick={() => void prepareEvaluation(detail)}>{quickBusy ? "正在准备…" : isMoeQuestion(detail) ? "前往 MOE 专项" : "使用这道题测评"}</Button>}
        {canManage && detail.status !== "retired" && (editMode ? <Button type="button" variant="primary" disabled={editBusy} onClick={() => void saveEdit()}>{editBusy ? "保存中…" : "保存修改"}</Button> : <Button type="button" variant="secondary" disabled={domainBusy} onClick={() => setEditMode(true)}>编辑</Button>)}
        {canManage && !editMode && detail.status !== "retired" && <Button type="button" variant="danger" disabled={domainBusy} onClick={() => { setDetail(null); askDelete([detail]); }}>停用</Button>}
        {canManage && detail.status === "retired" && <Button type="button" variant="primary" onClick={() => void restoreQuestion(detail)}>恢复</Button>}
      </> : undefined}
    >
      {detail && <>
        <div ref={detailMessageContainer}>{detailMessageHolder}</div>
        {editMode ? <Textarea label="题目内容" value={editText} onChange={event => setEditText(event.target.value)} maxLength={questionEditLimit(detail)} disabled={editBusy} /> : <p className="detail-question">{detail.question}</p>}
        {editError && <InlineAlert tone="danger" className="form-alert">{editError}</InlineAlert>}
        {write && !editMode && <div className="import-fields">
          <Select block label="领域" value={detailDomain} onChange={setDetailDomain} disabled={domainBusy || editBusy} options={[{ value: "", label: "请选择领域" }, ...Object.entries(domains).map(([key, label]) => ({ value: key, label }))]} />
          <Button type="button" variant="secondary" disabled={!detailDomain || detailDomain === detail.domainKey || domainBusy} onClick={() => void saveDomain()}>{domainBusy ? "保存中…" : "保存领域"}</Button>
        </div>}
        <dl className="detail-meta">
          <div><dt>数据集版本</dt><dd>{detail.datasetVersion || "—"}</dd></div>
          <div><dt>创建时间</dt><dd>{formatDateTime(detail.createdAt)}</dd></div>
          <div className="detail-meta-wide"><dt>题目 ID</dt><dd className="mono">{detail.id}</dd></div>
        </dl>
      </>}
    </Dialog>

    <ConfirmDialog
      open={confirmRows.length > 0}
      onClose={() => { if (!deleting) { setConfirmRows([]); setDeleteError(""); } }}
      onConfirm={() => void submitDelete()}
      title={`停用 ${confirmRows.length} 道题目？`}
      description="停用后题目不再出现在题库，也不再参与评测；历史运行、评分和细则会保留。"
      hint="此操作无法通过本页面撤销"
      danger
      busy={!!deleting}
      confirmLabel={deleting ? `停用中 ${deleting.done}/${deleting.total}` : "停用"}
    >
      <ul className="delete-list">{confirmRows.slice(0, 5).map((row) => <li key={rowKey(row)}>{row.question}</li>)}{confirmRows.length > 5 && <li>另有 {confirmRows.length - 5} 道题目</li>}</ul>
      {deleteError && <InlineAlert tone="danger" className="form-alert">{deleteError}</InlineAlert>}
    </ConfirmDialog>

    <Dialog
      open={importOpen}
      onClose={() => { if (!generating) setImportOpen(false); }}
      title={importTarget === "random" ? "生成随机题" : "导入固定题"}
      description="先准备题目，确认预览后再保存到题库。"
      busy={importing || generating}
      footer={<>
        <Button type="button" variant="secondary" disabled={importing || generating} onClick={() => setImportOpen(false)}>取消</Button>
        {importMode === "generate" && <Button type="button" variant="secondary" onClick={() => void generateDrafts()} disabled={generating || importing || (generationMode === "service" && !generationEntry?.scenarios.length) || (generationMode === "domain" && focus === "custom" && !topic.trim()) || !Number.isInteger(generateCount) || generateCount < 1 || generateCount > 10}>{generating ? "正在生成…" : "生成题目"}</Button>}
        <Button type="button" variant="primary" disabled={importing || generating || !drafts.length} onClick={() => void submitImport()}>{importing ? "保存中…" : `${importTarget === "random" ? "保存随机题" : "确认导入"}${drafts.length ? `（${drafts.length}）` : ""}`}</Button>
      </>}
    >
      <div ref={importMessageContainer}>{importMessageHolder}</div>
      {importTarget === "fixed" && <Tabs
        variant="underline"
        bordered={false}
        ariaLabel="导入方式"
        idBase="import-mode"
        value={importMode}
        onChange={(value) => setImportMode(value as "manual" | "excel" | "generate")}
        items={[
          { value: "manual", label: "手动添加", disabled: importing || generating },
          { value: "excel", label: "导入 Excel", disabled: importing || generating },
          { value: "generate", label: "AI 生成", disabled: importing || generating },
        ]}
      />}
      <div id={tabPanelId("import-mode", importMode)} role="tabpanel" aria-labelledby={tabButtonId("import-mode", importMode)}>
        {importMode === "manual" ? <div className="import-fields">
          <p className="import-intro">选择领域并输入题目，可连续添加多条。</p>
          <Select block label="领域" value={draftDomain} onChange={setDraftDomain} disabled={importing} options={Object.entries(domains).map(([key, label]) => ({ value: key, label }))} />
          <Textarea label="题目" value={draftQuestion} onChange={event => setDraftQuestion(event.target.value)} maxLength={500} disabled={importing} placeholder="输入题目内容（至少 8 个字符）" />
          <Button type="button" variant="secondary" onClick={addDraft} disabled={importing || !draftQuestion.trim()}>添加到预览</Button>
        </div>
          : importMode === "generate" ? <div className="import-fields">
            <p className="import-intro">选择出题方式，预览确认后保存到题库。</p>
            <Select block label="出题方式" value={generationMode} onChange={value => setGenerationMode(value as "domain" | "service")} disabled={generating || importing} options={[{ value: "domain", label: "按领域" }, { value: "service", label: "按被测服务" }]} />
            {generationMode === "domain" ? <>
              <Select block label="领域" value={draftDomain} onChange={setDraftDomain} disabled={generating || importing} options={Object.entries(domains).map(([key, label]) => ({ value: key, label }))} />
              <Select block label="出题方向" value={focus} onChange={setFocus} disabled={generating || importing} options={[
                { value: "general", label: "综合出题（推荐）" },
                { value: "principles", label: "基础原理" },
                { value: "design", label: "方案设计" },
                { value: "comparison", label: "性能对比" },
                { value: "validation", label: "实验验证" },
                { value: "diagnosis", label: "问题诊断" },
                { value: "custom", label: "自定义主题" },
              ]} />
              {focus === "custom" && <Textarea label="自定义主题" value={topic} onChange={event => setTopic(event.target.value)} maxLength={500} disabled={generating || importing} placeholder="例如：高温合金的强度与成分比较" />}
            </> : <>
              <Select block label="被测服务" value={generationEntry?.key || ""} onChange={key => { setGenerationService(key); setScenarioChoice(""); }} disabled={generating || importing} options={generationCatalog.services.map(({ key, label }) => ({ value: key, label }))} />
              {generationCatalog.error && <InlineAlert tone="danger" action={<RetryReadButton type="button" size="sm" onClick={generationCatalog.retry}>重试</RetryReadButton>}>{generationCatalog.error}</InlineAlert>}
              {generationEntry && generationEntry.scenarios.length === 0 && <InlineAlert tone="warning">该服务尚未配置出题场景。</InlineAlert>}
              {Boolean(generationEntry?.scenarios.length) && <Select block label="出题场景" value={selectedScenario?.id || ""} onChange={setScenarioChoice}
                disabled={generating || importing} options={[{ value: "", label: "自动选择场景" }, ...(generationEntry?.scenarios || []).map(({ id, name }) => ({ value: id, label: name }))]} />}
              <Textarea label="主题（选填）" value={serviceTopic} onChange={event => setServiceTopic(event.target.value)} maxLength={500} disabled={generating || importing} placeholder="例如：航空发动机高温合金的文献检索" />
              <p className="import-intro">题目保存后绑定所选服务，用于该服务的测评。</p>
            </>}
            <Input label="生成数量" type="number" min={1} max={10} value={generateCount} onChange={event => setGenerateCount(Number(event.target.value))} disabled={generating || importing} />
          </div>
          : <div className="excel-guide"><p>1. 在 Excel 第一张工作表中填写以下两列：</p><div className="example-table"><div><strong>领域</strong><strong>题目</strong></div><div><span>材料研发</span><span>填写需要评测的题目内容</span></div></div><p>2. 保存为 .xlsx 文件，选择文件后检查预览。</p><p className="excel-hint">一次最多 100 条、10 MB；重新选择文件会替换当前预览。</p><details className="service-guide"><summary>查看支持的领域</summary><div>{Object.entries(domains).map(([key, label]) => <span key={key}><strong>{label}</strong><code>{key}</code></span>)}</div></details><label className="secondary-button file-button">选择 Excel 文件<input type="file" accept=".xlsx" disabled={importing} onChange={event => { const file = event.target.files?.[0]; if (file) void readFile(file); event.target.value = ""; }} /></label></div>}
        {drafts.length > 0 && <div className="import-preview"><h3>保存预览 · {drafts.length} 条</h3>{drafts.map((item, index) => <div className="preview-row" key={`${index}-${item.domainKey || item.serviceKey}`}><span>{item.domainKey ? domains[item.domainKey] : `服务：${labels[item.serviceKey || ""] || item.serviceKey}`}</span><p>{item.question}</p><Button type="button" variant="ghost" size="sm" disabled={importing} onClick={() => setDrafts(drafts.filter((_, i) => i !== index))}>移除</Button></div>)}</div>}
      </div>
    </Dialog>

    {rowMenu && <div ref={rowMenuRef} className="run-action-menu" role="menu" style={{ top: rowMenu.top, left: rowMenu.left }}>
      <button type="button" className="run-action-item" role="menuitem" onClick={() => { closeRowMenu(); openDetail(rowMenu.row); }}><Icon name="search" /><span>查看详情</span></button>
      {rowMenu.row.status === "retired" ? (canManage && <button type="button" className="run-action-item" role="menuitem" onClick={() => { const row = rowMenu.row; closeRowMenu(); void restoreQuestion(row); }}><Icon name="restore" /><span>恢复题目</span></button>)
        : <>
          <button type="button" className="run-action-item" role="menuitem" onClick={() => { const question = rowMenu.row.question; closeRowMenu(true); void copyQuestion(question); }}><Icon name="copy" /><span>复制题目</span></button>
          <button type="button" className="run-action-item" role="menuitem" onClick={() => { const row = rowMenu.row; closeRowMenu(); generateStandards(row); }}><Icon name="copy" /><span>生成测评标准</span></button>
          {canManage && <button type="button" className="run-action-item" role="menuitem" onClick={() => { const row = rowMenu.row; closeRowMenu(); askDelete([row]); }}><Icon name="trash" /><span>停用</span></button>}
        </>}
    </div>}

  </section>;
}
