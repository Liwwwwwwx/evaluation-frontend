"use client";

import { getPendingCountVersion, reconcileApprovalDecision, refreshPendingCount, usePendingApprovalCount } from "@/lib/moe-pending-count";
import { MoePendingBadge } from "@/components/moe-pending-badge";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { BackButton, BackLink, Button, ConfirmDialog, EmptyState, InlineAlert, Tabs, Textarea, tabButtonId, tabPanelId } from "@/components/ui";
import { formatDateTime } from "@/components/batch-ui";
import { proposalOverview } from "@/lib/moe-proposal-overview";
import { proposalProgress } from "@/lib/moe-proposal-progress";
import { moeQuestionTitle } from "@/lib/moe-question";
import { explainError, post, request, useData } from "@/lib/moe-client";
import { BackArrowIcon } from "@/components/ui/icons";
import styles from "./moe-approvals.module.css";

type Proposal = { id: string; status: string; action: string; source: string; expert: string; caseId: string; description: string; updatedAt: string; createdAt: string };
type Detail = Proposal & {
  rationale: string; recipe: string; downstream: string; automationError: string;
  metrics: { name: string; observed: number; maximum: number }[];
  audit: { event: string; at: string; actor: string; reason: string }[];
  probes: { caseId: string; expert: string; figures: boolean; limits: { name: string; limit: number }[] }[];
  report: { status: string; summary: string; error: string; files: string[] } | null;
};
const stages: Record<string, string> = {
  created: "提案已创建", submitted: "待审批", approved: "已批准", queued: "排队中", training: "正在执行",
  report_review: "报告待审", fusion_approved: "已批准构建候选", fusion_rejected: "已拒绝构建候选",
  fused: "候选验收通过", published: "已发布", rolled_back: "已回滚", rejected: "已拒绝", failed: "执行失败",
};
const actions: Record<string, string> = { finetune: "微调专家", new_expert: "新增专家", merge: "融合专家", retrain_router: "重训路由", replace_expert: "替换专家", retire_expert: "下线专家" };
const decisions = { approve: "批准提案", reject: "拒绝提案", "fusion-approve": "批准候选构建", "fusion-reject": "拒绝候选构建" };
type Decision = keyof typeof decisions;
const reviewStage = (action: Decision) => action.startsWith("fusion-") ? "report_review" : "submitted";
function proposalHeading(p: Proposal) {
  const action = actions[p.action] || p.action || "提案";
  const description = p.description.trim();
  let target = p.expert || p.caseId;
  let preview = description;
  if (!target && description) {
    // 提案常以“训练一个…专家：具体要求”开头；历史通知把题面放在专家名的引号中。
    const legacyName = p.action === "new_expert" && description.match(/建议新增(?:物理)?专家[“「"]([^”」"]+)[”」"]/u);
    const heading = description.split(/[：:。；;！？\n]/u, 1)[0].trim();
    target = legacyName ? moeQuestionTitle(legacyName[1]) : heading;
    if (!legacyName && p.action === "new_expert") {
      const named = target.match(/^(?:训练|新增|新建|建立|创建)(?:一个|一名)?\s*(.+?)\s*专家$/u);
      if (named) target = named[1].replace(/^[“「"](.+)[”」"]$/u, "$1").trim();
    }
    if (!legacyName && heading) preview = description.slice(heading.length).replace(/^[：:。；;！？\s]+/u, "");
    if (legacyName) preview = "";
  }
  const chars = Array.from(target);
  const subject = chars.length > 32 ? chars.slice(0, 32).join("").trimEnd() + "…" : target;
  return { title: [action, subject || p.id].join(" · "), preview: preview || p.id };
}
const pollDetail = (p: Detail) => !["failed", "published", "rolled_back", "rejected", "fusion_rejected"].includes(p.status);
const tabs = [{ value: "pending", label: "待我审批" }, { value: "open", label: "未结束" }, { value: "all", label: "全部提案" }];

function Stage({ value }: { value: string }) {
  return <span className={styles.stage} data-stage={value}>{stages[value] || value}</span>;
}

function ProgressPanel({ data, current }: { data: Detail; current: boolean }) {
  const { title, badge, tone, next } = proposalProgress(data);
  const { audit } = data;
  return <aside className={styles.timelinePanel} aria-label="提案进展">
    <section className={styles.progressCard} data-tone={current ? tone : undefined}>
      <div className={styles.progressHeading}><h2>{current ? "当前阶段" : "上次同步"}</h2>
        {current && badge && <strong className={styles.reviewBadge}>{badge}</strong>}
      </div>
      <p className={styles.phaseTitle}>{title}</p>
      {current && next && <p className={styles.nextPhase}><span>下一步</span>{next}</p>}
    </section>
    <section className={styles.history} aria-label="阶段记录"><h2>阶段记录 <span className={styles.count}>{audit.length}</span></h2>
    {audit.length ? <ol className={styles.timeline}>{audit.slice().reverse().map((step, i) =>
      <li key={`${step.at}-${audit.length - i}`}>
        <strong>{stages[step.event] || step.event}</strong>
        <div className={styles.eventMeta}><time dateTime={step.at}>{formatDateTime(step.at)}</time>{step.actor && <span>{step.actor}</span>}</div>
        {step.reason && <p>{step.reason}</p>}
      </li>)}</ol> : <p className={styles.muted}>暂无阶段记录。</p>}
    </section>
  </aside>;
}

function shortExcerpt(text: string, max = 100) {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join("").trimEnd() + "…" : text;
}

function OriginalPassage({ title, text }: { title: string; text: string }) {
  // 保留原文标点和数值，只按换行及中文句末分段。
  const paragraphs = text.split(/\r?\n+|(?<=[。；！？])(?![”’」』）])/u).filter(line => line.trim());
  if (!paragraphs.length) return null;
  return <div className={styles.passage}><h4>{title}</h4>
    {paragraphs.map((line, index) => <p key={index}>{line}</p>)}
  </div>;
}

function ReviewOverview({ data }: { data: Detail }) {
  const { goal, reason, checks } = proposalOverview(data.description, data.rationale);
  const subject = proposalHeading(data).title;
  const reportReview = data.status === "report_review";
  const review = reportReview ? "审核训练或资产报告，决定是否构建候选版本" : subject;
  const probeLabels = new Map<string, number>();
  for (const probe of data.probes || []) {
    const label = [probe.caseId, probe.expert, ...probe.limits.map(m => `${m.name} ≤ ${m.limit}`), probe.figures && "须生成图像"].filter(Boolean).join(" · ") || "未提供具体条件";
    probeLabels.set(label, (probeLabels.get(label) || 0) + 1);
  }
  const sourceFacts = [
    ["提案来源", data.source], ["目标专家", data.expert], ["物理算例", data.caseId], ["执行端", data.downstream],
    ["自动配方", data.recipe],
  ].filter(([, value]) => value);
  const report = data.report;
  return <>
    <section className={styles.reviewBlock}>
      <h2>{reportReview ? "复核事项" : "变更目标"}</h2>
      <p className={styles.reviewLead}>{review}</p>
      {goal && !subject.includes(goal) && <p className={styles.reviewCopy}>{shortExcerpt(goal)}</p>}
      {data.recipe && data.status === "submitted" && <p className={styles.muted}>批准后将按配方 {data.recipe} 推进，可能自动训练、验收和上线。</p>}
      {data.automationError && <InlineAlert tone="warning">{data.automationError}</InlineAlert>}
    </section>
    <section className={styles.reviewBlock}>
      <h2>提案依据</h2>
      {reason ? <p className={styles.reviewCopy}>{shortExcerpt(reason, 120)}</p> :
        !data.metrics.length && <p className={styles.muted}>提案未单独说明原因。</p>}
      {data.metrics.length > 0 && <table className={styles.metrics}><caption>提案触发时的观测</caption>
        <thead><tr><th>指标</th><th>实测值</th><th>上限</th></tr></thead><tbody>{data.metrics.map(m =>
          <tr key={m.name}><th scope="row">{m.name}</th><td>{m.observed}</td><td>{m.maximum}</td></tr>)}</tbody></table>}
    </section>
    <section className={styles.reviewBlock}>
      <h2>验收标准</h2>
      {probeLabels.size > 0 && <><h3>已配置的验收检查</h3><ul className={styles.criteria}>{Array.from(probeLabels, ([label, count]) =>
        <li key={label}>{label}{count > 1 && <span className={styles.muted}>（{count} 项检查）</span>}</li>)}</ul></>}
      {checks.length > 0 && <>{probeLabels.size > 0 && <h3>提案中的验收要求</h3>}<ul className={styles.criteria}>
        {checks.slice(0, 3).map(line => <li key={line}>{shortExcerpt(line, 120)}</li>)}</ul>
        {checks.length > 3 && <details className={styles.disclosure}><summary>其余 {checks.length - 3} 条要求</summary>
          <ul>{checks.slice(3).map(line => <li key={line}>{line}</li>)}</ul></details>}
      </>}
      {!probeLabels.size && <p className={styles.muted}>{checks.length ? "上述要求来自提案原文，尚未配置自动验收检查。" : "尚未识别到明确的验收要求，也未配置自动验收检查。"}</p>}
    </section>
    {report && <section><details className={styles.disclosure} open={reportReview || undefined}>
      <summary>执行报告{report.status ? ` · ${report.status}` : ""}</summary>
      <p className={styles.bodyText}>{report.error || report.summary || "已收到报告"}</p>
      {Boolean(report.files?.length) && <ul>{report.files.map((name, i) => <li key={i}>{name}</li>)}</ul>}
    </details></section>}
    <section><details className={styles.disclosure}><summary>提案原文与来源</summary>
      <div className={styles.provenance}>
        <div><h3>来源信息</h3>{sourceFacts.length > 0
          ? <dl className={styles.facts}>{sourceFacts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          : <p className={styles.muted}>未记录来源</p>}</div>
        <div><h3>时间记录</h3><dl className={styles.facts}>
          <div><dt>创建时间</dt><dd>{formatDateTime(data.createdAt)}</dd></div>
          <div><dt>最近更新</dt><dd>{formatDateTime(data.updatedAt)}</dd></div>
        </dl></div>
      </div>
      <div className={styles.original}><h3>提案原文</h3>
        <OriginalPassage title="提案说明" text={data.description} />
        {data.rationale.trim() !== data.description.trim() && <OriginalPassage title="提出原因" text={data.rationale} />}
        {!data.description.trim() && !data.rationale.trim() && <p className={styles.muted}>未附原文</p>}
      </div>
    </details></section>
  </>;
}

function NextApproval({ id, completedStage, message, onContinue }: {
  id: string; completedStage: string; message: string; onContinue: (nextId: string) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    const controller = new AbortController();
    async function checkQueue() {
      try {
        const { items } = await request<{ items: Proposal[] }>("/approvals?filter=pending&page=1", { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!items.length) { onContinue(""); return; }
        // 同一提案也可能已经进入下一轮报告审批。
        const next = items.find(item => item.id !== id || item.status !== completedStage);
        if (!next) { setState("error"); return; }
        if (attempt > 0) onContinue(next.id);
        else setState("ready");
      } catch {
        if (!controller.signal.aborted) setState("error");
      }
    }
    void checkQueue();
    return () => controller.abort();
  }, [attempt, completedStage, id, onContinue]);
  return <footer className={styles.footer}><div className={styles.inner}>
    <span role="status">{message}{state === "error" && " · 待审批列表暂未同步"}</span>
    <Button variant="primary" disabled={state === "loading"} onClick={() => { setState("loading"); setAttempt(value => value + 1); }}>
      {state === "loading" ? "正在查找待审批提案…" : state === "error" ? "重新查找下一条" : "下一条待审批"}
    </Button>
  </div></footer>;
}

function ProposalDetail({ id, onBack, onContinue }: { id: string; onBack: () => void; onContinue: (nextId: string) => void }) {
  const [refresh, setRefresh] = useState(0);
  const [choice, setChoice] = useState<Decision | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [outcome, setOutcome] = useState<{ message: string; ok: boolean; completedStage?: string } | null>(null);
  const continueReview = useCallback((nextId: string) => {
    if (nextId !== id) { onContinue(nextId); return; }
    setOutcome(null);
    setRefresh(n => n + 1);
  }, [id, onContinue]);
  const path = `/approvals/${encodeURIComponent(id)}`;
  const { data, error, current } = useData<Detail>(path, refresh, pollDetail);
  function choose(value: Decision) { setReason(""); setOutcome(null); setChoice(value); }
  async function submit() {
    if (locked.current || !choice || data?.status !== reviewStage(choice)) return;
    const countVersion = getPendingCountVersion();
    locked.current = true;
    setBusy(true);
    try {
      const result = await post<Detail>(`${path}/${choice}`, { reason: reason.trim() });
      reconcileApprovalDecision(!["submitted", "report_review"].includes(result.status), countVersion);
      setOutcome({ ok: true, completedStage: result.status !== data.status ? data.status : undefined, message: `审批已提交 · ${stages[result.status] || result.status}` });
    } catch (cause) { reconcileApprovalDecision(false, countVersion); setOutcome({ ok: false, message: explainError(cause) }); }
    finally {
      setChoice(null); setBusy(false); locked.current = false;
      setRefresh(n => n + 1);
    }
  }
  // Hide stale decision buttons until the post-decision read confirms the new state.
  const decisionStage = !current || error ? "" : data?.status;
  return <>
    <header className={styles.header}><div className={styles.inner}>
      <div className={styles.titleRow}><div className={styles.heading}><BackButton disabled={busy} onClick={onBack}>返回提案列表</BackButton><h1>{data ? proposalHeading(data).title : "提案详情"}</h1></div>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRefresh(n => n + 1)}>刷新进展</Button></div>
      <div className={styles.detailMeta}>{data && <Stage value={data.status} />}<span>{id}</span></div>
    </div></header>
    <div className={styles.scroll} tabIndex={0} role="region" aria-label="提案内容与阶段记录"><div className={styles.inner}>
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      {outcome && !outcome.completedStage && <InlineAlert tone={outcome.ok ? "success" : "warning"}>{outcome.message}</InlineAlert>}
      {!data && !error && <EmptyState state="loading" title="正在读取提案…" />}
      {data && <div className={styles.columns}><article className={styles.document}>
        <ReviewOverview data={data} />
      </article><ProgressPanel data={data} current={current && !error} /></div>}
    </div></div>
    {data && <>
      {outcome?.completedStage ? <NextApproval id={id} completedStage={outcome.completedStage} message={outcome.message} onContinue={continueReview} /> : ["submitted", "report_review"].includes(data.status) && <footer className={styles.footer}><div className={styles.inner}>
        <span>{data.status === "submitted" ? "提案审批" : "候选构建审批"}</span><div className={styles.actions}>
          <Button variant="secondary" disabled={!decisionStage || busy} onClick={() => choose(data.status === "submitted" ? "reject" : "fusion-reject")}>{data.status === "submitted" ? "拒绝提案" : "拒绝候选构建"}</Button>
          <Button variant="primary" disabled={!decisionStage || busy} onClick={() => choose(data.status === "submitted" ? "approve" : "fusion-approve")}>{data.status === "submitted" ? "批准提案" : "批准候选构建"}</Button>
        </div></div></footer>}
      {choice && <ConfirmDialog open={data.status === reviewStage(choice) && !error} busy={busy} danger={choice.endsWith("reject")} title={decisions[choice]}
        description={data.recipe && !choice.endsWith("reject") ? "此提案配置了自动流程。批准后可能自动推进训练、验收，并按配方配置上线。" : `确认对「${proposalHeading(data).title}」执行此操作？`}
        onClose={() => setChoice(null)} onConfirm={() => void submit()} confirmLabel={decisions[choice]}>
        <Textarea label="审批意见（选填）" value={reason} maxLength={500} rows={3} disabled={busy} onChange={e => setReason(e.target.value)} />
      </ConfirmDialog>}
    </>}
  </>;
}

function listScrollOwner(panel: HTMLDivElement) {
  // On short screens the header scrolls away with the list.
  return getComputedStyle(panel).overflowY === "visible" ? panel.parentElement ?? panel : panel;
}

function ProposalList({ count, filter, page, setPage, setFilter, open, savedScroll }: {
  count: ReturnType<typeof usePendingApprovalCount>; filter: string; page: number; setPage: (page: number) => void; setFilter: (value: string) => void; open: (id: string) => void; savedScroll: RefObject<number>;
}) {
  const [refresh, setRefresh] = useState(0);
  const { data, error } = useData<{ items: Proposal[]; hasNext: boolean }>(`/approvals?filter=${filter}&page=${page}`, refresh);
  const scroll = useRef<HTMLDivElement>(null);
  const restored = useRef("");
  const listKey = `${filter}-${page}`;
  useLayoutEffect(() => {
    if (data && scroll.current && restored.current !== listKey) {
      listScrollOwner(scroll.current).scrollTop = savedScroll.current;
      restored.current = listKey;
    }
  }, [data, savedScroll, listKey]);
  return <>
    <header className={styles.header}><div className={styles.inner}>
      <div className={styles.titleRow}><div className={styles.heading}><BackLink href="/moe">返回 Physics MoE 专项</BackLink><h1>提案审批</h1></div><Button size="sm" variant="secondary" onClick={() => { setRefresh(n => n + 1); void refreshPendingCount(); }}>刷新提案</Button></div>
      <Tabs value={filter} items={tabs.map(item => item.value === "pending" ? { ...item, label: <span className={styles.pendingTab}>{item.label}<MoePendingBadge count={count} showZero /></span> } : item)} onChange={setFilter} idBase="moe-approvals" className={styles.queueTabs} bordered={false} ariaLabel="提案范围" />
    </div></header>
    <div ref={scroll} className={styles.scroll} tabIndex={0} role="tabpanel" id={tabPanelId("moe-approvals", filter)} aria-labelledby={tabButtonId("moe-approvals", filter)}>
      <div className={styles.inner}>
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {!data && !error && <EmptyState state="loading" title="正在读取 MoE 提案…" />}
        {data && (data.items.length ? <div className={styles.queue}>
          <div className={styles.columnLabels} aria-hidden="true"><span>提案 / 变更目标</span><span>当前阶段</span><span>最近更新</span><span /></div>
          <ul className={styles.list}>{data.items.map(p => {
            const { title, preview } = proposalHeading(p);
            return <li key={p.id}>
            <button className={styles.row} onClick={() => { savedScroll.current = scroll.current ? listScrollOwner(scroll.current).scrollTop : 0; open(p.id); }} aria-label={`查看提案：${title}，${p.id}`}>
              <span className={styles.rowContent}><strong title={title}>{title}</strong>
                <span className={styles.excerpt}>{preview}</span></span>
              <Stage value={p.status} /><time className={styles.date} dateTime={p.updatedAt}>{formatDateTime(p.updatedAt)}</time><BackArrowIcon className={styles.chevron} />
            </button>
          </li>;
          })}</ul>
        </div> : <EmptyState state="empty" title={filter === "pending" ? "当前没有待审批提案" : "当前页没有提案"} />)}
        {(page > 1 || data?.hasNext) && <nav className={styles.pagination} aria-label="提案分页">
          <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button><span>第 {page} 页</span>
          <Button size="sm" variant="secondary" disabled={!data?.hasNext} onClick={() => setPage(page + 1)}>下一页</Button>
        </nav>}
      </div>
    </div>
  </>;
}

export function MoeApprovals({ initialId }: { initialId: string }) {
  const router = useRouter();
  const count = usePendingApprovalCount();
  const open = (id: string) => router.push(id ? `/moe/approvals?proposal=${encodeURIComponent(id)}` : "/moe/approvals", { scroll: false });
  const [filter, setFilter] = useState("pending");
  const [page, setPage] = useState(1);
  const savedScroll = useRef(0);
  const continueQueue = useCallback((nextId: string) => {
    setFilter("pending");
    setPage(1);
    savedScroll.current = 0;
    router.replace(nextId ? `/moe/approvals?proposal=${encodeURIComponent(nextId)}` : "/moe/approvals", { scroll: false });
  }, [router]);
  return <div className={styles.workspace} key={initialId || "list"}>{initialId ? <ProposalDetail key={initialId} id={initialId} onBack={() => open("")} onContinue={continueQueue} />
    : <ProposalList count={count} filter={filter} page={page} savedScroll={savedScroll} setPage={value => { savedScroll.current = 0; setPage(value); }} setFilter={value => { savedScroll.current = 0; setFilter(value); setPage(1); }} open={open} />}</div>;
}
