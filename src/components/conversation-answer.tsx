"use client";

import { useContext, useMemo, type ReactNode } from "react";
import { AnswerWaiting } from "@/components/answer-waiting";
import { AnswerMarkdown } from "@/components/answer-markdown";
import { FollowupAnswer, FollowupDraftContext, InlineProcess, RecommendationCard, TeamOutputBlock } from "@/components/conversation-blocks";
import { record, records, text } from "@/lib/structured-results";
import { conversationMessages, conversationTimeline } from "@/lib/conversation-layout";

function eventBody(event: Record<string, unknown>) {
  return event.phase === "end" && typeof event.content === "string" ? event.content : text(event.delta);
}

// 实时与历史共用：后端已按 event_id / seq 归并，展示层不再猜测或拼接协议帧。
export function ConversationAnswer({ content, run, footer, streaming = false, uncertain = false }: { content: string; run: unknown; footer?: ReactNode; streaming?: boolean; uncertain?: boolean }) {
  const details = record(record(run)?.details);
  const messages = useMemo(() => conversationMessages(content, details), [content, details]);
  return <>{messages.map((message, index) => <MessageAnswer key={index} {...message}
    product={Array.isArray(details?.productMessages)} uncertain={uncertain} streaming={streaming && index === messages.length - 1}
    footer={index === messages.length - 1 ? footer : undefined} />)}</>;
}

function MessageAnswer({ content, events, product, uncertain, streaming, footer }: {
  content: string; events: Record<string, unknown>[]; product: boolean; uncertain: boolean; streaming: boolean; footer?: ReactNode;
}) {
  const fillDraft = useContext(FollowupDraftContext);
  const steps = useMemo(() => events.filter((event) => text(event.type) === "display.process.step"), [events]);
  const teams = useMemo(() => events.filter((event) => text(event.type) === "display.team_output"), [events]);
  const finals = useMemo(() => events.filter((event) => text(event.type) === "display.final_answer"), [events]);
  const followupAnswers = useMemo(() => events.filter((event) => text(event.type) === "display.followup_answer"), [events]);
  const notes = useMemo(() => events.filter((event) => ["display.followups", "display.followup_request", "display.recommendations", "display.supplement"].includes(text(event.type))), [events]);
  const timeline = useMemo(() => conversationTimeline(content, steps, teams, followupAnswers, product), [content, steps, teams, followupAnswers, product]);
  const lastText = timeline.length > 0 && timeline[timeline.length - 1].kind === "text" ? timeline.length - 1 : -1;
  return <div className="conversation-answer">
    {timeline.map((segment, index) => {
      if (segment.kind === "text") return segment.content.trim() ? <AnswerMarkdown key={segment.key} content={segment.content} streaming={streaming && index === lastText} empty="" /> : null;
      if (segment.kind === "steps") return <InlineProcess key={segment.key} steps={segment.steps} inline={product} uncertain={uncertain} live={streaming} />;
      if (segment.kind === "team") return <TeamOutputBlock key={segment.key} event={segment.event} live={streaming} uncertain={uncertain} />;
      return <FollowupAnswer key={segment.key} event={segment.event} />;
    })}
    {finals.map((event, index) => {
      const body = eventBody(event);
      if (!body) return null;
      const ended = event.phase === "end" || event.phase === "exit";
      return <section className="conversation-final" aria-label="最终总结" key={JSON.stringify([event.run_id, event.event_id ?? index])}>
        {event.fence_risk === true ? <pre>{body}</pre> : <AnswerMarkdown content={body} streaming={streaming && !ended} />}
      </section>;
    })}
    {!content.trim() && !teams.length && !steps.length && !finals.length && !followupAnswers.length && !notes.length && (streaming ? <AnswerWaiting /> : <p className="run-score-note">暂无正文输出。</p>)}
    {footer}
    {notes.map((event, index) => {
      const type = text(event.type);
      const key = text(event.event_id) || index;
      if (type === "display.followups" || type === "display.recommendations") {
        return <RecommendationCard key={key} title={type === "display.followups" ? text(event.question) || "追问推荐" : "后续建议"} items={records(event.items)} onSelect={fillDraft} />;
      }
      if (type === "display.followup_request") {
        const questions = records(event.questions).map((question, i) => ({ ...question, id: question.id ?? i, text: question.question }));
        return <RecommendationCard key={key} title="服务追问" items={questions} />;
      }
      return <section className="conversation-note" key={key}>
        <h3>补充信息</h3>
        {text(event.answer) && <AnswerMarkdown content={text(event.answer)} />}
        {text(event.preview) && <p>{text(event.preview)}</p>}
        {text(event.question) && <p>{text(event.question)}</p>}
      </section>;
    })}
  </div>;
}
