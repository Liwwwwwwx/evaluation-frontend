"use client";
import { RetryReadButton } from "@/components/ui/retry-read-button";
import { createRequestKey } from "@/lib/request-key";
import { copyText } from "@/lib/clipboard";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { RunRecordActions } from "@/components/run-record-actions";
import { RunActionIcon } from "@/components/ui/icons";
import { ScoreSummary, type ScoreSummaryValue } from "@/components/score-summary";
import { Button, Checkbox, ConfirmDialog, EmptyState, Pagination, StatusDot, useActionMessage, type StatusTone, type MessageTone } from "@/components/ui";
import { buildRunMarkdown, buildRunRawAnswer, rawAnswerFilename, runMarkdownFilename } from "@/lib/run-markdown";
import { isUncertainRun, runStatusLabel } from "@/lib/run-status";
import { appendFrom } from "@/lib/navigation";
import { describeError } from "@/lib/error-message";
import Link from "next/link";

type Run = { runId: string; serviceLabel?: string; serviceKey: string; origin: string; question: string; status: string; recoveryState?: string; startedAt: string | null; comparisonGroupId?: string | null; questionId?: string | null; datasetVersion?: string | null; scores?: ScoreSummaryValue };
const names: Record<string, string> = { "mission-material": "Mission 主服务", advanced_research: "Mission 高级研究", "alpha-rsi": "材料配比 RSI", "alpha-combined-rsi": "配比+制备 RSI", alloy: "合金材料", literature: "文献检索", "literature-aircraft": "航空文献", synthesis: "合成制备", "new-material": "新材料", "new-material-rsi": "新材料 RSI", "physics-moe": "Physics MoE", openfoam: "OpenFoam服务", "lean-proof": "数学形式化证明", "self-iteration": "自我迭代" };
const origins: Record<string, string> = { manual: "人工对话", automation: "自动化", legacy: "其他入口" };
function pad(value: number) { return String(value).padStart(2, "0"); }
function dateLabel(value: string | null) {
  if (!value) return "未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未知";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function statusTone(status: string): StatusTone {
  if (status === "done") return "success";
  if (status === "error") return "danger";
  return status === "running" || status === "scoring" ? "info" : "neutral";
}

function RunRow({ run, children, listHref, selectable, selected, onSelect }: { run: Run; children: ReactNode; listHref: string; selectable: boolean; selected: boolean; onSelect: (run: Run) => void }) {
  const started = dateLabel(run.startedAt);
  const service = run.serviceLabel || names[run.serviceKey] || run.serviceKey;
  const origin = origins[run.origin] || "未知";
  const uncertain = isUncertainRun(run.status, run.recoveryState);
  const status = runStatusLabel(run.status, run.recoveryState);
  const active = ["queued", "running", "scoring"].includes(run.status);
  return <li className="run-row">
    <Link className="run-row-link" href={appendFrom(`/runs/${run.runId}`, listHref)} title={run.question} aria-label={`查看运行：${run.question}`} />
    {selectable && <span className="run-row-check"><Checkbox checked={selected} disabled={active} onChange={() => onSelect(run)} aria-label={`选择运行：${run.question}`} /></span>}
    <span className="run-row-main">
      <strong className="run-row-question">{run.question || "未命名题目"}</strong>
      <span className="run-row-meta">{service} · {origin}{run.comparisonGroupId && " · 双服务对比"}<span className="run-row-inline-time"> · {started}</span></span>
    </span>
    <span className="run-row-status"><StatusDot tone={uncertain ? "neutral" : statusTone(run.status)}>{status}</StatusDot></span>
    <span className="run-row-score"><ScoreSummary scores={run.scores} /></span>
    <time className="run-row-time" dateTime={run.startedAt || undefined}>{started}</time>
    <div className="run-row-actions">{children}</div>
  </li>;
}

export function UnifiedRunList({ initialQuery = "", initialService = "", initialFrom = "", initialTo = "", initialPage = 1 }: { initialQuery?: string; initialService?: string; initialFrom?: string; initialTo?: string; initialPage?: number }) {
  const [page, setPage] = useState(initialPage);
  const [query, setQuery] = useState(initialQuery);
  const [search, setSearch] = useState(initialQuery.trim());
  const [service, setService] = useState(initialService);
  const [serviceOptions, setServiceOptions] = useState<[string, string][]>([["", "全部服务"], ...Object.entries(names)]);
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [data, setData] = useState<{ items: Run[]; total: number; canHide?: boolean } | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selected, setSelected] = useState<Record<string, Run>>({});
  const [hideTarget, setHideTarget] = useState<Run[] | null>(null);
  const [hiding, setHiding] = useState(false);
  const showMessage = useActionMessage();
  const filterRef = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const firstQuery = useRef(true);
  useEffect(() => {
    if (firstQuery.current) { firstQuery.current = false; return; }
    const timer = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/evaluation/unified/services", { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(value => {
        if (!value || !Array.isArray(value.items)) return;
        const options = new Map<string, string>([["", "全部服务"], ...Object.entries(names)]);
        for (const item of value.items) {
          if (item && typeof item.key === "string" && typeof item.label === "string") options.set(item.key, item.label);
        }
        setServiceOptions([...options]);
      })
      .catch(() => { /* 保留内置服务名作为回退。 */ });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (search) params.set("q", search);
    if (service) params.set("service", service);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    fetch(`/api/evaluation/unified/runs?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => { const value = await response.json().catch(() => ({})); if (!response.ok || !Array.isArray(value.items) || typeof value.total !== "number") throw new Error(typeof value.error === "string" ? value.error : "无法读取运行记录。"); return value; })
      .then((value) => { setData(value); setError(""); })
      .catch((err) => { if (!controller.signal.aborted) { setData(null); setError(describeError(err, "无法读取运行记录。")); } });
    return () => controller.abort();
  }, [page, retry, refreshTick, search, service, from, to]);
  useEffect(() => { setSelected({}); }, [page, search, service, from, to]);
  useEffect(() => {
    setSelected(current => {
      const ids = new Set((data?.items || []).map(run => run.runId));
      const next = Object.fromEntries(Object.entries(current).filter(([id]) => ids.has(id)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [data?.items]);
  useEffect(() => {
    if (!data?.items.some((run) => ["queued", "running", "scoring"].includes(run.status))) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setRefreshTick((value) => value + 1);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [data]);
  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (event: PointerEvent) => { if (!filterRef.current?.contains(event.target as Node)) setFilterOpen(false); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); setFilterOpen(false); filterButton.current?.focus(); } };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("pointerdown", onPointerDown); document.removeEventListener("keydown", onKeyDown); };
  }, [filterOpen]);
  const hasMoeRuns = data?.items.some(run => run.serviceKey === "physics-moe") === true;
  const [canRunMoe, setCanRunMoe] = useState(false);
  useEffect(() => {
    if (!hasMoeRuns) return;
    const controller = new AbortController();
    fetch("/api/question-bank/access", { cache: "no-store", signal: controller.signal })
      .then(async response => response.ok && (await response.json()).access?.canRunMoe === true)
      .then(allowed => { if (!controller.signal.aborted) setCanRunMoe(allowed); })
      .catch(() => { if (!controller.signal.aborted) setCanRunMoe(false); });
    return () => controller.abort();
  }, [hasMoeRuns]);
  const pages = Math.max(1, Math.ceil((data?.total || 0) / 20));
  const filtersActive = Boolean(search || service || from || to);
  const hasChips = Boolean(service || from || to);
  const filterCount = (service ? 1 : 0) + (from || to ? 1 : 0);
  const serviceLabelOf = (key: string) => serviceOptions.find(([value]) => value === key)?.[1] || names[key] || key;
  const canHide = data?.canHide === true;
  const selectableRows = (data?.items || []).filter(run => !["queued", "running", "scoring"].includes(run.status));
  const selectedRows = Object.values(selected);
  const allSelected = selectableRows.length > 0 && selectableRows.every(run => !!selected[run.runId]);
  const someSelected = selectableRows.some(run => !!selected[run.runId]);
  const listParams = new URLSearchParams();
  if (page > 1) listParams.set("page", String(page));
  if (search) listParams.set("q", search);
  if (service) listParams.set("service", service);
  if (from) listParams.set("from", from);
  if (to) listParams.set("to", to);
  const listHref = `/runs${listParams.toString() ? `?${listParams.toString()}` : ""}`;
  useEffect(() => {
    if (typeof window !== "undefined") window.history.replaceState(null, "", listHref);
  }, [listHref]);
  function notify(message: string, tone: MessageTone = "success") {
    showMessage(tone, message);
  }
  function clearSearch() { setQuery(""); setSearch(""); setPage(1); }
  function resetFilters() { setQuery(""); setSearch(""); setService(""); setFrom(""); setTo(""); setPage(1); }
  async function copyQuestion(run: Run) {
    try { await copyText(run.question); notify("题目已复制到剪贴板。"); }
    catch { notify("无法访问剪贴板，请打开详情后手动复制。", "error"); }
  }
  async function exportMarkdown(run: Run) {
    notify("正在准备导出…", "info");
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(run.runId)}`, { cache: "no-store" });
      const snapshot = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof snapshot.error === "string" ? snapshot.error : "无法读取运行详情。");
      const content = buildRunMarkdown(snapshot, { readError: "" });
      const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url; link.download = runMarkdownFilename(run.runId);
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("已导出 Markdown。");
    } catch (err) { notify(describeError(err, "导出失败，请重试。"), "error"); }
  }
  async function exportRawAnswer(run: Run) {
    notify("正在准备原始回答…", "info");
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(run.runId)}`, { cache: "no-store" });
      const snapshot = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof snapshot.error === "string" ? snapshot.error : "无法读取运行详情。");
      const content = buildRunRawAnswer(snapshot, { origin: window.location.origin });
      const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url; link.download = rawAnswerFilename(run.runId);
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("已导出原始回答。");
    } catch (err) { notify(describeError(err, "原始回答导出失败，请重试。"), "error"); }
  }
  function toggleRow(run: Run) {
    setSelected(current => {
      const next = { ...current };
      if (next[run.runId]) delete next[run.runId]; else next[run.runId] = run;
      return next;
    });
  }
  function toggleAll() {
    setSelected(allSelected ? {} : Object.fromEntries(selectableRows.map(run => [run.runId, run])));
  }
  async function removeRuns() {
    if (!hideTarget?.length || hiding) return;
    const requested = hideTarget.length;
    setHiding(true);
    try {
      const response = await fetch("/api/evaluation/unified/runs/hide", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: JSON.stringify({ runIds: hideTarget.map(run => run.runId) }) });
      const value = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(value.hidden)) throw new Error(typeof value.error === "string" ? value.error : value.error?.message || "无法删除运行记录，请重试。");
      const hidden = new Set<string>(value.hidden);
      setData(current => current ? { ...current, items: current.items.filter(run => !hidden.has(run.runId)), total: Math.max(0, current.total - hidden.size) } : current);
      setSelected(current => Object.fromEntries(Object.entries(current).filter(([id]) => !hidden.has(id))));
      setHideTarget(null);
      if (hidden.size === requested) notify(`已删除 ${hidden.size} 条运行记录。`);
      else if (hidden.size) notify(`已删除 ${hidden.size} 条；其余 ${requested - hidden.size} 条仍在执行或不可移除。`, "error");
      else notify("没有可删除的运行记录；执行中的记录需结束后再删除。", "error");
      if (hidden.size) {
        const remaining = Math.max(0, (data?.total ?? 0) - hidden.size);
        const lastPage = Math.max(1, Math.ceil(remaining / 20));
        if (page > lastPage) setPage(lastPage);
        setRetry(value => value + 1);
      }
    } catch (err) {
      notify(describeError(err, "删除失败，请重试。"), "error");
    } finally {
      setHiding(false);
    }
  }
  return <section className="runs-list-page" aria-labelledby="runs-title"><header className="runs-list-header"><div><h1 id="runs-title">运行记录</h1><p>统一流式对话和自动化运行记录，点击任意一条查看详情。</p></div><Button href="/evaluate" variant="primary">新建测评</Button></header>
    <div className="runs-toolbar">
      <div className="runs-search">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.4-3.4" /></svg>
        <input value={query} maxLength={100} autoComplete="off" spellCheck={false} placeholder="搜索题目或运行 ID" aria-label="搜索运行记录" onChange={(event) => setQuery(event.target.value)} />
        {query && <button type="button" className="runs-search-clear" aria-label="清除搜索" onClick={clearSearch}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button>}
      </div>
      <div className="runs-filter-wrap" ref={filterRef}>
        <button ref={filterButton} type="button" className="runs-filter" aria-haspopup="dialog" aria-expanded={filterOpen} onClick={() => setFilterOpen((value) => !value)}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M7 12h10M10 17h4" /></svg>
          <span>筛选</span>
          {filterCount > 0 && <span className="runs-filter-count">{filterCount}</span>}
        </button>
        {filterOpen && <div className="runs-filter-panel" role="dialog" aria-label="筛选运行记录">
          <div className="runs-filter-group"><span className="runs-filter-label">日期</span><div className="runs-filter-dates">
            <input type="date" value={from} max={to || undefined} aria-label="开始日期" onChange={(event) => { setFrom(event.target.value); setPage(1); }} />
            <span>至</span>
            <input type="date" value={to} min={from || undefined} aria-label="结束日期" onChange={(event) => { setTo(event.target.value); setPage(1); }} />
          </div></div>
          <div className="runs-filter-group"><span className="runs-filter-label">服务</span><div className="runs-service-options" role="group" aria-label="服务">{serviceOptions.map(([key, label]) => <button key={key} type="button" className="runs-service-option" aria-pressed={service === key} onClick={() => { setService(key); setPage(1); }}>{label}</button>)}</div></div>
          <div className="runs-filter-foot"><Button type="button" variant="ghost" size="sm" onClick={resetFilters}>清除全部</Button><Button type="button" variant="secondary" onClick={() => setFilterOpen(false)}>完成</Button></div>
        </div>}
      </div>
      <Button type="button" variant="secondary" onClick={() => setRefreshTick((value) => value + 1)}>刷新</Button>
      {canHide && selectedRows.length > 0 && <div className="runs-selection" role="status">
        <span>已选 {selectedRows.length} 条</span>
        <Button type="button" variant="danger" size="sm" onClick={() => setHideTarget(selectedRows)}>删除</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setSelected({})}>取消选择</Button>
      </div>}
      {filtersActive && <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>重置</Button>}
    </div>
    {hasChips && <div className="runs-filter-chips">
      {(from || to) && <span className="runs-filter-chip"><span>日期 {from || "不限"} 至 {to || "不限"}</span><button type="button" aria-label="清除日期筛选" onClick={() => { setFrom(""); setTo(""); setPage(1); }}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button></span>}
      {service && <span className="runs-filter-chip"><span>{serviceLabelOf(service)}</span><button type="button" aria-label="清除服务筛选" onClick={() => { setService(""); setPage(1); }}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button></span>}
    </div>}
    {error ? <EmptyState state="error" title={error} action={<RetryReadButton type="button" variant="secondary" onClick={() => setRetry((value) => value + 1)}>重试</RetryReadButton>} /> : !data ? <EmptyState state="loading" title="正在读取运行记录…" /> : data.total === 0 ? <EmptyState state="empty" title={filtersActive ? "没有匹配的运行记录。" : "暂无统一运行记录。"} action={filtersActive ? <Button type="button" variant="secondary" onClick={resetFilters}>清除筛选</Button> : undefined} /> : <><div className="runs-list-wrap" onScroll={event => event.currentTarget.querySelector<HTMLElement>("[popover]:popover-open")?.hidePopover()} data-selectable={canHide || undefined}><div className="runs-list-head" aria-hidden={canHide ? undefined : true}>{canHide && <span className="run-row-check-head"><Checkbox checked={allSelected} indeterminate={someSelected && !allSelected} onChange={toggleAll} aria-label="全选本页可删除运行" /></span>}<span>题目</span><span>状态</span><span>评分</span><span>开始时间</span><span>操作</span></div><ul className="runs-list" aria-label="运行记录">{data.items.map((run) => {
      const reviewHref = [run.scores?.deepSeekScore, run.scores?.qwenScore].some(item => (item?.reviewCount || 0) > 0)
        ? appendFrom(`/runs/${encodeURIComponent(run.runId)}?review=1`, listHref)
        : null;
      return <RunRow key={run.runId} run={run} listHref={listHref} selectable={canHide} selected={!!selected[run.runId]} onSelect={toggleRow}>
      <RunRecordActions runId={run.runId} from={listHref} label={`记录操作 · ${run.question}`}
        moeTarget={canRunMoe && run.serviceKey === "physics-moe" && run.questionId && run.datasetVersion ? { questionId: run.questionId, datasetVersion: run.datasetVersion } : undefined}
        onRescored={() => { setRetry(value => value + 1); }}>
        {close => <div className="run-menu-group">
          {reviewHref && <Link className="run-action-item" href={reviewHref} onClick={close}><RunActionIcon action="details" />人工复核</Link>}
          {run.comparisonGroupId && <Link className="run-action-item" href={appendFrom(`/compare/${encodeURIComponent(run.comparisonGroupId)}`, listHref)} onClick={close}><RunActionIcon action="compare" />查看双服务对比</Link>}
          <button type="button" className="run-action-item" onClick={() => { close(); void copyQuestion(run); }}><RunActionIcon action="copy" />复制题目</button>
          <button type="button" className="run-action-item" onClick={() => { close(); void exportRawAnswer(run); }}><RunActionIcon action="export" />导出原始内容</button>
          <button type="button" className="run-action-item" onClick={() => { close(); void exportMarkdown(run); }}><RunActionIcon action="export" />导出 Markdown</button>
          {canHide && !["queued", "running", "scoring"].includes(run.status) && <button type="button" className="run-action-item run-action-danger" onClick={() => { close(); setHideTarget([run]); }}><RunActionIcon action="delete" />删除</button>}
        </div>}
      </RunRecordActions>
    </RunRow>;
    })}</ul></div><Pagination page={page} pages={pages} total={data.total} pageSize={20} onPageChange={(next) => { setData(null); setPage(next); }} /></>}
    <ConfirmDialog open={!!hideTarget} onClose={() => { if (!hiding) setHideTarget(null); }} onConfirm={() => void removeRuns()} title={hideTarget?.length === 1 ? "删除这条运行记录？" : `删除选中的 ${hideTarget?.length || 0} 条运行记录？`} description="仅从当前账号的运行记录中移除；运行数据、评分和他人的记录仍保留。执行中的运行需结束后再删除。" confirmLabel="删除" danger busy={hiding} />

  </section>;
}
