"use client";

import { RetryReadButton } from "@/components/ui/retry-read-button";
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Checkbox, ConfirmDialog, EmptyState, IconButton, InlineAlert, Pagination, Select, useActionMessage } from "@/components/ui";
import { questionDomains as domains } from "@/lib/question-domains";
import { copyText } from "@/lib/clipboard";
import { listQuery } from "@/lib/navigation";
import { isMoeQuestion, moeQuestionTitle } from "@/lib/moe-question";
import { describeError } from "@/lib/error-message";
import { useAuth } from "@/components/auth-gate";
import { canEvaluateQuestion } from "@/lib/evaluation-access";
import { AiQuestionDialog } from "@/components/ai-question-dialog";

type BankCategory = { domainKey?: string | null; serviceKey?: string | null };

function categoryLabel({ domainKey, serviceKey }: BankCategory, labels: Record<string, string>) {
  const domain = domainKey && (domains[domainKey] || domainKey);
  const service = serviceKey && (labels[serviceKey] || serviceKey);
  if (domain && service) return `${domain} · 服务：${service}`;
  return domain || service || "未分类";
}

type Source = "all" | "fixed" | "random" | "scenario";
type Question = { openSetId?: string; id: string; question: string; domainKey?: string | null; serviceKey: string | null; criteria?: unknown; sourceType: string; datasetVersion: string; createdAt?: string | null; testSet?: string | null; taskType?: string | null; applicableServices?: string[] | null; status?: string | null };
type RowMenu = { row: Question; top: number; left: number; trigger: HTMLButtonElement };
type IconName = "search" | "close" | "trash" | "copy" | "more";

const pageSize = 20;
const rowKey = (row: Question) => `${row.id}|${row.datasetVersion}`;

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    trash: <><path d="M4 7h16M9 7V5h6v2M6.5 7l.9 13h9.2l.9-13" /><path d="M10.5 11v5.5M13.5 11v5.5" /></>,
    copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" /></>,
    more: <><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" /></>,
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
function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const serviceNames: Record<string, string> = { "mission-material": "Mission 主服务", advanced_research: "Mission 高级研究", literature: "文献检索", "literature-aircraft": "航空文献", alloy: "合金材料", synthesis: "合成制备", "new-material": "新材料", "new-material-rsi": "新材料 RSI", "alpha-rsi": "材料配比 RSI", "alpha-combined-rsi": "配比+制备 RSI", "physics-moe": "Physics MoE" };
function questionModeLabel(row: Pick<Question, "sourceType" | "openSetId">) {
  if (row.sourceType === "scenario") return "多轮";
  return "单轮";
}
export function QuestionBank({ initialSource = "all", initialSearch = "", initialDomain = "", initialTestSet = "", initialPage = 1 }: { initialSource?: Source; initialSearch?: string; initialDomain?: string; initialTestSet?: string; initialPage?: number }) {
  const router = useRouter();
  const { user } = useAuth();
  const [rows, setRows] = useState<Question[]>([]); const [total, setTotal] = useState(0);
  const source = initialSource; const [areaFilter, setAreaFilter] = useState(initialDomain);
  const [categories, setCategories] = useState<BankCategory[]>([]);
  const [testSet, setTestSet] = useState(initialTestSet); const [testSets, setTestSets] = useState<{ name: string; count: number }[]>([]); const [unassignedCount, setUnassignedCount] = useState(0); const [testSetsError, setTestSetsError] = useState(false);
  const [input, setInput] = useState(initialSearch); const [search, setSearch] = useState(initialSearch.trim()); const [page, setPage] = useState(Math.max(0, initialPage - 1)); const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  const [write, setWrite] = useState(false); const [permissionReady, setPermissionReady] = useState(false); const [permissionError, setPermissionError] = useState("");
  const [selected, setSelected] = useState<Record<string, Question>>({});
  const [confirmRows, setConfirmRows] = useState<Question[]>([]); const [deleting, setDeleting] = useState<{ done: number; total: number } | null>(null); const [deleteError, setDeleteError] = useState("");
  const showMessage = useActionMessage();
  const [aiOpen, setAiOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null);
  const rowMenuRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  useEffect(() => { const controller = new AbortController(); jsonRequest("/api/question-bank/access", { signal: controller.signal }).then((data) => setWrite(data.access?.canManageQuestions === true)).catch(() => { if (!controller.signal.aborted) { setWrite(false); setPermissionError("无法确认题库权限，请刷新页面重试。"); } }).finally(() => { if (!controller.signal.aborted) setPermissionReady(true); }); return () => controller.abort(); }, []);

  useEffect(() => {
    if (!permissionReady) return;
    const controller = new AbortController();
    jsonRequest("/api/question-bank/test-set-catalog", { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted && Array.isArray(data.items)) {
        setTestSets(data.items.filter((item: { name?: unknown; count?: unknown }) => typeof item?.name === "string" && typeof item?.count === "number"));
        setUnassignedCount(typeof data.unassigned === "number" ? data.unassigned : 0);
        setTestSetsError(false);
      }
    }).catch(() => { if (!controller.signal.aborted) { setTestSets([]); setUnassignedCount(0); setTestSetsError(true); } });
    return () => controller.abort();
  }, [permissionReady]);

  const load = useCallback(async () => {
    const request = ++requestId.current; setLoading(true); setError("");
    const params = new URLSearchParams({ ...(source === "all" ? { catalog: "all" } : { source }), status: "active", limit: String(pageSize), offset: String(page * pageSize) });
    params.set("categories", "1");
    if (areaFilter) params.set(areaFilter.includes(":") ? "category" : "domain", areaFilter);
    if (testSet) params.set("testSet", testSet); if (search) params.set("search", search);
    try { const data = await jsonRequest(`/api/question-bank/questions?${params}`); if (request !== requestId.current) return; if (!Array.isArray(data.items) || !Array.isArray(data.categories) || typeof data.total !== "number") throw new Error("题库数据格式异常，请稍后重试。"); setRows(data.items); setCategories(data.categories); setTotal(data.total); }
    catch (err) { if (request === requestId.current) { setError(getMessage(err)); setRows([]); setTotal(0); } }
    finally { if (request === requestId.current) setLoading(false); }
  }, [source, areaFilter, testSet, search, page]);
  useEffect(() => { if (!permissionReady) return; const activeRequest = requestId; const timeout = setTimeout(() => void load(), 0); return () => { clearTimeout(timeout); activeRequest.current++; }; }, [load, permissionReady, tick]);
  useEffect(() => { setSelected({}); }, [source, areaFilter, testSet, search, page]);

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const canManage = write;
  const selectedRows = Object.values(selected);
  const listHref = `/question-bank${listQuery({ source: source === "all" ? undefined : source, q: search, domain: areaFilter, testSet, page: page > 0 ? page + 1 : undefined })}`;
  useEffect(() => {
    if (typeof window !== "undefined") window.history.replaceState(null, "", listHref);
  }, [listHref]);

  function detailHref(row: Question) {
    return `/question-bank/${encodeURIComponent(row.id)}?datasetVersion=${encodeURIComponent(row.datasetVersion)}&from=${encodeURIComponent(listHref)}`;
  }
  function openDetail(row: Question) {
    router.push(detailHref(row));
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
  function clearFilters() { setInput(""); setSearch(""); setAreaFilter(""); setTestSet(""); setPage(0); }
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
      setConfirmRows([]);
      showMessage("success", `已删除 ${target.length} 道题目。`);
      shiftPage(target.length);
      return;
    }
    setDeleteError(`有 ${failed.length} 道题目未能删除：${failed[0].message}${failed.length > 1 ? " 请重试其余题目。" : ""}`);
    setConfirmRows(failed.map((item) => item.row));
    if (failed.length < target.length) { showMessage("success", `已删除 ${target.length - failed.length} 道题目。`); shiftPage(target.length - failed.length); }
  }

  async function copyQuestion(text: string) {
    try { await copyText(text); showMessage("success", "题目已复制到剪贴板。"); }
    catch { showMessage("error", "无法访问剪贴板，请手动选择文本复制。"); }
  }
  function canGenerateFor(row: Question) {
    return row.sourceType !== "scenario" && user.permissions?.includes("team-services:write") && canEvaluateQuestion(user.evaluationAccess, row);
  }
  function generateStandards(row: Question) {
    try {
      sessionStorage.setItem("evaluation-standards-selected-question", JSON.stringify({ id: row.id, datasetVersion: row.datasetVersion, question: row.question, serviceKey: row.serviceKey, applicableServices: row.applicableServices, domainKey: row.domainKey || null, sourceType: row.sourceType }));
      router.push(`/standards?returnTo=${encodeURIComponent(listHref)}`);
    } catch { showMessage("error", "无法带入题目，请在测评助手重新选择。"); }
  }

  const libraryTotal = testSets.reduce((sum, set) => sum + set.count, 0) + unassignedCount;
  const chipName = (name: string) => name.includes("开放式测试") ? "芯片封装开放" : name;
  const areaOptions = categories.map(item => ({
    value: `${item.domainKey || ""}:${item.serviceKey || ""}`,
    label: categoryLabel(item, serviceNames),
  })).sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
  if (areaFilter && !areaOptions.some(item => item.value === areaFilter)) {
    const [domainKey, serviceKey] = areaFilter.split(":");
    areaOptions.unshift({ value: areaFilter, label: categoryLabel({ domainKey: domainKey === "unclassified" ? null : domainKey, serviceKey }, serviceNames) });
  }
  return <section className="bank-page" aria-labelledby="bank-title">
    <div className="bank-heading">
      <div>
        <h1 id="bank-title">题库</h1>
        <div className="bank-head-meta"><span>{libraryTotal} 道题</span><Link href="/runs">测评记录</Link><Link href="/standards">评分标准</Link></div>
      </div>
      <div className="bank-heading-actions">
        {write && <Button variant="primary" onClick={() => setAiOpen(true)}>AI 出题</Button>}
      </div>
    </div>

    <div className="bank-search-row">
      <div className="search-field">
        <Icon name="search" />
        <label><span className="sr-only">搜索题目</span><input value={input} onChange={event => setInput(event.target.value)} placeholder="搜索题目" /></label>
        {input && <button type="button" className="search-clear" aria-label="清除搜索" onClick={() => { setInput(""); setSearch(""); setPage(0); }}><Icon name="close" /></button>}
      </div>
      <Select hideLabel label="筛选领域" value={areaFilter} onChange={(value) => { setAreaFilter(value); setPage(0); }} options={[{ value: "", label: "全部领域" }, ...areaOptions]} />
    </div>
    <div className="bank-chips" role="group" aria-label="测试集">
      <button type="button" className={`bank-chip ${testSet ? "" : "on"}`} onClick={() => { setTestSet(""); setPage(0); }}>全部 <b>{libraryTotal}</b></button>
      {testSets.map(set => <button type="button" key={set.name} className={`bank-chip ${testSet === set.name ? "on" : ""}`} onClick={() => { setTestSet(set.name); setPage(0); }}>{chipName(set.name)} <b>{set.count}</b></button>)}
      {unassignedCount > 0 && <button type="button" className={`bank-chip ${testSet === "__unassigned__" ? "on" : ""}`} onClick={() => { setTestSet("__unassigned__"); setPage(0); }}>未归集 <b>{unassignedCount}</b></button>}
      {testSetsError && <span className="bank-chip" role="status">测试集读取失败</span>}
    </div>

    <div className="bank-source-panel">
    {permissionError && <InlineAlert tone="danger">{permissionError}</InlineAlert>}

    {selectedRows.length > 0 && <div className="selection-bar" role="status">
      <span>已选 {selectedRows.length} 条</span>
      <div><Button type="button" variant="ghost" size="sm" onClick={() => setSelected({})}>取消选择</Button><button type="button" className="text-danger-button" onClick={() => askDelete(selectedRows)}>删除</button></div>
    </div>}

    {!permissionReady && <EmptyState state="loading" title="正在检查访问权限…" />}
    {permissionReady && loading && <EmptyState state="loading" title="正在加载题目…" />}
    {permissionReady && !loading && error && <EmptyState state="error" title={error} action={<RetryReadButton variant="secondary" onClick={() => void load()}>重试</RetryReadButton>} />}
    {permissionReady && !loading && !error && (rows.length > 0
      ? <div className="bank-table-wrap bank-list-wrap">
        <table className="bank-table bank-list-table" aria-label="题目列表">
          <colgroup>{canManage && <col className="col-check" />}<col /><col className="col-action" /></colgroup>
          <tbody>{rows.map((row) => {
            if (row.openSetId) {
              return <tr key={`open:${row.id}`}>
                {canManage && <td className="col-check" />}
                <td className="col-question"><Link className="row-question" href={detailHref(row)}>{row.question}</Link><div className="bank-row-meta"><span className="bank-row-type">{questionModeLabel(row)}</span><i>·</i>{row.testSet || "开放测试"}<i>·</i>{categoryLabel(row, serviceNames)}<i>·</i>{formatDate(row.createdAt)}</div></td>
                <td className="col-action" />
              </tr>;
            }
            const key = rowKey(row); const checked = Object.hasOwn(selected, key);
            const title = isMoeQuestion(row) ? moeQuestionTitle(row.question, row.taskType) : row.question;
            return <tr key={key} className={checked ? "selected" : ""}>
              {canManage && <td className="col-check">{row.sourceType !== "scenario" && <Checkbox checked={checked} onChange={() => toggleRow(row)} aria-label={`选择题目：${title.slice(0, 24)}`} />}</td>}
              <td className="col-question"><button type="button" className="row-question" title={title} onClick={() => openDetail(row)}>{title}</button><div className="bank-row-meta"><span className="bank-row-type">{questionModeLabel(row)}</span><i>·</i>{row.testSet || (row.serviceKey ? serviceNames[row.serviceKey] || row.serviceKey : "未归集")}<i>·</i>{categoryLabel(row, serviceNames)}<i>·</i>{formatDate(row.createdAt)}</div></td>
              <td className="col-action">{row.sourceType === "scenario" ? null : <IconButton className="bank-row-more" label={`更多操作：${title.slice(0, 24)}`} aria-haspopup="menu" aria-expanded={rowMenu?.row === row} onClick={(event) => openRowMenu(event, row)}><Icon name="more" /></IconButton>}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      : <EmptyState
        state="empty"
        title={search || areaFilter || testSet ? "没有找到符合条件的题目。" : "题库还没有题目。"}
        action={search || areaFilter || testSet
          ? <Button variant="secondary" onClick={clearFilters}>清除筛选</Button>
          : write && <Button variant="secondary" onClick={() => setAiOpen(true)}>AI 出题</Button>}
      />)}

    {permissionReady && !loading && !error && total > 0 && <Pagination className="bank-footer" page={page + 1} pages={pages} total={total} pageSize={pageSize} onPageChange={(next) => setPage(next - 1)} />}
    </div>

    <ConfirmDialog
      open={confirmRows.length > 0}
      onClose={() => { if (!deleting) { setConfirmRows([]); setDeleteError(""); } }}
      onConfirm={() => void submitDelete()}
      title={`删除 ${confirmRows.length} 道题目？`}
      description="删除后题目从题库移除，不再参与评测；历史运行和评分记录保留。"
      hint="删除后无法恢复"
      danger
      busy={!!deleting}
      confirmLabel={deleting ? `删除中 ${deleting.done}/${deleting.total}` : "删除"}
    >
      <ul className="delete-list">{confirmRows.slice(0, 5).map((row) => <li key={rowKey(row)}>{row.question}</li>)}{confirmRows.length > 5 && <li>另有 {confirmRows.length - 5} 道题目</li>}</ul>
      {deleteError && <InlineAlert tone="danger" className="form-alert">{deleteError}</InlineAlert>}
    </ConfirmDialog>

    {aiOpen && <AiQuestionDialog onClose={() => setAiOpen(false)} onSaved={() => setTick(value => value + 1)} />}

    {rowMenu && <div ref={rowMenuRef} className="run-action-menu" role="menu" style={{ top: rowMenu.top, left: rowMenu.left }}>
      <button type="button" className="run-action-item" role="menuitem" onClick={() => { closeRowMenu(); openDetail(rowMenu.row); }}><Icon name="search" /><span>查看详情</span></button>
      <button type="button" className="run-action-item" role="menuitem" onClick={() => { const question = rowMenu.row.question; closeRowMenu(true); void copyQuestion(question); }}><Icon name="copy" /><span>复制题目</span></button>
      {canGenerateFor(rowMenu.row) && <button type="button" className="run-action-item" role="menuitem" onClick={() => { const row = rowMenu.row; closeRowMenu(); generateStandards(row); }}><Icon name="copy" /><span>生成测评标准</span></button>}
      {canManage && <button type="button" className="run-action-item" role="menuitem" onClick={() => { const row = rowMenu.row; closeRowMenu(); askDelete([row]); }}><Icon name="trash" /><span>删除</span></button>}
    </div>}

  </section>;
}
