"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ResultArtifacts, TurnFilesList } from "@/components/result-artifacts";
import { FollowupDraftContext } from "@/components/conversation-blocks";
import { ConversationNavigation } from "@/components/conversation-navigation";
import { AnswerMarkdown } from "@/components/answer-markdown";
import { RunCopyButton } from "@/components/run-copy-button";
import { RunInputFileChips, RunInputFilePicker } from "@/components/run-input-file-picker";
import { Button, ConfirmDialog } from "@/components/ui";
import { ArrowUpIcon, CheckIcon, RunActionIcon, StopIcon } from "@/components/ui/icons";
import { copyText } from "@/lib/clipboard";
import { createRequestKey } from "@/lib/request-key";
import { attachmentSelection, readInputFiles, type RunInputFile } from "@/lib/run-input-files";
import styles from "./research-followups.module.css";

type Turn = {
  id: string;
  question: string;
  status: "running" | "done" | "failed";
  answer: string;
  progress?: string;
  error?: string;
  files?: RunInputFile[];
  artifacts?: unknown[];
  sentMaterialConditions?: { target_formula: string; max_candidates: number };
};

async function readTurns(response: Response): Promise<Turn[]> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data?.turns)) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "追问记录读取失败");
  return data.turns;
}

function CopyAnswerAction({ label, getText }: { label: string; getText: () => string }) {
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    if (timer.current) clearTimeout(timer.current);
    try {
      const value = getText();
      if (!value.trim()) { setMessage(`暂无可复制的${label}`); return; }
      await copyText(value);
      setCopied(true);
      setMessage("已复制");
      timer.current = setTimeout(() => { setCopied(false); setMessage(""); }, 2000);
    } catch { setMessage("复制失败，请手动选择文本"); }
  }
  return <>
    <button type="button" className={styles.iconAction} aria-label={`复制${label}`} title={message || `复制${label}`} onClick={() => void copy()}>
      {copied ? <CheckIcon /> : <RunActionIcon action="copy" />}
    </button>
    <span className="sr-only" role="status">{message}</span>
  </>;
}

type Props = {
  runId: string;
  run: unknown;
  filesHost: HTMLElement | null;
  conversationRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  serviceName: string;
  question: string;
  answer: string;
  available?: boolean;
  canSend?: boolean;
  canAttachFiles?: boolean;
  fixedMaterial?: boolean;
};

export function RunConversation({ run, filesHost, runId, conversationRef, children, serviceName, question, answer, available, canSend, canAttachFiles, fixedMaterial }: Props) {
  const url = `/api/evaluation/unified/runs/${encodeURIComponent(runId)}/turns`;
  const inputId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<RunInputFile[]>([]);
  const [loadError, setLoadError] = useState("");
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  const [acting, setActing] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Turn | null>(null);
  const [refresh, setRefresh] = useState(0);
  const submission = useRef<AbortController | null>(null);
  const request = useRef<{ key: string; payload: string; question: string; after: number } | null>(null);
  const lastTurn = turns?.at(-1);
  const lastTurnId = lastTurn?.id;
  const runningAny = Boolean(turns?.some(turn => turn.status === "running"));
  const atBottom = useRef(true);
  const draftError = draft.trim().length > 2000 ? "追问最多 2000 个字符，请精简后发送。" : "";
  const canSubmit = available && canSend && turns !== null && !loadError && !sending && !acting &&
    !runningAny && (!files.length || canAttachFiles) && !draftError && Boolean(draft.trim());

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
          setSendError("");
        }
        if (rows.some(turn => turn.status === "running")) timer = setTimeout(load, 2000);
      } catch (reason) {
        if (!controller.signal.aborted && !submission.current) setLoadError(reason instanceof Error ? reason.message : "追问记录读取失败");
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
    setSendError("");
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
    setSendError("");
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
      if (!controller.signal.aborted) setSendError(reason instanceof Error ? reason.message : "追问发送失败");
    } finally {
      submission.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  async function command(turn: Turn, action: "stop" | "retry" | "delete") {
    if (!canSend || acting) return false;
    setActing(`${action}:${turn.id}`);
    setSendError("");
    try {
      const endpoint = `${url}/${encodeURIComponent(turn.id)}${action === "delete" ? "" : `/${action}`}`;
      const response = await fetch(endpoint, action === "delete"
        ? { method: "DELETE", signal: AbortSignal.timeout(15000) }
        : { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: "{}", signal: AbortSignal.timeout(15000) });
      const rows = await readTurns(response);
      setTurns(rows);
      if (action !== "delete") atBottom.current = true;
      // 重新读取以取消可能仍在途的旧轮询，避免删除或中止后被旧响应覆盖。
      setRefresh(value => value + 1);
      return true;
    } catch (reason) {
      setSendError(reason instanceof Error ? reason.message : "追问操作失败");
      return false;
    } finally {
      setActing("");
    }
  }

  function stopRunning() {
    const running = turns?.find(turn => turn.status === "running");
    if (running) void command(running, "stop");
  }

  async function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    await command(target, "delete");
    setDeleteTarget(null);
  }

  const readFailure = loadError && <div className={styles.loadError}>
    <p className="run-score-note" role="alert">{loadError}</p>
    <Button type="button" size="sm" onClick={() => setRefresh(value => value + 1)}>重试读取</Button>
  </div>;

  return <ResultArtifacts run={run} runId={runId} turns={available && turns ? turns : []} headerHost={filesHost}>
    <div className={styles.conversation}>
      <ConversationNavigation history={conversationRef} entries={[
        { id: "first", question, answer },
        ...(turns || []).map(turn => ({ id: turn.id, question: turn.question, answer: turn.answer || (turn.status === "running" ? turn.progress || "等待服务返回内容…" : turn.error || "") })),
      ]} />
      <div ref={conversationRef} className={`run-chat ${styles.history}`} role="region" aria-label="对话内容" tabIndex={0}
        onScroll={({ currentTarget: node }) => { atBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 2; }}>
        <div data-conversation-turn={0} tabIndex={-1} className={styles.firstTurn}>
          <FollowupDraftContext.Provider value={available && canSend && !sending ? fillDraft : undefined}>
            {children}
          </FollowupDraftContext.Provider>
        </div>
        {available && turns?.map((turn, index) => <div key={turn.id} data-conversation-turn={index + 1} tabIndex={-1} className={styles.turn}>
          <div className="run-question-wrap">
            <p className="run-question">{turn.question}</p>
            <RunInputFileChips files={readInputFiles(turn.files)} />
            <RunCopyButton label="提问" getText={() => turn.question} />
          </div>
          <section className="run-answer-block">
            <div className="run-answer-head">
              <strong>{serviceName}</strong>
            </div>
            {turn.sentMaterialConditions && <p className={styles.sentConditions}>
              <span>测评端发送的条件</span>
              <span>化学式 <code>{turn.sentMaterialConditions.target_formula}</code></span>
              <span>候选数 <strong>{turn.sentMaterialConditions.max_candidates}</strong></span>
            </p>}
            {turn.answer && <div className="run-answer">
              <AnswerMarkdown content={turn.answer} streaming={turn.status === "running"} />
            </div>}
            {turn.status === "running" && <p role="status" className="run-score-note">
              {turn.progress || (turn.answer ? "正在生成…" : "已提交，等待服务返回内容…")}
            </p>}
            {turn.status === "failed" && <p role="status" className="run-score-note">{turn.error || "本轮追问失败"}</p>}
            <TurnFilesList round={index + 2} />
            {turn.status !== "running" && <div className={styles.actions}>
              {turn.answer && <CopyAnswerAction label="回答" getText={() => turn.answer} />}
              {canSend && turn.status === "failed" && <button type="button" className={styles.iconAction} aria-label="重新生成"
                title="重新生成" disabled={Boolean(acting)} onClick={() => void command(turn, "retry")}>
                {acting === `retry:${turn.id}` ? <span className="eval-spinner" /> : <RunActionIcon action="retry" />}
              </button>}
              {canSend && <button type="button" className={styles.iconAction} aria-label="删除这条追问"
                title="删除" disabled={Boolean(acting)} onClick={() => setDeleteTarget(turn)}>
                <RunActionIcon action="delete" />
              </button>}
            </div>}
          </section>
        </div>)}
        {available && !canSend && readFailure}
      </div>
    {available && canSend && <div className={styles.footer}>
      {readFailure}
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <RunInputFileChips files={files} disabled={sending} onRemove={id => setFiles(value => value.filter(file => file.id !== id))} />
        <label className="sr-only" htmlFor={inputId}>继续追问</label>
        <div className={styles.entry}>
          {canAttachFiles && <RunInputFilePicker compact files={files} onChange={setFiles} disabled={sending} />}
          <textarea ref={inputRef} id={inputId} value={draft} maxLength={2000} rows={1} readOnly={sending} enterKeyHint="send"
            aria-describedby={draftError || sendError ? `${inputId}-error` : undefined}
            placeholder={fixedMaterial ? "换元素或改候选数…" : "继续追问…"}
            onChange={event => { setDraft(event.target.value); setSendError(""); }}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              void submit();
            }} />
          {runningAny ? <Button type="button" variant="icon" className={styles.send} aria-label="停止生成" title="停止生成"
            aria-busy={acting.startsWith("stop:") || undefined} disabled={Boolean(acting)} onClick={stopRunning}>
            <span className={styles.sendIcon} aria-hidden="true">
              {acting.startsWith("stop:") ? <span className="eval-spinner" /> : <StopIcon />}
            </span>
          </Button> : <Button type="submit" variant="icon" className={styles.send} aria-label="发送追问" title="发送追问"
            aria-busy={sending || undefined} disabled={!canSubmit}>
            <span className={styles.sendIcon} aria-hidden="true">
              {sending ? <span className="eval-spinner" /> : <ArrowUpIcon />}
            </span>
          </Button>}
        </div>
        {(draftError || sendError) && <p id={`${inputId}-error`} className={styles.sendError} role="alert">{draftError || sendError}</p>}
      </form>
    </div>}
    </div>
    <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => { if (!acting.startsWith("delete:")) setDeleteTarget(null); }}
      onConfirm={() => void confirmDelete()} title="删除这条追问？"
      description="删除后，这条提问和回答会从对话中移除，不再作为后续追问的上下文；已生成的文件入口也会一并移除。"
      confirmLabel="删除" danger busy={acting.startsWith("delete:")} />
  </ResultArtifacts>;
}
