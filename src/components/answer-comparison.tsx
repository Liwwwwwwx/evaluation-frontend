"use client";

import { useActionMessage } from "@/components/ui/action-message";
import { RetryReadButton } from "@/components/ui/retry-read-button";
import { describeError } from "@/lib/error-message";
import { useEffect, useState } from "react";
import { createRequestKey } from "@/lib/request-key";
import { BackLink, Button } from "./ui";
import { AnswerComparisonReport, type Comparison } from "./answer-comparison-report";
import styles from "./answer-comparison.module.css";

async function requestComparison(endpoint: string, init?: RequestInit): Promise<Comparison> {
  const response = await fetch(endpoint, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || data.error || "对比请求失败");
  return data;
}

const statusLabels: Record<Comparison["status"], string> = {
  idle: "尚未开始",
  answering: "正在生成回答",
  scoring: "正在评分",
  failed: "对比中断",
  done: "已完成",
};

export function AnswerComparison({ runId, backHref }: { runId: string; backHref: string }) {
  const [result, setResult] = useState<Comparison | null>(null);
  const [error, setError] = useState("");
  const showMessage = useActionMessage();
  const [sending, setSending] = useState(false);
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
      } catch (e) { if (!ctrl.signal.aborted) setError(describeError(e, "读取失败")); }
    }
    void load();
    return () => { ctrl.abort(); clearTimeout(timer); };
  }, [endpoint, revision]);
  async function start() {
    setSending(true); setError("");
    try {
      const value = await requestComparison(endpoint, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() }, body: "{}" });
      showMessage("success", "已提交对比请求");
      setResult(value); setRevision(n => n + 1);
    } catch (e) { showMessage("error", describeError(e, "发起失败")); }
    finally { setSending(false); }
  }

  const startButton = result?.canStart
    ? <Button variant="primary" loading={sending} onClick={() => void start()}>{result.status === "failed" ? "继续对比" : "开始对比"}</Button>
    : null;
  const hasJudgment = !!result?.rows?.some(row => Object.keys(row.judges || {}).length);
  const showReport = !!result?.rows?.length && (result.status === "done" || result.status === "failed" || hasJudgment);

  return <div className={styles.page}>
    <div className={styles.inner}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>单题评测</p>
        <div className={styles.heading}><BackLink href={backHref}>返回运行详情</BackLink><h1>对比模型回答</h1></div>
        <p className={styles.meta}>产品回答与两位外部模型 · 两位评委独立评分 · {result ? statusLabels[result.status] : "正在读取"}</p>
      </header>

      {result?.question && <section className={styles.questionCard}>
        <div className={styles.questionRail}>
          <span className={styles.railLabel}>原题</span>
          <small>共同评分清单 {result.rubric?.length || 0} 项</small>
        </div>
        <div>
          <p className={styles.questionText}>{result.question}</p>
          <div className={styles.questionMeta}>
            <span>两位评委使用同一份清单打三轮分</span>
            {!!result.rubric?.length && <a className={styles.textLink} href="#comparison-rubric">查看清单</a>}
          </div>
        </div>
      </section>}

      {!result && !error && <div className={styles.loading} role="status">正在读取对比记录…</div>}

      {error && <div className={styles.alertCard} role="alert">
        <div><strong>读取失败</strong><p>{error}</p></div>
        <RetryReadButton onClick={() => setRevision(n => n + 1)}>重新读取</RetryReadButton>
      </div>}

      {result?.status === "idle" && !error && <section className={styles.stateCard}>
        <h2>{result.canStart ? "让千问和 DeepSeek 独立回答原题" : "暂无对比结果"}</h2>
        <p>{result.canStart ? "开始后，千问和 DeepSeek 将独立回答原题，并与产品回答一起按同一份清单接受两位评委评分。" : "这道题还没有对比结果。"}</p>
        {startButton}
      </section>}

      {result?.status === "answering" && <div className={styles.progressCard} role="status">
        <span className={styles.pulse} aria-hidden="true" />
        <div><strong>正在等待千问和 DeepSeek 回答原题</strong><p>回答完成后会自动进入评分，无需停留在此页。</p></div>
      </div>}

      {result?.status === "scoring" && <div className={styles.progressCard} role="status">
        <span className={styles.pulse} aria-hidden="true" />
        <div><strong>三份回答已就绪，正在按共同清单评分</strong><p>两位评委独立打三轮分，结果会逐步出现在下方。</p></div>
      </div>}

      {result?.status === "failed" && <div className={styles.alertCard} role="alert">
        <div><strong>对比未完成</strong><p>{result.error || "上次对比中断，可继续处理已保存的回答。"}</p></div>
        {startButton}
      </div>}

      {result?.error && result.status !== "failed" && <div className={styles.alertCard} role="alert"><div><p>{result.error}</p></div></div>}

      {showReport && result && <AnswerComparisonReport result={result} />}
    </div>
  </div>;
}
