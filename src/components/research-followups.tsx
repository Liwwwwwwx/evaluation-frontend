"use client";

import { RetryReadButton } from "@/components/ui/retry-read-button";
import { App } from "antd";
import { AnswerWaiting } from "@/components/answer-waiting";
import { describeError } from "@/lib/error-message";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ReviewForm } from "@/components/run-service-details";
import { ResultArtifacts, TurnFilesList } from "@/components/result-artifacts";
import { FollowupDraftContext } from "@/components/conversation-blocks";
import { ConversationNavigation } from "@/components/conversation-navigation";
import { ConversationAnswer } from "@/components/conversation-answer";
import { copyableRunAnswer } from "@/lib/copy-run-answer";
import { AnswerMarkdown } from "@/components/answer-markdown";
import { useComposerFiles } from "./use-composer-files";
import { ProductChatQuestion } from "@/components/product-chat-question";
import { RunCopyButton } from "@/components/run-copy-button";
import { RunInputFileChips, RunInputFilePicker } from "@/components/run-input-file-picker";
import { Button, ConfirmDialog } from "@/components/ui";
import { ArrowUpIcon, RunActionIcon, StopIcon } from "@/components/ui/icons";
import { createRequestKey } from "@/lib/request-key";
import { attachmentSelection, readInputFiles, type RunInputFile } from "@/lib/run-input-files";
import styles from "./research-followups.module.css";

type Turn = {
  id: string;
  question: string;
  status: "running" | "done" | "failed" | "stopped";
  answer: string;
  progress?: string;
  productOutput?: Record<string, unknown>;
  productCheckpoint?: Record<string, unknown>;
  error?: string;
  retryError?: string;
  retrying?: boolean;
  files?: RunInputFile[];
  artifacts?: unknown[];
  sentMaterialConditions?: { target_formula: string; max_candidates: number };
};

async function readTurns(response: Response): Promise<Turn[]> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data?.turns)) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "追问记录读取失败");
  return data.turns;
}

type Props = {
  runId: string;
  run: unknown;
  filesHost: HTMLElement | null;
  workspaceHost?: HTMLElement | null;
  onFilesChange?: (count: number) => void;
  conversationRef: RefObject<HTMLDivElement | null>;
  children: (firstRetryButton: ReactNode) => ReactNode;
  canRetryFirst?: boolean;
  retryingFirst: boolean;
  onFirstRetry: (accepted: boolean) => void;
  serviceName: string;
  question: string;
  answer: string;
  available?: boolean;
  canSend?: boolean;
  canAttachFiles?: boolean;
  showComposer: boolean;
  waitingForFirstTurn: boolean;
  firstGenerating: boolean;
  canStopGeneration?: boolean;
  productChat?: boolean;
  onActivityChange?: (active: boolean) => void;
};

export function RunConversation({ run, filesHost, workspaceHost, onFilesChange, onActivityChange, runId, conversationRef, children, serviceName, question, answer, available, canSend, canAttachFiles, showComposer, waitingForFirstTurn, firstGenerating, canStopGeneration, productChat, canRetryFirst, retryingFirst, onFirstRetry }: Props) {
  const url = `/api/evaluation/unified/runs/${encodeURIComponent(runId)}/turns`;
  const inputId = useId();
  const { message } = App.useApp();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<RunInputFile[]>([]);
  const [loadError, setLoadError] = useState("");
  const [sending, setSending] = useState(false);
  const firstRetryKey = useRef<string | null>(null);
  const retryKeys = useRef(new Map<string, string>());
  const [acting, setActing] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Turn | null>(null);
  const [refresh, setRefresh] = useState(0);
  const submission = useRef<AbortController | null>(null);
  const request = useRef<{ key: string; payload: string; question: string; after: number } | null>(null);
  const lastTurn = turns?.at(-1);
  const lastTurnId = lastTurn?.id;
  const [stopRequestedFor, setStopRequestedFor] = useState("");
  const runningAny = Boolean(turns?.some(turn => turn.status === "running"));
  const generatingTurn = (firstGenerating || retryingFirst) ? "first" : turns?.find(turn => turn.status === "running")?.id;
  const followupBusy = Boolean(runningAny || sending || (acting.startsWith("retry:") && acting !== "retry:first-answer"));
  useEffect(() => { onActivityChange?.(followupBusy); }, [followupBusy, onActivityChange]);
  const stopping = !!generatingTurn && (stopRequestedFor === generatingTurn || acting.startsWith("stop:"));
  const atBottom = useRef(true);
  const draftError = draft.trim().length > 2000 ? "追问最多 2000 个字符，请精简后发送。" : "";
  const failedProductTurn = productChat && turns?.some(turn => turn.status === "failed");
  const { uploading, onPaste } = useComposerFiles(files, setFiles, !!canAttachFiles, sending || !!failedProductTurn || !canSend);
  const canSubmit = !uploading && showComposer && !failedProductTurn && available && canSend && turns !== null && !loadError && !sending && !acting &&
    !runningAny && !retryingFirst && (!files.length || canAttachFiles) && !draftError && Boolean(draft.trim());

  useEffect(() => {
    if (!available || sending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
        const rows = await readTurns(await fetch(url, { signal, cache: "no-store" }));
        if (controller.signal.aborted || submission.current) return;
        setTurns(rows);
        setLoadError("");
        const pending = request.current;
        if (pending && rows.some(turn => turn.id === pending.key)) {
          request.current = null;
          setDraft(value => value.trim() === pending.question ? "" : value);
          setFiles(value => JSON.stringify({ question: pending.question, ...attachmentSelection(value) }) === pending.payload ? [] : value);

        }
        if (rows.some(turn => turn.status === "running")) timer = setTimeout(load, 2000);
      } catch (reason) {
        if (!controller.signal.aborted && !submission.current) setLoadError(describeError(reason, "追问记录读取失败"));
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [available, url, refresh, sending]);

  useLayoutEffect(() => {
    const node = conversationRef.current;
    if (!node) return;
    // 历史轮次和图片可能稍后才撑开正文；用户已向上翻阅时保留其位置。
    function alignBottom() {
      if (node && atBottom.current) node.scrollTop = node.scrollHeight;
    }
    alignBottom();
    const observer = new ResizeObserver(alignBottom);
    observer.observe(node);
    for (const turn of node.children) observer.observe(turn);
    return () => observer.disconnect();
  }, [conversationRef, lastTurnId]);

  function fillDraft(prompt: string) {
    setDraft(prompt);

    inputRef.current?.focus();
  }

  async function submit() {
    if (!canSubmit || !turns || submission.current) return;
    const question = draft.trim();
    const selection = { question, ...attachmentSelection(files) };
    const payload = JSON.stringify(selection);
    const previous = request.current;
    const next = previous?.payload === payload ? previous : { key: createRequestKey(), payload, question, after: turns.length };
    request.current = next;
    const controller = new AbortController();
    submission.current = controller;
    setSending(true);

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": next.key },
        body: JSON.stringify({ ...selection, after: next.after }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      if (response.status === 409) request.current = null;
      const rows = await readTurns(response);
      if (controller.signal.aborted) return;
      atBottom.current = true;
      setTurns(rows);
      setDraft("");
      setFiles([]);
      request.current = null;
    } catch (reason) {
      if (!controller.signal.aborted) void message.error({ key: "send-followup", content: describeError(reason, "追问发送失败") });
    } finally {
      submission.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  async function retryFirst() {
    if (!canRetryFirst || retryingFirst || acting || runningAny || sending || (available && !turns)) return;
    setActing("retry:first-answer");
    firstRetryKey.current ??= createRequestKey();
    let accepted = false;
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}/retry-first`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": firstRetryKey.current },
        body: "{}", signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) firstRetryKey.current = null;
        const data = await response.json().catch(() => null);
        throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "首轮重新生成请求失败");
      }
      accepted = true;
      firstRetryKey.current = null;
      setStopRequestedFor("");
      void message.success({ key: "first-retry", content: "已提交首轮重新生成请求" });
    } catch (reason) {
      void message.error({ key: "first-retry", content: describeError(reason, "无法确认首轮重试结果") });
    } finally {
      onFirstRetry(accepted);
      setActing("");
    }
  }

  async function command(turn: Turn, action: "stop" | "retry" | "delete") {
    if (!canSend || acting) return false;
    setActing(`${action}:${turn.id}`);

    try {
      const key = action === "retry" ? retryKeys.current.get(turn.id) || createRequestKey() : createRequestKey();
      if (action === "retry") retryKeys.current.set(turn.id, key);
      const endpoint = `${url}/${encodeURIComponent(turn.id)}${action === "delete" ? "" : `/${action}`}`;
      const response = await fetch(endpoint, action === "delete"
        ? { method: "DELETE", signal: AbortSignal.timeout(15000) }
        : { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: "{}", signal: AbortSignal.timeout(15000) });
      if (response.status >= 400 && response.status < 500) retryKeys.current.delete(turn.id);
      const rows = await readTurns(response);
      if (action === "retry") {
        retryKeys.current.delete(turn.id);
        setStopRequestedFor("");
        void message.success({ key: "turn-retry", content: "已提交本轮重新生成请求" });
      }
      if (action === "delete") void message.success({ key: "turn-delete", content: "已删除追问" });
      if (action === "stop") void message.info({ key: "turn-stop", content: "已提交停止请求" });
      setTurns(rows);
      if (action === "stop") atBottom.current = true;
      // 重新读取以取消可能仍在途的旧轮询，避免删除或中止后被旧响应覆盖。
      setRefresh(value => value + 1);
      return true;
    } catch (reason) {
      void message.error({ key: "turn-" + action, content: describeError(reason, "追问操作失败") });
      return false;
    } finally {
      setActing("");
    }
  }

  async function stopRunning() {
    if (!generatingTurn || stopping || acting) return;
    if (firstGenerating || retryingFirst) {
      if (!canStopGeneration) return;
      setActing("stop:first");

      try {
        const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}/end`, {
          method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: "{}", signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => null);
          throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "停止生成失败，请重试");
        }
        setStopRequestedFor("first");
      } catch (reason) { void message.error({ key: "stop-first", content: describeError(reason, "停止生成失败，请重试") }); }
      finally { setActing(""); }
      return;
    }
    const running = turns?.find(turn => turn.status === "running");
    if (running && await command(running, "stop")) setStopRequestedFor(running.id);
  }

  async function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    await command(target, "delete");
    setDeleteTarget(null);
  }

  function turnActions(turn: Turn) {
    if (turn.status === "running" && !turn.retrying) return null;
    return <div className={styles.actions}>
      {(turn.answer || turn.productOutput) && <RunCopyButton iconClassName={styles.iconAction} label="回答" getText={() => turn.productOutput
        ? copyableRunAnswer(turn.answer, { details: turn.productOutput }) : turn.answer} />}
      {canSend && (productChat || turn.status === "failed") && <button type="button" className={styles.iconAction} aria-label="重新生成本轮"
        title="重新生成本轮" aria-busy={turn.retrying || undefined} disabled={Boolean(acting) || runningAny || sending || firstGenerating || retryingFirst} onClick={() => void command(turn, "retry")}>
        {turn.retrying || acting === `retry:${turn.id}` ? <span className="eval-spinner" /> : <RunActionIcon action="retry" />}
      </button>}
      {canSend && !productChat && <button type="button" className={styles.iconAction} aria-label="删除这条追问"
        title="删除" disabled={Boolean(acting)} onClick={() => setDeleteTarget(turn)}>
        <RunActionIcon action="delete" />
      </button>}
    </div>;
  }

  const readFailure = loadError && <div className={styles.loadError}>
    <p className="run-score-note" role="alert">{loadError}</p>
    <RetryReadButton type="button" size="sm" onClick={() => setRefresh(value => value + 1)}>重试读取</RetryReadButton>
  </div>;

  return <ResultArtifacts run={run} runId={runId} turns={available && turns ? turns : []} firstQuestion={question} headerHost={filesHost} workspaceHost={workspaceHost} onFilesChange={onFilesChange}>
    <div className={styles.conversation} data-product-chat={productChat || undefined}>
      <ConversationNavigation history={conversationRef} entries={[
        { id: "first", question, answer },
        ...(turns || []).map(turn => ({ id: turn.id, question: turn.question, answer: turn.answer || (turn.status === "running" ? turn.progress || "…" : turn.error || "") })),
      ]} />
      <FollowupDraftContext.Provider value={showComposer && available && canSend && !sending && !failedProductTurn ? fillDraft : undefined}>
      <div ref={conversationRef} className={`run-chat ${styles.history}`} role="region" aria-label="对话内容" tabIndex={0}
        onScroll={({ currentTarget: node }) => { atBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 2; }}>
        <div data-conversation-turn={0} tabIndex={-1} className={styles.firstTurn}>
          {children((canRetryFirst || retryingFirst) && <button type="button" className={styles.iconAction}
            aria-label="重新生成首轮回答" title="重新生成首轮回答" aria-busy={retryingFirst || undefined}
            disabled={(available && !turns) || !!loadError || !!acting || sending || runningAny || firstGenerating || retryingFirst}
            onClick={() => void retryFirst()}>
            {retryingFirst || acting === "retry:first-answer" ? <span className="eval-spinner" /> : <RunActionIcon action="retry" />}
          </button>)}
        </div>
        {available && turns?.map((turn, index) => <div key={turn.id} data-conversation-turn={index + 1} tabIndex={-1} className={styles.turn}>
          {productChat ? <ProductChatQuestion question={turn.question} files={readInputFiles(turn.files)} /> : <div className="run-question-wrap">
            <p className="run-question">{turn.question}</p>
            <RunInputFileChips files={readInputFiles(turn.files)} />
            <RunCopyButton label="提问" getText={() => turn.question} />
          </div>}
          <section className="run-answer-block">
            <div className="run-answer-head">
              <strong>{serviceName}</strong>
            </div>
            {turn.sentMaterialConditions && <p className={styles.sentConditions}>
              <span>测评端发送的条件</span>
              <span>化学式 <code>{turn.sentMaterialConditions.target_formula}</code></span>
              <span>候选数 <strong>{turn.sentMaterialConditions.max_candidates}</strong></span>
            </p>}
            {(turn.answer || turn.productOutput) && <div className="run-answer">
              {turn.productOutput ? <ConversationAnswer content={turn.answer} run={{ details: turn.productOutput }} footer={<>{turn.status !== "running" && !turn.retrying && <TurnFilesList round={index + 2} />}{turnActions(turn)}</>} streaming={turn.status === "running" && !turn.retrying} />
                : <AnswerMarkdown content={turn.answer} streaming={turn.status === "running" && !turn.retrying} />}
            </div>}
            {turn.status === "running" && !turn.productOutput && (turn.progress
              ? <p role="status" className="run-score-note">{turn.progress}</p>
              : !turn.answer.trim() && <AnswerWaiting />)}
            {turn.status === "running" && turn.productCheckpoint && canSend && <section className="run-service-section">
              <h3>{String(turn.productCheckpoint.title || "请确认产品任务条件")}</h3>
              <details><summary>查看服务提出的条件</summary><pre>{JSON.stringify(turn.productCheckpoint.data, null, 2)}</pre></details>
              <ReviewForm key={String(turn.productCheckpoint.requestId)} review={turn.productCheckpoint} runId={runId} turnId={turn.id} onRefresh={() => setRefresh(value => value + 1)} />
            </section>}
            {turn.status === "stopped" && <p role="status" className="run-score-note">本轮已停止生成</p>}
            {turn.retryError && <p role="status" className="run-score-note">已保留原回答。{turn.retryError}</p>}
            {turn.status === "failed" && <p role="status" className="run-score-note">{turn.error || "本轮追问失败"}</p>}
            {!turn.productOutput && turn.status !== "running" && !turn.retrying && <TurnFilesList round={index + 2} />}
            {!turn.productOutput && turnActions(turn)}
          </section>
        </div>)}
        {available && !showComposer && readFailure}
      </div>
      </FollowupDraftContext.Provider>
    {showComposer && <div className={styles.footer}>
      {readFailure}
      {failedProductTurn && <p className="run-score-note">请先重新生成失败的追问，再继续对话。</p>}
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <RunInputFileChips files={files} disabled={sending || uploading} onRemove={id => setFiles(value => value.filter(file => file.id !== id))} />
        <label className="sr-only" htmlFor={inputId}>继续追问</label>
        <div className={styles.entry}>
          {canAttachFiles && <RunInputFilePicker compact nativeUpload={productChat} files={files} onChange={setFiles} disabled={sending || uploading} />}
          <textarea onPaste={onPaste} ref={inputRef} id={inputId} value={draft} maxLength={2000} rows={1} readOnly={sending || failedProductTurn || (!waitingForFirstTurn && !canSend)} enterKeyHint="send"
            aria-describedby={draftError ? `${inputId}-error` : undefined}
            placeholder={canSend ? "继续追问…" : waitingForFirstTurn ? "首轮完成后可发送追问…" : "当前对话无法继续追问"}
            onChange={event => { setDraft(event.target.value); }}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              void submit();
            }} />
          {generatingTurn ? <Button type="button" variant="icon" className={styles.send} aria-label="停止生成" title="停止生成"
            aria-busy={stopping || undefined} disabled={stopping || !canStopGeneration || Boolean(acting)} onClick={stopRunning}>
            <span className={styles.sendIcon} aria-hidden="true">
              {stopping ? <span className="eval-spinner" /> : <StopIcon />}
            </span>
          </Button> : <Button type="submit" variant="icon" className={styles.send} aria-label="发送追问" title="发送追问"
            aria-busy={sending || undefined} disabled={!canSubmit}>
            <span className={styles.sendIcon} aria-hidden="true">
              {sending || uploading ? <span className="eval-spinner" /> : <ArrowUpIcon />}
            </span>
          </Button>}
        </div>
        {draftError && <p id={`${inputId}-error`} className={styles.sendError} role="alert">{draftError}</p>}
      </form>
    </div>}
    </div>
    <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => { if (!acting.startsWith("delete:")) setDeleteTarget(null); }}
      onConfirm={() => void confirmDelete()} title="删除这条追问？"
      description="删除后，这条提问和回答会从对话中移除，不再作为后续追问的上下文；已生成的文件入口也会一并移除。"
      confirmLabel="删除" danger busy={acting.startsWith("delete:")} />
  </ResultArtifacts>;
}
