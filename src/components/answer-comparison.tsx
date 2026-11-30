"use client";

import { useEffect, useState } from "react";
import { createRequestKey } from "@/lib/request-key";
import { AnswerMarkdown } from "./answer-markdown";
import { Button } from "./ui";

const judges = { deepSeekScore: "DeepSeek", qwenScore: "千问" } as const;
type JudgeKey = keyof typeof judges;
const keys = Object.keys(judges) as JudgeKey[];
type Judgment = { score: number | null; comment?: string; gaps?: string[]; strengths?: string[]; rounds?: (number | null)[]; needsReview?: boolean; error?: string };
type Entry = { key: string; label?: string; model?: string; answer?: string; error?: string; judges?: Partial<Record<JudgeKey, Judgment>> };
type Comparison = { status: "idle" | "answering" | "scoring" | "failed" | "done"; rows?: Entry[]; error?: string; ruleName?: string; rubric?: string[] };

async function requestComparison(endpoint: string, init?: RequestInit): Promise<Comparison> {
  const response = await fetch(endpoint, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || data.error || "对比请求失败");
  return data;
}

export function AnswerComparison({ runId, product, canStart }: { runId: string; product: string; canStart: boolean }) {
  const [result, setResult] = useState<Comparison | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [reviewer, setReviewer] = useState<JudgeKey>("deepSeekScore");
  const [revision, setRevision] = useState(0);
  const endpoint = `/api/evaluation/unified/runs/${encodeURIComponent(runId)}/answer-comparison`;
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const value = await requestComparison(endpoint, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        setResult(value); setError("");
        if (["answering", "scoring"].includes(value.status)) timer = setTimeout(load, 2500);
      } catch (e) { if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "读取失败"); }
    }
    void load();
    return () => { ctrl.abort(); clearTimeout(timer); };
  }, [endpoint, revision]);
  async function start() {
    setSending(true); setError("");
    try {
      const value = await requestComparison(endpoint, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: "{}" });
      setResult(value); setRevision(n => n + 1);
    } catch (e) { setError(e instanceof Error ? e.message : "发起失败"); }
    finally { setSending(false); }
  }
  const rows = result?.rows || [];
  const label = (row: Entry) => row.key === "product" ? product : row.label;
  if (!canStart && !error && (!result || result.status === "idle")) return null;
  return <section className="run-service-section" aria-label="同题回答对比">
    <h3>同题回答对比</h3>
    {canStart && (!result || ["idle", "failed"].includes(result.status)) && <Button type="button" variant="secondary" disabled={!result || sending} onClick={() => void start()}>{result?.status === "failed" ? "继续对比" : "对比千问和 DeepSeek"}</Button>}
    {error && <p role="alert">{error} <button type="button" className="secondary-button" onClick={() => setRevision(n => n + 1)}>重新读取</button></p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.status === "answering" && <p role="status">正在等待千问和 DeepSeek 独立回答原题…</p>}
    {result?.status === "scoring" && <p role="status">三份回答已就绪，正在按同一清单评分…</p>}
    {rows.length > 0 && <>
      <p className="run-score-note">仅比较回答文本。两位评委各评三轮，分别取中位数。</p>
      <div className="run-table-wrap"><table><thead><tr><th>回答来源</th>{keys.map(k => <th key={k}>{judges[k]} 评分</th>)}</tr></thead><tbody>
        {rows.map(row => <tr key={row.key}><th>{label(row)}</th>{keys.map(k => {
          const j = row.judges?.[k];
          return <td key={k}>{typeof j?.score === "number" ? `${j.score} / 100${j.needsReview ? " · 需复核" : ""}` : j?.error || row.error || (result?.status === "done" ? "无有效评分" : "待评分")}</td>;
        })}</tr>)}
      </tbody></table></div>
      {result?.status === "done" && keys.map(k => {
        const scores = rows.map(row => row.judges?.[k]?.score).filter((score): score is number => typeof score === "number" && Number.isFinite(score));
        if (!scores.length) return <p key={k}>{judges[k]} 本次没有有效评分。</p>;
        const highest = Math.max(...scores);
        const leaders = rows.filter(row => row.judges?.[k]?.score === highest).map(label);
        return <p key={k}>{judges[k]} 给{leaders.join("、")}{leaders.length > 1 ? "并列最高分" : "最高分"}（{highest} / 100）。</p>;
      })}
      {result?.status === "done" && <>
        <label>横向点评　<select value={reviewer} onChange={e => setReviewer(e.target.value as JudgeKey)}>
          {keys.map(k => <option key={k} value={k}>{judges[k]}评语</option>)}
        </select></label>
        <div className="run-table-wrap"><table><thead><tr><th>回答来源</th><th>主要优点</th><th>主要不足</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.key}><th>{label(row)}</th><td>{row.judges?.[reviewer]?.strengths?.[0] || "评委未单列"}</td><td>{row.judges?.[reviewer]?.gaps?.[0] || "评委未单列"}</td></tr>)}</tbody>
        </table></div>
      </>}
      {result?.rubric && <details><summary>共同评分清单 · {result.ruleName}</summary><ul>{result.rubric.map((r,i) => <li key={i}>{r}</li>)}</ul></details>}
      {rows.map(row => <details key={row.key} className="run-service-section">
        <summary>{label(row)}回答和详细评语{row.model && <small> · {row.model}</small>}</summary>
        {keys.map(k => {
          const j = row.judges?.[k];
          return j?.comment ? <div key={k}><p><strong>{judges[k]}评语</strong>　{j.comment}</p>
            {!!j.strengths?.length && <p>优点　{j.strengths.join("；")}</p>}{!!j.gaps?.length && <p>不足　{j.gaps.join("；")}</p>}
            <small>三轮得分　{j.rounds?.map(n => n ?? "无有效分").join(" / ")}</small></div> : null;
        })}
        {row.answer && <details><summary>查看回答</summary><div className="run-answer"><AnswerMarkdown content={row.answer} readOnlyShare /></div></details>}
      </details>)}
    </>}
  </section>;
}
