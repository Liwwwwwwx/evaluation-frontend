"use client";

import { RetryReadButton } from "@/components/ui/retry-read-button";
import { useEffect, useState } from "react";
import { AnswerMarkdown } from "@/components/answer-markdown";
import { ConversationAnswer } from "@/components/conversation-answer";
import { ResultArtifacts, TurnFilesList, type SharedArtifact } from "@/components/result-artifacts";
import { ScoreSummary, type ScoreSummaryValue } from "@/components/score-summary";
import { UnifiedScores } from "@/components/unified-scores";
import { Button, EmptyState, ScopeSwitch, Tabs, tabButtonId, tabPanelId } from "@/components/ui";
import { serviceLabel } from "@/lib/batch-types";
import { evaluationMode, evaluationServiceCatalog, historicalServiceLabels } from "@/lib/evaluation-services";
import { formatRunTotalDuration, runStatusLabel } from "@/lib/run-status";
import { scenarioScoringProgress, scenarioTotalRounds, scenarioScoringForTurns } from "@/lib/scenario-scoring";
import layout from "./shared-daily-report.module.css";
import styles from "./shared-run.module.css";

type SharedDetails = { displayEvents?: Record<string, unknown>[]; productMessages?: Record<string, unknown>[] };
type Result = {
  question: string; serviceKey: string; status: string; answer: string; truncated: boolean;
  questionSourceType?: string; scenario?: unknown;
  sections: { title: string; content: string }[]; scores: ScoreSummaryValue; expiresAt: string;
  startedAt?: string | null; finishedAt?: string | null;
  artifacts?: SharedArtifact[];
  details?: SharedDetails;
  turns?: { id: string; question: string; answer: string; narration?: string; status: string; artifacts: SharedArtifact[]; details?: SharedDetails }[];

  scoreDetails?: { scores: unknown; scoring: unknown };
  conversation?: { scores: unknown; scoring?: unknown };
};
type View = { state: "loading" | "invalid" | "forbidden" | "login" | "error" } | { state: "ready"; result: Result };
const time = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short", hour12: false });

export function SharedRunContent({ shareId, result }: { shareId: string; result: Result }) {
  const service = evaluationServiceCatalog.find(item => item.key === result.serviceKey)?.label
    || historicalServiceLabels[result.serviceKey] || serviceLabel(result.serviceKey);
  const productChat = evaluationMode(result.serviceKey) === "alpha";
  const artifacts = Array.isArray(result.artifacts) ? result.artifacts : [];
  const turns = Array.isArray(result.turns) ? result.turns : [];
  const duration = formatRunTotalDuration(result);
  const hasDetails = Boolean(result.details && Array.isArray(result.details.displayEvents) && result.details.displayEvents.length);
  const [scoreTab, setScoreTab] = useState<"first" | "conversation">("first");
  const [panelView, setPanelView] = useState<"score" | "files">("score");
  const [fileCount, setFileCount] = useState(0);
  const [workspaceHost, setWorkspaceHost] = useState<HTMLDivElement | null>(null);
  const scenarioRun = result.questionSourceType === "scenario" || Boolean(result.scenario)
    || Boolean(scenarioScoringProgress(result.conversation?.scoring));
  const scenarioProgress = scenarioScoringProgress(result.conversation?.scoring, scenarioTotalRounds(result));
  const conversationScoring = scenarioRun ? scenarioScoringForTurns(result.conversation?.scoring, turns) : result.conversation?.scoring;
  const scoreTabsAvailable = !scenarioRun && (turns.length > 0 || Boolean(result.conversation));
  const activeScoreTab = scenarioRun || (scoreTabsAvailable && scoreTab === "conversation") ? "conversation" : "first";
  const workspaceTabs = [{ value: "score", label: "评分" },
    ...(fileCount > 0 ? [{ value: "files", label: <>文件 <span className="run-workspace-count">{fileCount}</span></> }] : [])];
  const activePanelView = panelView === "files" && fileCount > 0 ? "files" : "score";
  return <main className={`chat-view ${styles.page}`}>
    <header className={`chat-top ${styles.header}`}>
      <h1>评测分享</h1>
      <p>{service} · {runStatusLabel(result.status)} · 有效至 {time.format(new Date(result.expiresAt))}（北京时间）</p>
    </header>
    <div className={`run-layout ${styles.content}`}>
      <div className={`run-chat ${styles.conversation}`} tabIndex={0} aria-label="对话内容">
        <ResultArtifacts share={{ id: shareId, question: result.question, artifacts, turns }} turns={[]} headerHost={null} workspaceHost={workspaceHost} onFilesChange={setFileCount}>
          <div className="run-question-wrap"><p className="run-question">{result.question}</p></div>
          <section className="run-answer-block" aria-label="首轮回答">
            <div className="run-answer-head"><strong>{service}</strong>{!productChat && <span>回答</span>}</div>
            <div className="run-answer conversation-answer">
              {hasDetails ? <ConversationAnswer content={result.answer} run={{ details: result.details }} streaming={false} processTiming={duration} readOnlyShare /> : <>
                {(result.answer.trim() || !result.sections.length) && <AnswerMarkdown content={result.answer} readOnlyShare />}
                {result.sections.map((section, index) => <section key={index} className={`conversation-final ${styles.output}`} aria-label={section.title}>
                  <h3>{section.title}</h3><AnswerMarkdown content={section.content} readOnlyShare />
                </section>)}
              </>}
            </div>
            <TurnFilesList round={1} />
            {result.truncated && <p className="run-score-note">当前分享只包含部分回答。</p>}
          </section>
          {turns.map((turn, index) => <section key={turn.id} className={styles.turn} aria-label={`第 ${index + 2} 轮`}>
            <div className="run-question-wrap"><p className="run-question">{turn.question}</p></div>
            <div className="run-answer-block">
              <div className="run-answer-head"><strong>{service}</strong>{!productChat && <span>回答</span>}</div>
              <div className="run-answer conversation-answer">
                {turn.details && Array.isArray(turn.details.displayEvents) && turn.details.displayEvents.length
                  ? <ConversationAnswer content={turn.narration || ""} run={{ details: turn.details }} streaming={false} readOnlyShare />
                  : <AnswerMarkdown content={turn.answer} readOnlyShare />}
              </div>
              <TurnFilesList round={index + 2} />
            </div>
          </section>)}
        </ResultArtifacts>
      </div>
      <aside className={`run-workspace ${styles.scores}`} tabIndex={0} aria-label="运行工作栏">
        <div className="run-workspace-head">
          <Tabs items={workspaceTabs} value={activePanelView} onChange={(value) => setPanelView(value === "files" ? "files" : "score")}
            ariaLabel="侧栏模块" idBase="share-workspace" variant="underline" bordered={false} className="run-workspace-tabs" />
        </div>
        <div className="run-workspace-body" role="tabpanel" id={tabPanelId("share-workspace", "score")}
          aria-labelledby={tabButtonId("share-workspace", "score")} hidden={activePanelView !== "score"}>
          <div className="run-workspace-score">
            {scoreTabsAvailable && <div className="run-workspace-scope">
              <span>评分范围</span>
              <ScopeSwitch items={[{ value: "first", label: "首轮" }, { value: "conversation", label: "多轮" }]}
                value={activeScoreTab} onChange={(value) => setScoreTab(value === "conversation" ? "conversation" : "first")}
                ariaLabel="评分范围" />
            </div>}
            {duration && <p className="run-score-note">总耗时 {duration}</p>}
            {scenarioRun ? <div>
              {!result.conversation && scenarioProgress && <p className="run-score-note">多轮评分 · {scenarioProgress.completedLabel} · {scenarioProgress.resultLabel}{scenarioProgress.partial && scenarioProgress.unassessedLabel ? `；${scenarioProgress.unassessedLabel}未测，整题未测完` : ""}</p>}
              {result.conversation
                ? <UnifiedScores scores={result.conversation.scores} run={{ scoring: conversationScoring, scenario: result.scenario }} executionStatus={result.status === "error" ? "failed" : undefined} />
                : <p className="run-score-note">还没有多轮评分。</p>}
            </div> : <>
              <div hidden={scoreTabsAvailable && activeScoreTab !== "first"}>
                {result.scoreDetails
                  ? <UnifiedScores scores={result.scoreDetails.scores} run={{ scoring: result.scoreDetails.scoring }} executionStatus={result.status === "error" ? "failed" : undefined} />
                  : result.status === "error" && !Object.keys(result.scores || {}).length
                    ? <p className="run-score-note">本轮执行失败，未生成评分。</p>
                    : <ScoreSummary scores={result.scores} />}
              </div>
              {scoreTabsAvailable && <div hidden={activeScoreTab !== "conversation"}>
                <p className="run-score-note">按整段多轮对话评分，沿用首轮评判标准。</p>
                {result.conversation
                  ? <UnifiedScores scores={result.conversation.scores} run={{ scoring: result.conversation.scoring || result.scoreDetails?.scoring }} executionStatus={result.status === "error" ? "failed" : undefined} />
                  : <p className="run-score-note">还没有多轮评分。</p>}
              </div>}
            </>}
          </div>
        </div>
        <div ref={setWorkspaceHost} className="run-workspace-files" role="tabpanel" id={tabPanelId("share-workspace", "files")}
          aria-labelledby={tabButtonId("share-workspace", "files")} hidden={activePanelView !== "files"} />
      </aside>
    </div>
  </main>;
}

export function SharedRun({ shareId }: { shareId: string }) {
  const [view, setView] = useState<View>({ state: "loading" });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (!/^[a-f0-9-]{36}$/i.test(shareId)) { setView({ state: "invalid" }); return; }
      try {
        const response = await fetch(`/api/evaluation/unified/shared-runs/${encodeURIComponent(shareId)}`, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) { setView({ state: "login" }); return; }
        if (response.status === 403) { setView({ state: "forbidden" }); return; }
        if (response.status === 404) { setView({ state: "invalid" }); return; }
        if (!response.ok) throw Error("分享结果暂不可用");
        const result = await response.json() as Result;
        if (typeof result?.answer !== "string" || typeof result.question !== "string" || !Array.isArray(result.sections)
          || !Number.isFinite(Date.parse(result.expiresAt))) throw Error("分享数据格式异常");
        if (!controller.signal.aborted) setView({ state: "ready", result });
      } catch { if (!controller.signal.aborted) setView({ state: "error" }); }
    }
    void load();
    return () => controller.abort();
  }, [shareId, retry]);

  const result = view.state === "ready" ? view.result : null;
  if (result) return <SharedRunContent shareId={shareId} result={result} />;
  const title = { loading: "正在读取评测结果…", invalid: "分享链接已失效", forbidden: "没有测评查看权限",
    login: "登录后查看分享", error: "暂时无法读取评测结果", ready: "" };
  return <main className={layout.page}>
    <header className={layout.header}>
      <p className={layout.brand}>Science 评测 · 团队分享</p>
      <h1>评测结果</h1>
    </header>
    <EmptyState state={view.state === "loading" ? "loading" : view.state === "error" ? "error" : "forbidden"}
      title={title[view.state]}
      description={view.state === "invalid" ? "请联系分享人获取新链接。" : undefined}
      action={view.state === "error" ? <RetryReadButton variant="secondary" onClick={() => { setView({ state: "loading" }); setRetry(value => value + 1); }}>重试</RetryReadButton>
        : view.state === "login" ? <Button href={`/login?next=${encodeURIComponent(`/shared/runs/${shareId}`)}`}>登录</Button> : undefined} />
  </main>;
}
