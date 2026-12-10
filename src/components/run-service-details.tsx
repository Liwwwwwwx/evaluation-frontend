"use client";
import { useActionMessage } from "@/components/ui/action-message";
import { Button } from "@/components/ui";
import { describeError } from "@/lib/error-message";
import { createRequestKey } from "@/lib/request-key";

import { useState } from "react";
import { StructuredOutcomes } from "@/components/structured-outcomes";

type ObjectValue = Record<string, unknown>;
function object(value: unknown): ObjectValue | null { return value && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : null; }
function text(value: unknown) { return typeof value === "string" ? value : typeof value === "number" ? String(value) : ""; }
function followup(value: unknown) {
  const result = object(value); const info = object(result?.requirement_interpretation); const data = object(result?.data);
  const title = [result?.user_conclusion, info?.confirmation_message, result?.message].map(text).find(item => item.trim()) || "";
  const fields = [info?.questions_to_confirm, result?.questions_to_confirm, info?.missing_required_inputs, data?.questions];
  const questions = [...new Set(fields.flatMap(value => Array.isArray(value) ? value : []).map(item => text(typeof item === "object" ? object(item)?.question || object(item)?.label : item).trim()).filter(Boolean))];
  return { title, questions };
}
function FollowupNotice({ title, questions, heading = "服务追问" }: { title: string; questions: string[]; heading?: string }) {
  return <section className="run-service-section" aria-label={heading}><h3>{heading}</h3>{title && <p>{title}</p>}{questions.length > 0 ? <ul className="run-list">{questions.map((question, index) => <li key={index}>{question}</li>)}</ul> : !title && <p className="run-score-note">服务未说明需要补充的具体信息。</p>}</section>;
}

export function ReviewForm({ review, runId, turnId, onRefresh }: { review: ObjectValue; runId: string; turnId?: string; onRefresh?: () => void }) {
  const questions = Array.isArray(review.questions) ? review.questions.map(object).filter((item): item is ObjectValue => !!item) : [];
  const showMessage = useActionMessage();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false); const [handled, setHandled] = useState(false);
  async function send(action: string) {
    if (busy || handled) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}${turnId ? `/turns/${encodeURIComponent(turnId)}` : ""}/reply`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
        body: JSON.stringify({ requestId: review.requestId, action, answers: questions.map(q => ({ id: q.id, answer: answers[text(q.id)] || "" })) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error?.message || result.error || `答复失败（${response.status}）`);
      showMessage("success", "答复已提交");
      setHandled(true); onRefresh?.();
    } catch (err) { showMessage("error", describeError(err, "答复失败，请刷新原运行确认状态。")); }
    finally { setBusy(false); }
  }
  return <form className="run-review-form" onSubmit={event => { event.preventDefault(); void send(questions.length ? "apply" : "continue"); }}>
    {questions.map(q => <label key={text(q.id)}>{text(q.question)}{q.required === true && "（必填）"}<textarea value={answers[text(q.id)] || ""} maxLength={2000} required={q.required === true} disabled={busy || handled} onChange={event => setAnswers(current => ({ ...current, [text(q.id)]: event.target.value }))} />{text(q.suggestedAnswer) && <span className="run-score-note">服务建议：{text(q.suggestedAnswer)}。请核对后明确填写。</span>}</label>)}
    {!handled && <div className="run-review-actions"><Button type="submit" variant="primary" size="lg" loading={busy}>{busy ? "提交中…" : questions.length ? "提交答复" : "确认继续"}</Button><Button type="button" variant="secondary" disabled={busy} onClick={() => void send("stop")}>停止本次运行</Button></div>}
  </form>;
}

export function RunServiceDetails({ run, runId, error, canReply = false, snapshotOnly = false, onRefresh }: { run: unknown; runId: string; error?: string | null; canReply?: boolean; snapshotOnly?: boolean; onRefresh?: () => void }) {
  const nativeRun = object(run); const details = object(nativeRun?.details);
  const failure = text(nativeRun?.error) || error;
  const failureNotice = failure ? <p className="eval-error" role="alert">{failure}</p> : null;
  if (!details) return failureNotice;
  const pending = object(details.pendingReview);
  const snapshot = object(details.snapshot); const result = object(snapshot?.data) || object(details.result);
  const reviews = Array.isArray(details.review) ? details.review : [];
  const automaticReplies = reviews.map(object).filter(item => item?.source === "automatic" && item.action === "continue" && item.delivery === "sent").length;
  const decisions = reviews.map(object).filter(item => item?.source === "automatic" && item.delivery === "sent" && text(item.summary));
  const supplements = reviews.map(object).filter(item => item?.source === "automatic" && item.action === "apply" && ["sent", "failed"].includes(text(item.delivery)) && Array.isArray(item.answers) && item.answers.length > 0);
  const retry = object(details.autoRetry);
  const retryQuestions = Array.isArray(retry?.questions) ? retry.questions.map(text).filter(Boolean) : [];
  const retryInputError = ["input_error", "unsupported"].includes(text(retry?.state)) || (!!retry && !retryQuestions.length && /无法回答|无法完成|执行失败|输入校验|invalid_input|must use/i.test(text(retry.title)));
  const inputRequests = (Array.isArray(details.protocolFrames) ? details.protocolFrames : []).map(object).filter(item => item?.type === "user_input_request" && object(item.parameters)?.reason === "requirements");
  const recordedRequests = inputRequests.filter((item, index) => inputRequests.findIndex(other => other?.request_id === item?.request_id) === index);
  const reviewRequests = reviews.map(object).filter(item => item?.source === "service" && item.action === "requested" && !item.request).map(item => ({ message: text(object(item?.data)?.title), data: item?.data }));
  const missionRequests = reviews.map(object).map(item => object(item?.request)).filter(item => item && (item.type === "user_input_request" || item.type === "display.followup_request") && item.kind !== "approval");
  const confirmation = object(details.rsiConfirmation);
  const verificationLabels: Record<string, string> = { passed: "验证通过", failed: "验证失败", unverified: "未验证" };
  const nativeStatus = text(result?.status);
  const selfIterationResult = result?.type === "turn_complete" ? result : null;
  const selfIterationProgress = object(details.selfIterationProgress);
  const openFoam = result?.type === "openfoam_result" ? object(result.summary) : null;
  const resultStates: Record<string, string> = { completed: "已完成", partially_completed: "部分完成", pending_validation: "待验证", waiting_for_input: "等待补充信息", failed: "失败", done: "已结束", success: "成功", ok: "成功", SOLVED: "已证明", UNSOLVED: "未证出", PARTIAL: "部分完成", BLOCKED: "受阻", FAILED: "失败", UNKNOWN: "无法确认" };
  const leanChecks = result?.type === "nexus_result" ? object(result.verification) : null;
  return <div className="run-service-details">
    {automaticReplies > 0 && <p className="run-score-note" role="status">测评平台已自动答复继续（{automaticReplies}次）。</p>}
    {decisions.length > 0 && <ul className="run-score-note" aria-label="自动确认结果">{decisions.map((item, index) => <li key={index}>{text(item?.summary)}</li>)}</ul>}
    {supplements.map((item, index) => <details key={index} className="run-score-note"><summary>{item?.delivery === "sent" ? "查看自动补充的条件" : "查看未发送的自动补充"}{text(item?.model) ? `（${text(item?.model)}）` : ""}</summary>{(Array.isArray(item?.answers) ? item.answers : []).map((answer, answerIndex) => <p key={answerIndex}>{text(object(answer)?.answer)}</p>)}</details>)}
    {failureNotice}
    {retry && <>
      {retryInputError
        ? <p className="eval-error" role="alert">该服务不支持修改问题后继续回答：{text(retry.title)}。本轮不会自动补充或重发；请调整题面后重新发起测评。</p>
        : <FollowupNotice title={text(retry.title)} questions={retryQuestions} />}
      <p className="run-score-note">{({ generating: "原连接已结束，正在自动生成补充。", restarting: "补充已生成，正在重新发起一次。", running: "已携带补充重新发起，正在运行。", completed: "已携带补充重新发起，运行已结束。", failed: "自动补充或重新发起未完成，请查看失败原因。", unavailable: "服务未给出具体追问，无法自动补充。", input_error: "该服务不支持修改问题后继续回答，未自动补充或重发。", unsupported: "该服务不支持修改问题后继续回答，未自动补充或重发。" } as Record<string, string>)[text(retry.state)] || "自动补充状态未知。"}</p>
      {!retryInputError && text(retry.message) && <details className="run-score-note"><summary>查看自动补充内容{text(retry.model) ? `（${text(retry.model)}）` : ""}</summary><p>{text(retry.message)}</p><p>自动补充可能包含假设，请结合题目核对。</p></details>}
      {text(retry.previousAnswer) && <details className="run-score-note"><summary>查看首轮回答</summary><p>{text(retry.previousAnswer)}</p>{retry.previousAnswerTruncated === true && <p>首轮回答已截断。</p>}</details>}
    </>}
    {recordedRequests.map((item, index) => { const request = followup(item); return <FollowupNotice key={text(item?.request_id) || index} {...request} />; })}
    {reviewRequests.map((item, index) => <FollowupNotice key={`review-${index}`} {...followup(item)} />)}
    {missionRequests.map((item, index) => <FollowupNotice key={`mission-${index}`} {...followup({ ...item, data: { ...object(item?.data), questions: item?.questions || object(item?.data)?.questions } })} />)}
    {nativeStatus === "waiting_for_input" && !retryInputError && (!retry || (retry.state === "failed" && !!retry.taskId)) && <><FollowupNotice {...followup(result)} heading={retry ? "重试后服务仍要求补充" : "服务追问"} />{!retry && <p className="run-score-note">原连接已结束，无法直接回复；有权限时可重新测评，系统会在收到具体追问后尝试自动补充。</p>}</>}
    {pending && <section className="run-service-section" aria-label="运行条件确认"><h3>{text(pending.title) || "请确认运行条件"}</h3><p className="run-score-note">服务正在等待答复，尚未自动接受建议条件。</p><details><summary>查看服务提出的条件</summary><pre>{JSON.stringify(pending.data, null, 2)}</pre></details>{canReply && !snapshotOnly ? <ReviewForm key={text(pending.requestId)} review={pending} runId={runId} onRefresh={onRefresh} /> : <p className="run-score-note">仅发起人可在原运行进程中答复；当前显示的记录无法提交确认。</p>}</section>}
    {confirmation?.state === "pending" && <p className="run-score-note" role="status">结果待确认。15 分钟时服务仍有排队或计算进度，平台会按原任务 ID 继续查询。</p>}
    {confirmation?.state === "confirmed" && <p className="run-score-note" role="status">已取回原任务结果。材料服务的验证结论为<strong>{verificationLabels[text(confirmation.verification)]}</strong>。</p>}
    {selfIterationResult && <p className="run-score-note">上游终态 · <strong>{nativeStatus || "未报告状态"}</strong>{selfIterationResult.finalContentAvailable === false && " · 未收到最终正文"}</p>}
    {!selfIterationResult && text(selfIterationProgress?.stage) && <p className="run-score-note" role="status">上游阶段 · {text(selfIterationProgress?.stage)}</p>}
    {!selfIterationResult && !openFoam && !confirmation && nativeStatus && <p className="run-score-note">服务结果：{resultStates[nativeStatus] || nativeStatus}。这是服务自报状态。</p>}
    {openFoam && <section className="run-service-section" aria-label="OpenFoam 求解与交付">
      <h3>OpenFoam 求解与交付</h3>
      <ul className="run-list">
        <li>求解状态 · {resultStates[nativeStatus] || "未知"}</li>
        {text(openFoam.final_time) && <li>最后物理时间 · {text(openFoam.final_time)} s</li>}
        {openFoam.reached_end_time === true && <li>已到达目标物理时间</li>}
        {openFoam.reached_end_time === false && <li>上游未确认到达目标物理时间</li>}
      </ul>
      {openFoam.delivery_status === "incomplete" && <p className="eval-error">上游报告产物交付不完整。已返回的文件仍可查看和下载。</p>}
    </section>}
    {leanChecks && <section className="run-service-section" aria-label="Lean 验证结果">
      <h3>Lean 验证结果</h3>
      {text(object(result?.target)?.name) && <p>{text(object(result?.target)?.name)}{text(leanChecks.leanVersion) && ` · Lean ${text(leanChecks.leanVersion)}`}</p>}
      <ul className="run-list">
        <li>Lean 编译 · {leanChecks.compilePassed === true ? "通过" : leanChecks.compilePassed === false ? "失败" : "未报告"}</li>
        <li>证明占位符 · {leanChecks.hasSorry === false ? "无 sorry" : leanChecks.hasSorry === true ? "仍有 sorry" : "未报告"}</li>
        <li>公理审计 · {leanChecks.axiomsAllowed === true ? "通过" : leanChecks.axiomsAllowed === false ? "有未允许公理" : "未报告"}</li>
        <li>SafeVerify · {leanChecks.safeVerifyPassed === true ? "通过" : leanChecks.safeVerifyPassed === false ? "失败" : "未报告"}</li>
      </ul>
    </section>}
    <StructuredOutcomes details={details} />
  </div>;
}
