"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnswerMarkdown } from "@/components/answer-markdown";
import { Button, Dialog } from "@/components/ui";
import { useActionMessage } from "@/components/ui/action-message";
import { buildHumanReviewContext, reviewDecisionLabels, type ReviewCheck } from "@/lib/human-review";
import { createRequestKey } from "@/lib/request-key";
import { describeError } from "@/lib/error-message";
import styles from "./human-review.module.css";

type RecordValue = Record<string, unknown>;
type AiItem = { id: string; level: string; reason: string };
type AiDraft = { decision: string; confidence: string; note: string; items: AiItem[]; needsHuman: string[]; model?: string; at?: string; adopted?: boolean };
const object = (value: unknown): RecordValue | null => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
const text = (value: unknown) => typeof value === "string" ? value : "";

const decisions = [
  { value: "accepted", label: "认可自动结论" },
  { value: "passed", label: "人工判定符合本题要求" },
  { value: "below", label: "人工判定不符合本题要求" },
  { value: "retest", label: "标记需要重测" },
  { value: "standard_issue", label: "标记标准有误" }
];
const hints: Record<string, string> = {
  below: "请在判断依据中指出未满足的具体条目和原文位置。",
  retest: "仅保存重测标记，不会自动执行；需要重测时请另行发起。",
  standard_issue: "仅记录标准问题，不会自动修改标准或重测。"
};
const confidenceLabels: Record<string, string> = { high: "高", medium: "中", low: "低", "高": "高", "中": "中", "低": "低" };
const levelLabels: Record<string, string> = { ok: "不影响交付", warn: "需人工确认", blocking: "实质缺失" };
const unsafeQuote = /[\n\r|#*_`[\]<>]/;
const numberSymbol = (index: number) => String.fromCharCode(0x2460 + Math.max(0, Math.min(19, index)));

function recordAi(value: unknown): AiDraft | null {
  const item = object(value);
  if (!item) return null;
  const items = Array.isArray(item.items) ? item.items.map(object).filter((entry): entry is RecordValue => !!entry && !!text(entry.id) && !!text(entry.level)).map(entry => ({ id: text(entry.id), level: text(entry.level), reason: text(entry.reason) })) : [];
  const needsHuman = Array.isArray(item.needsHuman) ? item.needsHuman.filter((id): id is string => typeof id === "string") : [];
  return { decision: text(item.decision), confidence: text(item.confidence), note: text(item.note), items, needsHuman, model: text(item.model), at: text(item.at), adopted: item.adopted === true };
}

function annotateAnswer(answer: string, checks: ReviewCheck[]) {
  let value = answer;
  checks.forEach((check, index) => {
    const quote = check.results.flatMap(result => result.evidence).map(entry => entry.quote).find(quote => quote && quote.length >= 8 && quote.length <= 180 && !unsafeQuote.test(quote));
    if (!quote) return;
    const offset = value.indexOf(quote);
    if (offset < 0) return;
    const mark = `<mark>${numberSymbol(index)} ${quote}</mark>`;
    value = value.slice(0, offset) + mark + value.slice(offset + quote.length);
  });
  return value;
}

function DraftStrip({ ai, state, error, labels, decision, note }: { ai: AiDraft | null; state: "idle" | "loading" | "ready" | "error"; error: string; labels: string[]; decision: string; note: string }) {
  if (state === "idle" && !ai) return null;
  if (state === "loading" && !ai) return <div className={styles.aiStrip} aria-live="polite"><span className={styles.aiBadge}>AI</span><div className={styles.aiMain}><strong>AI 正在预复核…</strong><p>可以先核对原文，结论和依据会自动预填。</p></div></div>;
  if (state === "error" && !ai) {
    const detail = error.replace(/^AI\s*预复核暂不可用[，,。：:\s]*/, "").trim();
    return <div className={styles.aiStrip} role="status"><span className={styles.aiBadge}>AI</span><div className={styles.aiMain}><strong>AI 预复核暂不可用</strong><p>{detail || "按人工复核继续，结论和依据需要手动填写。"}</p></div></div>;
  }
  if (!ai) return null;
  const changed = Boolean(decision && (decision !== ai.decision || note !== ai.note));
  return <div className={styles.aiStrip}>
    <span className={styles.aiBadge}>AI</span>
    <div className={styles.aiMain}>
      <div className={styles.aiLine}><strong>复核建议：{reviewDecisionLabels[ai.decision] || "需人工确认"}</strong><span className={styles.aiConfidence}>置信度 {confidenceLabels[ai.confidence] || "中"}</span></div>
      <p>{labels.length ? `${labels.length} 项建议人工确认` : "没有额外需要人工确认的条目"}{labels.map(label => <span className={styles.aiChip} key={label}>{label}</span>)}</p>
    </div>
    <span className={styles.aiApplied}>{changed ? "已人工修改" : decision ? "已预填结论与依据" : "待填写结论"}</span>
  </div>;
}

export function HumanReviewDialog({ runId, question, answer, scores, run, scopeLabel, review, canReview, specialty, onReviewed, onClose }: {
  runId: string; question: string; answer?: string; scores: unknown; run: unknown; scopeLabel: string; review: unknown;
  canReview: boolean; specialty: boolean; onReviewed: () => void; onClose: () => void;
}) {
  const record = object(review);
  const savedAi = recordAi(record?.ai);
  const [editing, setEditing] = useState(!record);
  const [decision, setDecision] = useState(typeof record?.decision === "string" ? record.decision : "");
  const [note, setNote] = useState(typeof record?.note === "string" ? record.note : "");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"attention" | "requirements" | "fixed">("attention");
  const [selected, setSelected] = useState<string | null>(null);
  const [questionOpen, setQuestionOpen] = useState(false);
  const [ai, setAi] = useState<AiDraft | null>(savedAi);
  const [aiState, setAiState] = useState<"idle" | "loading" | "ready" | "error">(savedAi ? "ready" : "idle");
  const [aiError, setAiError] = useState("");
  const docRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const aiRequested = useRef(false);
  const showMessage = useActionMessage();
  const context = useMemo(() => buildHumanReviewContext(scores, run), [scores, run]);
  const attention = useMemo(() => [...context.requirements, ...context.fixed].filter(item => item.attention), [context]);
  const annotated = useMemo(() => annotateAnswer(typeof answer === "string" ? answer : "", attention), [answer, attention]);
  const byId = useMemo(() => new Map([...context.requirements, ...context.fixed].map(item => [item.id, item])), [context]);
  const reviewItems = tab === "attention" ? attention : tab === "requirements" ? context.requirements : context.fixed;
  const current = reviewItems.find(item => item.id === selected) || reviewItems[0] || null;
  const currentId = current?.id || "";
  const aiChanged = Boolean(ai && decision && (decision !== ai.decision || note !== ai.note));
  const aiForItems = tab === "attention" ? ai : null;
  const aiItem = (id: string) => aiForItems?.items.find(item => item.id === id) || null;
  const needsLabels = (ai?.needsHuman || []).map(id => byId.get(id)?.label || id).filter(Boolean);
  const reviewedAt = typeof record?.at === "string" ? new Date(record.at) : null;

  useEffect(() => {
    if (!editing || !canReview || record || aiRequested.current || scopeLabel !== "首轮评分") return;
    aiRequested.current = true;
    setAiState("loading");
    setAiError("");
    fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}/review-ai`, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: JSON.stringify({ context, scopeLabel }),
      signal: AbortSignal.timeout(90000)
    }).then(async response => {
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.error?.message === "string" ? data.error.message : typeof data?.error === "string" ? data.error : `AI 预复核失败（HTTP ${response.status}）`);
      const draft = recordAi(data?.draft);
      if (!draft) throw new Error("AI 预复核输出无法解析");
      setAi(draft);
      setAiState("ready");
      setDecision(value => value || draft.decision);
      setNote(value => value || draft.note);
    }).catch(reason => {
      setAiState("error");
      setAiError(reason?.name === "TimeoutError" ? "AI 预复核超时，先按人工复核继续。" : describeError(reason, "AI 预复核暂不可用"));
    });
  }, [editing, canReview, record, runId, scopeLabel, context]);

  useEffect(() => {
    const field = noteRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 180)}px`;
  }, [note, editing]);

  useEffect(() => {
    const doc = docRef.current;
    if (!doc) return;
    doc.querySelectorAll("mark.active").forEach(mark => mark.classList.remove("active"));
    if (tab !== "attention" || !currentId) return;
    const index = attention.findIndex(item => item.id === currentId);
    const mark = index >= 0 ? Array.from(doc.querySelectorAll("mark")).find(value => value.textContent?.startsWith(numberSymbol(index))) : null;
    if (!mark) return;
    mark.classList.add("active");
    mark.scrollIntoView({ block: "center" });
  }, [selected, tab, currentId, attention]);

  async function submit() {
    if (!canReview || busy || !decision) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}/review`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: JSON.stringify({ decision, note })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || `复核保存失败（HTTP ${response.status}）`);
      showMessage("success", "人工复核已保存"); onReviewed(); onClose();
    } catch (reason) { showMessage("error", describeError(reason, "复核保存失败")); }
    finally { setBusy(false); }
  }

  function locate(id: string) {
    const index = attention.findIndex(item => item.id === id);
    const mark = index >= 0 ? Array.from(docRef.current?.querySelectorAll("mark") || []).find(value => value.textContent?.startsWith(numberSymbol(index))) : null;
    if (mark) mark.scrollIntoView({ block: "center" });
  }

  function judgeRows(item: ReviewCheck, selectedRow = false) {
    return item.results.map(result => <div className={styles.judgeRow} key={result.judge}>
      <div className={styles.judgeLine}><span className={styles.judgeName}>{result.judge}</span><span className={`${styles.status} ${styles[result.status] || ""}`}><i />{result.label}</span></div>
      {selectedRow ? <p className={styles.judgeNote}>{result.note || "未记录额外问题。"}</p> : null}
    </div>);
  }

  const summary = (item: ReviewCheck) => item.results.map(result => result.note).find(Boolean) || "未记录额外问题。";
  const saved = record && !editing;
  const savedAiInfo = recordAi(record?.ai);
  const decisionHint = hints[decision] || "";

  return <Dialog open onClose={onClose} busy={busy} title={saved ? "人工复核" : "人工复核"} description="对照原文与评委判断，确认最终结论；AI 只提供预复核建议。"
    className={styles.dialog} contentClassName={styles.shell}>
    <div className={styles.reviewShell}>
      <div className={styles.metaBar}>
        {context.judges.map(judge => <span className={styles.metaScore} key={judge.name}><span>{judge.name}</span><strong>{judge.total === null ? "—" : judge.total}</strong><em>/ 100 {judge.verdict}</em></span>)}
        <span className={styles.metaPass}>合格线 {context.passScore === null ? "未记录" : context.passScore}</span>
        <span className={styles.scope}>{scopeLabel}</span>
        <button type="button" className={styles.metaAction} onClick={() => setQuestionOpen(open => !open)}>{questionOpen ? "收起原题" : "查看原题"}</button>
      </div>
      {questionOpen && <div className={styles.questionPanel}>{question}</div>}
      {editing && <DraftStrip ai={ai} state={aiState} error={aiError} labels={needsLabels} decision={decision} note={note} />}
      <div className={styles.annotate}>
        <div className={styles.document} ref={docRef}>
          <p className={styles.docLabel}>回答原文</p>
          <div className="run-answer review-answer">
            {annotated ? <AnswerMarkdown content={annotated} /> : <p className={styles.empty}>本次运行没有可展示的回答原文。</p>}
          </div>
        </div>
        <aside className={styles.rail} aria-label="批注列表">
          <div className={styles.railHead}>
            <div className={styles.railTabs} role="tablist">
              {[{ key: "attention", label: "待核对", count: attention.length }, { key: "requirements", label: "本题要求", count: context.requirements.length }, { key: "fixed", label: "固定标准", count: context.fixed.length }].map(item =>
                <button type="button" key={item.key} className={tab === item.key ? styles.on : ""} aria-pressed={tab === item.key} onClick={() => { setTab(item.key as typeof tab); setSelected(null); }}>{item.label}<span>{item.count}</span></button>)}
            </div>
          </div>
          <div className={styles.railList}>
            {reviewItems.length ? reviewItems.map((item, index) => {
              const active = current?.id === item.id;
              const aiTag = tab === "attention" ? aiItem(item.id) : null;
              return <div className={`${styles.comment} ${active ? styles.commentOn : ""}`} key={item.id}>
                <button type="button" className={styles.commentMain} onClick={() => setSelected(item.id)}>
                  <span className={styles.commentHead}><span className={styles.commentNo}>{index + 1}</span><span className={styles.commentTitle}>{item.label}</span><span className={styles.commentDots}>{item.results.map(result => <i key={result.judge} className={styles[result.status] || ""} />)}</span></span>
                  <span className={styles.commentGroup}>{item.critical ? "关键要求" : "检查项"}{item.points !== null ? ` · ${item.points} 分` : ""}{aiTag ? <span className={`${styles.aiTag} ${styles[aiTag.level] || ""}`}>AI · {levelLabels[aiTag.level] || "需人工确认"}</span> : null}</span>
                  {!active && <span className={styles.commentSummary}>{summary(item)}</span>}
                </button>
                {active && <div className={styles.commentDetail}>
                  {judgeRows(item, true)}
                  {aiTag && <p className={styles.aiReason}>AI 理由：{aiTag.reason || "建议人工确认。"}</p>}
                  {tab === "attention" && <button type="button" className={styles.commentLocate} onClick={() => locate(item.id)}>定位原文</button>}
                </div>}
              </div>;
            }) : <p className={styles.empty}>本次记录没有可展示的检查项。</p>}
          </div>
        </aside>
      </div>
      {saved ? <div className={styles.savedBar}>
        <div><strong>{reviewDecisionLabels[String(record?.decision)] || "已人工复核"}</strong><span>{typeof record?.reviewer === "string" ? record.reviewer : ""}{reviewedAt && !Number.isNaN(reviewedAt.getTime()) ? ` · ${reviewedAt.toLocaleString()}` : ""}</span>
          <p>{typeof record?.note === "string" && record.note.trim() ? record.note : "未填写判断依据。"}</p>
          {savedAiInfo && <p className={styles.savedAi}>AI 建议：{reviewDecisionLabels[savedAiInfo.decision] || "需人工确认"} · {savedAiInfo.adopted ? "已采纳" : "人工修改"}</p>}
        </div>
        {canReview && <Button variant="secondary" onClick={() => setEditing(true)}>修改复核结论</Button>}
      </div> : <div className={styles.decisionBar} ref={formRef}>
        <div className={styles.decisionRow}>
          <div className={styles.segments} role="radiogroup" aria-label="复核结论">
            {decisions.map(item => <button type="button" key={item.value} className={`${styles.segment} ${decision === item.value ? styles.segmentOn : ""}`} aria-pressed={decision === item.value} disabled={!canReview || busy} onClick={() => setDecision(item.value)}>{item.label}</button>)}
          </div>
          <span className={styles.keepScore}>保留 AI 原始分数</span>
          <Button variant="primary" loading={busy} disabled={!canReview || busy || !decision} onClick={() => void submit()}>{ai ? "确认并保存人工复核" : "保存人工复核"}</Button>
        </div>
        {decisionHint && <p className={styles.decisionHint} role="status">{decisionHint}</p>}
        {specialty && <p className={styles.decisionHint}>专项测评采用人工达标／未达标判定；重测和标准问题只保存标记，仍需另行发起。</p>}
        <div className={styles.noteRow}><label htmlFor="human-review-note">判断依据（可选）{ai && <span className={styles.aiDraft}>{aiChanged ? "人工已修改" : "AI 草稿"}</span>}</label><textarea id="human-review-note" ref={noteRef} rows={2} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} placeholder="写明哪条要求已满足或未满足，以及对应正文、附件或计算依据。" /></div>
        {!canReview && <p className={styles.decisionHint}>当前仅可查看，没有修改复核结论的权限。</p>}
      </div>}
    </div>
  </Dialog>;
}
