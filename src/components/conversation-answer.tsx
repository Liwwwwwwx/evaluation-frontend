"use client";

import { useContext, useMemo, type ReactNode } from "react";
import { AnswerWaiting } from "@/components/answer-waiting";
import { AnswerMarkdown } from "@/components/answer-markdown";
import { FollowupAnswer, FollowupDraftContext, InlineProcess, RecommendationCard, TeamOutputBlock } from "@/components/conversation-blocks";
import { ConversationProcess, ProcessPending } from "@/components/conversation-process";
import { record, records, text } from "@/lib/structured-results";
import { conversationMessages, conversationTimeline } from "@/lib/conversation-layout";

function eventBody(event: Record<string, unknown>) {
  return event.phase === "end" && typeof event.content === "string" ? event.content : text(event.delta);
}

const APPENDIX_TITLES = new Set(["公式附录", "参考来源"]);

function countListItems(source: string) {
  return source.split("\n").filter((line) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(line)).length;
}

function splitAppendices(markdown: string) {
  const lines = markdown.split("\n");
  const found: { index: number; title: string }[] = [];
  let fence = "";
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence) {
      if (new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = "";
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) { fence = open[1]; continue; }
    const heading = /^ {0,3}##\s+(.+?)\s*$/.exec(line);
    if (heading && APPENDIX_TITLES.has(heading[1].trim())) found.push({ index, title: heading[1].trim() });
  }
  if (!found.length) return null;
  const prefix = lines.slice(0, found[0].index).join("\n").trim();
  const appendices = found.map((item, position) => {
    const end = position + 1 < found.length ? found[position + 1].index : lines.length;
    return { title: item.title, body: lines.slice(item.index + 1, end).join("\n").trim() };
  });
  return { prefix, appendices };
}

function FinalBody({ content, streaming, readOnlyShare = false }: { content: string; streaming: boolean; readOnlyShare?: boolean }) {
  if (streaming) return <AnswerMarkdown content={content} streaming readOnlyShare={readOnlyShare} />;
  const split = splitAppendices(content);
  if (!split) return <AnswerMarkdown content={content} readOnlyShare={readOnlyShare} />;
  return <>
    {split.prefix && <AnswerMarkdown content={split.prefix} readOnlyShare={readOnlyShare} />}
    {split.appendices.map((appendix, index) => <details className="conversation-appendix" key={`${appendix.title}:${index}`}>
      <summary className="conversation-appendix-head">
        <span className="conversation-appendix-chevron" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></span>
        <span className="conversation-appendix-title">{appendix.title}</span>
        <span className="conversation-appendix-count">{countListItems(appendix.body)} 条</span>
      </summary>
      <div className="conversation-appendix-body"><AnswerMarkdown content={appendix.body} readOnlyShare={readOnlyShare} /></div>
    </details>)}
  </>;
}

// 实时与历史共用：后端已按 event_id / seq 归并，展示层不再猜测或拼接协议帧。
export function ConversationAnswer({ content, run, footer, streaming = false, uncertain = false, processTiming, readOnlyShare = false }: { content: string; run: unknown; footer?: ReactNode; streaming?: boolean; uncertain?: boolean; processTiming?: string | null; readOnlyShare?: boolean }) {
  const details = record(record(run)?.details);
  const messages = useMemo(() => conversationMessages(content, details), [content, details]);
  return <>{messages.map((message, index) => <MessageAnswer key={index} {...message}
    product={Array.isArray(details?.productMessages)} uncertain={uncertain} streaming={streaming && index === messages.length - 1}
    processTiming={processTiming} readOnlyShare={readOnlyShare} footer={index === messages.length - 1 ? footer : undefined} />)}</>;
}

function MessageAnswer({ content, events, product, uncertain, streaming, processTiming, readOnlyShare, footer }: {
  content: string; events: Record<string, unknown>[]; product: boolean; uncertain: boolean; streaming: boolean; processTiming?: string | null; readOnlyShare: boolean; footer?: ReactNode;
}) {
  const fillDraft = useContext(FollowupDraftContext);
  const steps = useMemo(() => events.filter((event) => text(event.type) === "display.process.step"), [events]);
  const teams = useMemo(() => events.filter((event) => text(event.type) === "display.team_output"), [events]);
  const finals = useMemo(() => events.filter((event) => text(event.type) === "display.final_answer"), [events]);
  const followupAnswers = useMemo(() => events.filter((event) => text(event.type) === "display.followup_answer"), [events]);
  const notes = useMemo(() => events.filter((event) => ["display.followups", "display.followup_request", "display.recommendations", "display.supplement"].includes(text(event.type))), [events]);
  const timeline = useMemo(() => conversationTimeline(content, steps, teams, followupAnswers, product), [content, steps, teams, followupAnswers, product]);
  const lastText = timeline.length > 0 && timeline[timeline.length - 1].kind === "text" ? timeline.length - 1 : -1;
  const useProcess = product && timeline.some((segment) => segment.kind === "steps" || segment.kind === "team");
  const finalItems = finals.map((event, index) => {
    const body = eventBody(event);
    if (!body) return null;
    const ended = event.phase === "end" || event.phase === "exit";
    return <section className={`conversation-final${product ? " is-product" : ""}`} aria-label="最终总结" key={JSON.stringify([event.run_id, event.event_id ?? index])}>
      {event.fence_risk === true ? <pre>{body}</pre> : product ? <FinalBody content={body} streaming={streaming && !ended} readOnlyShare={readOnlyShare} /> : <AnswerMarkdown content={body} streaming={streaming && !ended} readOnlyShare={readOnlyShare} />}
    </section>;
  });
  return <div className="conversation-answer">
    {useProcess ? <ConversationProcess timeline={timeline} streaming={streaming} uncertain={uncertain} processTiming={processTiming} readOnlyShare={readOnlyShare} /> : timeline.map((segment, index) => {
      if (segment.kind === "text") return segment.content.trim() ? <AnswerMarkdown key={segment.key} content={segment.content} streaming={streaming && index === lastText} empty="" readOnlyShare={readOnlyShare} /> : null;
      if (segment.kind === "steps") return <InlineProcess key={segment.key} steps={segment.steps} inline={product} uncertain={uncertain} live={streaming} />;
      if (segment.kind === "team") return <TeamOutputBlock key={segment.key} event={segment.event} live={streaming} uncertain={uncertain} readOnlyShare={readOnlyShare} />;
      return <FollowupAnswer key={segment.key} event={segment.event} />;
    })}
    {useProcess && streaming && finals.length === 0 && <ProcessPending show />}
    {product && finals.length > 0 ? <div className="conversation-final-block"><div className="conversation-final-label">最终总结</div>{finalItems}</div> : finalItems}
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
        {text(event.answer) && <AnswerMarkdown content={text(event.answer)} readOnlyShare={readOnlyShare} />}
        {text(event.preview) && <p>{text(event.preview)}</p>}
        {text(event.question) && <p>{text(event.question)}</p>}
      </section>;
    })}
  </div>;
}
