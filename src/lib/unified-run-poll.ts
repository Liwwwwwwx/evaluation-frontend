import type { ScoringUsage } from "./scoring-usage";

function describeError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message.trim() : "";
  return /^(failed to fetch|load failed|networkerror|network error|fetch failed|network request failed)$/i.test(message) ? "无法连接服务，请检查网络后重试。" : message || fallback;
}

export type UnifiedRunSnapshot = {
  scoringUsage?: ScoringUsage | null;
  runId: string; serviceKey: string; serviceLabel?: string; question: string; status: string; answer: string;
  executionStatus?: string; scoringStatus?: string; answerTruncated: boolean;
  run: unknown; scores: unknown; scoreError: string | null; error: string | null;
  firstRetry?: { status: "running" | "done" | "failed"; error?: string; pendingReview?: Record<string, unknown> };
  canRetryFirst?: boolean;
  researchTurnsAvailable?: boolean; canFollowUp?: boolean; followupAuthorized?: boolean; canStopGeneration?: boolean; canAttachFiles?: boolean;
  comparisonAvailable?: boolean; canCompareAnswers?: boolean;
  recoveryState?: string; canReply?: boolean; canEnd?: boolean; canRescore?: boolean; canScoreConversation?: boolean; canRerun?: boolean; canShare?: boolean; rerunPreservesOutput?: boolean; persistenceError?: boolean;
  productActive?: boolean; productActiveTask?: string | null;
  origin: string; batchId?: string | null; questionId: string | null; datasetVersion: string | null; comparisonGroupId?: string | null;
  startedAt?: string | null; finishedAt?: string | null;
};

export function isRunActive(data: UnifiedRunSnapshot): boolean {
  if (data.firstRetry?.status === "running" || ["queued", "running", "scoring"].includes(data.status)) return true;
  const run = data.run && typeof data.run === "object" ? data.run as Record<string, unknown> : null;
  const scoring = run?.scoring && typeof run.scoring === "object" ? run.scoring as Record<string, unknown> : null;
  return !!(scoring?.attemptId && !scoring.finishedAt && typeof scoring.expiresAt === "string" && Date.parse(scoring.expiresAt) > Date.now());
}

// 只读取已有运行。串行轮询、有限重试，并丢弃取消后的迟到响应。
export function watchUnifiedRun(runId: string, {
  onData, onError, request = fetch, intervalMs = 5000, retryDelayMs = 1000,
}: {
  onData: (data: UnifiedRunSnapshot) => void;
  onError: (message: string, retrying: boolean) => void;
  request?: typeof fetch; intervalMs?: number; retryDelayMs?: number;
}) {
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  const load = async () => {
    controller = new AbortController();
    const timeout = setTimeout(() => controller?.abort(), 15000);
    let retryable = true;
    try {
      const response = await request(`/api/evaluation/unified/runs/${encodeURIComponent(runId)}`, { cache: "no-store", signal: controller.signal });
      retryable = response.status >= 500 || [408, 429].includes(response.status);
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : typeof data?.error?.message === "string" ? data.error.message : `请求失败（${response.status}）`);
      retryable = true;
      if (!data || data.runId !== runId || typeof data.status !== "string" || typeof data.answer !== "string") throw new Error("运行数据格式异常，请重试。");
      if (stopped) return;
      failures = 0;
      onData(data as UnifiedRunSnapshot);
      if (!stopped && isRunActive(data as UnifiedRunSnapshot)) timer = setTimeout(() => void load(), intervalMs);
    } catch (error) {
      if (stopped) return;
      const retrying = retryable && ++failures <= 3;
      onError(describeError(error, "读取运行失败。"), retrying);
      if (!stopped && retrying) timer = setTimeout(() => void load(), retryDelayMs * 2 ** (failures - 1));
    } finally { clearTimeout(timeout); }
  };
  void load();
  return () => { stopped = true; clearTimeout(timer); controller?.abort(); };
}
