"use client";

import { useActionMessage } from "@/components/ui/action-message";
import { RunActionIcon } from "@/components/ui/icons";
import { formatScoringCost, formatScoringTokens } from "@/lib/scoring-usage";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { evaluationMode } from "@/lib/evaluation-services";
import { RunConversation } from "@/components/research-followups";
import { RunInputFileChips } from "@/components/run-input-file-picker";
import { readInputFilesFromRun } from "@/lib/run-input-files";
import { ConversationAnswer } from "@/components/conversation-answer";
import { TurnFilesList } from "@/components/result-artifacts";
import { ReviewForm, RunServiceDetails } from "@/components/run-service-details";
import { RescoreButton } from "@/components/rescore-button";
import { UnifiedScores } from "@/components/unified-scores";
import { RunMarkdownExport } from "@/components/run-markdown-export";
import { RunShareButton } from "@/components/run-share-button";
import { RerunButton } from "@/components/rerun-button";
import { EndRunButton } from "@/components/end-run-button";
import { ProductChatQuestion } from "@/components/product-chat-question";
import { RunCopyButton } from "@/components/run-copy-button";
import { BackLink, Button, Dialog, Select, Textarea } from "@/components/ui";
import { MoreActions } from "@/components/ui/more-actions";
import { appendFrom } from "@/lib/navigation";
import { createRequestKey } from "@/lib/request-key";
import { copyableRunAnswer } from "@/lib/copy-run-answer";
import { type UnifiedRunSnapshot } from "@/lib/unified-run-poll";
import { watchLiveUnifiedRun } from "@/lib/unified-run-watch";
import { isRunOutputActive, useFollowRunOutput } from "@/lib/use-follow-run-output";
import { formatRunElapsed, formatRunTotalDuration, isTerminalRun, isUncertainRun, runStatusLabel, runTitle } from "@/lib/run-status";
import { describeError } from "@/lib/error-message";

type Run = UnifiedRunSnapshot;
const names: Record<string, string> = { "mission-material": "Mission 主服务", advanced_research: "Mission 高级研究", "alpha-rsi": "材料配比 RSI", "alpha-combined-rsi": "配比+制备 RSI", alloy: "合金材料", literature: "文献检索", "literature-aircraft": "航空文献", synthesis: "合成制备", "new-material": "新材料", "new-material-rsi": "新材料 RSI", "physics-moe": "Physics MoE" };

const reviewDecisionOptions = [
  { value: "accepted", label: "采信自动结论（不覆盖）" },
  { value: "passed", label: "人工判定达标" },
  { value: "below", label: "人工判定未达标" },
  { value: "retest", label: "要求重测" },
  { value: "standard_issue", label: "标准有误" },
];
const reviewDecisionLabels: Record<string, string> = { accepted: "已复核·采信", passed: "已复核·人工达标", below: "已复核·人工未达标", retest: "已复核·要求重测", standard_issue: "已复核·标准有误" };

function RunReview({ runId, review, canReview, onReviewed }: { runId: string; review: unknown; canReview: boolean; onReviewed: () => void }) {
  const record = review && typeof review === "object" && !Array.isArray(review) ? review as Record<string, unknown> : null;
  const [editing, setEditing] = useState(!record);
  const showMessage = useActionMessage();
  const [decision, setDecision] = useState(typeof record?.decision === "string" ? record.decision : "accepted");
  const [note, setNote] = useState(typeof record?.note === "string" ? record.note : "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const next = review && typeof review === "object" && !Array.isArray(review) ? review as Record<string, unknown> : null;
    if (!next) return;
    setDecision(typeof next.decision === "string" ? next.decision : "accepted");
    setNote(typeof next.note === "string" ? next.note : "");
    setEditing(false);
  }, [review]);
  async function submit() {
    if (!canReview || busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}/review`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: JSON.stringify({ decision, note }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || `复核提交失败（HTTP ${response.status}）`);
      showMessage("success", "复核结果已保存");
      onReviewed();
      setEditing(false);
    } catch (reason) { showMessage("error", describeError(reason, "复核提交失败")); }
    finally { setBusy(false); }
  }
  const reviewedAt = typeof record?.at === "string" ? new Date(record.at) : null;
  return <section className="score-review-panel">
    <h3>复核结论</h3>
    {record && !editing ? <>
      <p>{reviewDecisionLabels[String(record.decision)] || "已复核"}{reviewedAt && !Number.isNaN(reviewedAt.getTime()) ? ` · ${reviewedAt.toLocaleString()}` : ""}{typeof record.reviewer === "string" && record.reviewer ? ` · ${record.reviewer}` : ""}</p>
      {typeof record.note === "string" && record.note.trim() && <p>备注：{record.note}</p>}
      <div><Button size="sm" variant="secondary" disabled={!canReview} onClick={() => setEditing(true)}>重新复核</Button></div>
    </> : <>
      <Select label="复核结论" value={decision} options={reviewDecisionOptions} onChange={setDecision} disabled={!canReview || busy} />
      <Textarea label="复核备注（可选）" rows={3} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} disabled={!canReview || busy} />
      {!canReview && <p className="run-score-note">当前没有复核权限。</p>}
      <div><Button size="sm" variant="primary" loading={busy} disabled={!canReview || busy} onClick={() => void submit()}>提交复核</Button></div>
    </>}
  </section>;
}

export function UnifiedRunDetail({ runId, backHref = "/runs", backLabel = "返回运行记录", selfHref }: { runId: string; backHref?: string; backLabel?: string; selfHref?: string }) {
  const router = useRouter();
  const showMessage = useActionMessage();
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [scorePanelRun, setScorePanelRun] = useState<string | null>(null);
  const [scoreDetailOpen, setScoreDetailOpen] = useState(false);
  const [questionOpen, setQuestionOpen] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("review") !== "1") return;
    const timer = setTimeout(() => setScoreDetailOpen(true), 0);
    return () => clearTimeout(timer);
  }, []);
  const uncertain = isUncertainRun(run?.status, run?.recoveryState);
  const following = !uncertain && isRunOutputActive(run?.status, run?.executionStatus);
  const [filesHost, setFilesHost] = useState<HTMLSpanElement | null>(null);
  const conversationRef = useFollowRunOutput(runId, following, run?.answer, run?.run);
  const elapsedActive = Boolean(run && ["queued", "running", "scoring"].includes(run.status) && run.recoveryState !== "snapshot_only");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!elapsedActive) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [elapsedActive]);
  useEffect(() => watchLiveUnifiedRun(runId, {
    onData: data => { setRun(data); setError(""); },
    onError: (message, retrying) => setError(`${message}${retrying ? " 正在自动重试…" : " 请重试读取。"}`),
  }), [runId, retry]);
  if (!run) return <div className="chat-state">{error ? <><p role="alert">{error}</p><button type="button" className="secondary-button" onClick={() => { showMessage("info", "正在重新读取运行…"); setRetry(value => value + 1); }}>重试</button></> : "正在读取运行…"}</div>;
  const native = run.run && typeof run.run === "object" ? run.run as Record<string, unknown> : null;
  const cleared = Boolean(native?.outputClearedAt);
  const productChat = evaluationMode(run.serviceKey) === "alpha";
  const showComposer = productChat && run.origin === "manual" && !run.batchId && !cleared;
  const scorePanelVisible = !productChat || scorePanelRun === runId;
  const qwenScore = run.scores && typeof run.scores === "object" && "qwenScore" in run.scores ? run.scores.qwenScore : null;
  const retryQwen = Boolean(run.serviceKey === "self-iteration" && run.status === "done" && run.canRescore &&
    qwenScore && typeof qwenScore === "object" && "status" in qwenScore && qwenScore.status === "failed");
  const scoringRevision = JSON.stringify(native?.scoring ?? null);
  const replacement = typeof native?.replacementRunId === "string" ? native.replacementRunId : null;
  const ended = isTerminalRun(run.status);
  const stoppedFirstTurn = productChat && run.status === "cancelled" && run.canFollowUp;
  const stateLabel = stoppedFirstTurn ? "首轮已停止" : runStatusLabel(run.status, run.recoveryState);
  const duration = ended ? formatRunTotalDuration(run) : null;
  const elapsed = elapsedActive ? formatRunElapsed(run.startedAt, now) : null;
  const answerStreaming = !uncertain && (run.status === "queued" || run.executionStatus === "running" || (!run.executionStatus && run.status === "running"));
  const processTiming = answerStreaming ? elapsed : duration;
  const elapsedLabel = run.status === "queued" ? "已等待" : run.status === "scoring" ? "已耗时" : "已运行";
  const serviceName = run.serviceLabel || names[run.serviceKey] || run.serviceKey;
  const copyAnswer = !cleared && <RunCopyButton label="回答" getText={() => copyableRunAnswer(run.answer, run.run, following)} />;
  const rerunProps = {
    runId, allowed: run.canRerun, preservesOutput: run.rerunPreservesOutput === true,
    onCreated: (id: string) => {
      try { sessionStorage.setItem("evaluation-unified-run", id); } catch { /* 仍可通过新运行地址查看结果。 */ }
      setRun(null); setError("");
      window.dispatchEvent(new Event("evaluation-unified-change"));
      router.push(`/runs/${encodeURIComponent(id)}`);
    },
  };
  return <div className="chat-view">
    <div className="chat-top run-detail-top"><h1 className="run-detail-title" title={run.question}>{runTitle(run.question) || "运行详情"}</h1><span className={`run-dot ${run.status === "done" ? "done" : ["cancelled", "paused"].includes(run.status) ? "cancelled" : run.status === "error" ? "error" : uncertain ? "" : "running"}`} /><span className="run-detail-state">{cleared ? "输出已清除" : stateLabel} · {run.serviceLabel || names[run.serviceKey] || run.serviceKey}</span>{elapsed && <span className="run-detail-elapsed" title="从运行创建时开始计算">{elapsedLabel} {elapsed}</span>}<div className="run-detail-actions">{!cleared && <span className="run-files-anchor" ref={setFilesHost} />}
      {productChat && <Button type="button" variant="secondary" aria-expanded={scorePanelVisible} aria-controls="first-score-panel"
        onClick={() => setScorePanelRun(scorePanelVisible ? null : runId)}>首轮评分</Button>}
      {!productChat && run.canEnd && <EndRunButton runId={runId} onEnded={() => setRetry(value => value + 1)} />}
      {(!cleared || run.canRerun || run.canRescore) && <MoreActions label="更多操作">{closeMore => <>
          {!cleared && <div className="run-menu-group">
            <button type="button" className="run-action-item" aria-haspopup="dialog" onClick={() => { closeMore(); setScoreDetailOpen(true); }}><RunActionIcon action="details" />评分详情</button>
            {run.comparisonAvailable && <Link className="run-action-item" href={appendFrom(`/runs/${encodeURIComponent(runId)}/answer-comparison`, selfHref)} onClick={closeMore}><RunActionIcon action="compare" />对比模型回答</Link>}
          </div>}
          <div className="run-menu-group">
            {retryQwen && <RescoreButton runId={run.runId} allowed judge="qwenScore" label="只重评千问" revision={scoringRevision} onRefresh={() => setRetry(value => value + 1)} />}
            <RescoreButton runId={run.runId} allowed={run.canRescore} revision={scoringRevision} onRefresh={() => setRetry(value => value + 1)} />
            <RerunButton {...rerunProps} onSelect={closeMore} />
          </div>
          {!cleared && <div className="run-menu-group">
            {run.canShare && <RunShareButton key={runId} runId={runId} title={runTitle(run.question) || run.question} service={serviceName} createdAt={run.startedAt || undefined} onSelect={closeMore} />}
            <RunMarkdownExport raw run={run} readError={error} onDownloaded={closeMore} />
            <RunMarkdownExport run={run} readError={error} onDownloaded={closeMore} />
          </div>}
      </>}</MoreActions>}
      <BackLink href={backHref}>{backLabel}</BackLink>
    </div></div>
    <div className="chat-scroll"><div className="chat-scroll-inner"><div className="run-layout" data-followups={showComposer || undefined} data-score-hidden={!scorePanelVisible || undefined}>
      <RunConversation key={runId} runId={runId} conversationRef={conversationRef} run={cleared ? null : run.run} filesHost={filesHost} question={run.question} answer={run.answer} serviceName={serviceName}
        canRetryFirst={run.canRetryFirst} retryingFirst={run.firstRetry?.status === "running"} onFirstRetry={accepted => {
          if (accepted) setRun(value => value?.runId === runId ? { ...value, firstRetry: { status: "running" } } : value);
          setRetry(value => value + 1);
        }}
        available={run.researchTurnsAvailable} canSend={run.canFollowUp} canAttachFiles={run.canAttachFiles} productChat={productChat} showComposer={showComposer} waitingForFirstTurn={elapsedActive && !run.canFollowUp} firstGenerating={run.status === "running" && !uncertain} canStopGeneration={run.canStopGeneration}>
        {firstRetryButton => <>{productChat ? <ProductChatQuestion question={run.question} files={readInputFilesFromRun(run.run)} /> : <div className={`run-question-wrap${run.question.length > 600 && !questionOpen ? " is-clamped" : ""}`}>
          <div className="run-question-head"><span>题目</span><RunCopyButton label="提问" getText={() => run.question} /></div>
          <p className="run-question">{run.question}</p>
          <RunInputFileChips files={readInputFilesFromRun(run.run)} />
          {run.question.length > 600 && <button type="button" className="run-question-toggle" aria-expanded={questionOpen} onClick={() => setQuestionOpen(value => !value)}>{questionOpen ? "收起题目" : "展开全部题目"}</button>}
        </div>}
        <section className="run-answer-block">
          <div className="run-answer-head"><strong>{serviceName}</strong>{!productChat && <span>回答</span>}
            {run.comparisonGroupId && <Link className="run-score-details-link" href={appendFrom(`/compare/${encodeURIComponent(run.comparisonGroupId)}`, selfHref || `/runs/${encodeURIComponent(runId)}`)}>双服务对比</Link>}
            {!productChat && copyAnswer}</div>
          {cleared ? <p className="run-score-note">本次保存的输出和评分已清除。{replacement && <Link href={`/runs/${encodeURIComponent(replacement)}`}>查看新一轮测评</Link>}</p> : <div className="run-answer"><ConversationAnswer
            footer={<>
              <TurnFilesList round={1} />
              {productChat && <div className="product-message-actions">{copyAnswer}{firstRetryButton}</div>}
            </>}
            content={run.answer} run={run.run} streaming={answerStreaming} uncertain={uncertain} processTiming={processTiming} /></div>}
          <RunServiceDetails run={run.run} runId={run.runId} error={run.error} canReply={run.canReply} snapshotOnly={run.recoveryState === "snapshot_only"} onRefresh={() => setRetry(value => value + 1)} />
          {run.firstRetry?.status === "running" && run.firstRetry.pendingReview && <section className="run-service-section">
            <h3>{String(run.firstRetry.pendingReview.title || "请确认产品任务条件")}</h3>
            {run.canReply && <ReviewForm key={String(run.firstRetry.pendingReview.requestId)} review={run.firstRetry.pendingReview}
              runId={runId} onRefresh={() => setRetry(value => value + 1)} />}
          </section>}
          {run.firstRetry?.status === "failed" && <p className="run-score-note" role="status">已保留首轮原回答。{run.firstRetry.error}</p>}
          {stoppedFirstTurn && <p className="run-score-note">本轮已停止生成</p>}
          {run.answerTruncated && <p className="run-score-note">保存的回答已截断。</p>}
          {error && <div role="alert"><p className="eval-error">{error}</p><button type="button" className="secondary-button" onClick={() => setRetry(value => value + 1)}>重试读取运行</button></div>}
        </section></>}
      </RunConversation>
      {scorePanelVisible && <aside id="first-score-panel" className="run-panel" tabIndex={0} aria-label="评分">
        <div className="run-panel-head"><h2>{productChat ? "首轮评分" : "评分"}</h2></div>
        {ended && <p className="run-score-note">{duration ? `总耗时 ${duration}` : "总耗时未记录"}</p>}
        <p className="run-score-note">{run.scoringUsage ? <>已记录评分用量（token） {formatScoringTokens(run.scoringUsage)} · 预估费用 {formatScoringCost(run.scoringUsage)}</> : "暂无评分用量记录"}</p>
        {uncertain && <p className="run-score-note">这是已保存的运行快照，当前进程无法确认远端任务是否仍在执行，也无法结束它；已保存的内容仍可查看。</p>}
        {run.persistenceError && <p role="alert" className="run-score-note">评分保存失败，当前仅显示内存结果，请稍后重试读取。</p>}
        {run.scoreError && <p className="run-score-note">{run.scoreError}</p>}
        {cleared ? <p className="run-score-note">本次评分已清除。</p> : uncertain && (["queued", "running"].includes(run.executionStatus || run.status) || !run.scores) ? <p className="run-score-note">当前没有可确认的评分结果。</p> : <UnifiedScores scores={run.scores} run={run.run} executionStatus={run.executionStatus} />}
      </aside>}
    </div></div></div>
    <Dialog open={scoreDetailOpen} onClose={() => setScoreDetailOpen(false)} title="评分详情" description="完整查看评分、复核项和每轮依据"
      className="score-detail-dialog" footer={<Button variant="secondary" onClick={() => setScoreDetailOpen(false)}>关闭</Button>}>
      <section className="score-review-guide">
        <h3>怎么复核</h3>
        <ol>
          <li>先看“需要复核”的条目，再展开“每轮评分”，比较同一项在 3 轮里的状态和分数。</li>
          <li>展开“查看本次评判标准”，核对该项的检查方法和分值。</li>
          <li>回到回答正文，按“扣分原因”和引用依据核对是否真的缺失或说错。</li>
        </ol>
        <h3>复核后能做什么</h3>
        <p>提交复核结论后：采信保留自动结论；人工判定达标/未达标会覆盖专项判定；要求重测或标准有误会进入下一轮重测。系统会记录复核人和备注。</p>
      </section>
      <RunReview runId={runId} review={native?.review} canReview={Boolean(run.canRescore)} onReviewed={() => setRetry(value => value + 1)} />
      <UnifiedScores scores={run.scores} run={run.run} executionStatus={run.executionStatus} expand />
    </Dialog>
  </div>;
}
