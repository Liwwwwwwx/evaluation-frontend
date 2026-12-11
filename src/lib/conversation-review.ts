type Row = Record<string, unknown>;
const object = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(object) : [];
const text = (value: unknown) => typeof value === "string" ? value : "";
const labels: Record<string, string> = { met: "已满足", partial: "部分满足", missing: "缺失", unclear: "无法核验" };

export function conversationStages(scoringValue: unknown, scoresValue: unknown) {
  const rubric = object(object(scoringValue).rubric); const scores = object(scoresValue);
  if (rubric.conversationVersion !== "conversation-stages-v1") return [];
  return rows(rubric.stages).map(stage => ({
    id: text(stage.id), name: text(stage.name), rounds: Array.isArray(stage.rounds) ? stage.rounds.filter(Number.isInteger).join("、") : "",
    results: ["deepSeekScore", "qwenScore"].map(key => {
      const score = object(scores[key]); const review = object(object(score.quality).conversationReview);
      const match = rows(review.stages).find(row => row.id === stage.id);
      return score.status === "pending" ? "评分中" : score.status === "failed" ? "评分失败"
        : score.status !== "ready" ? "未评分" : labels[text(match?.status)] || "未评估";
    }),
  }));
}

export function requirementSource(value: unknown) {
  const item = object(value); const change = object(item.supersededBy);
  if (item.sourceType === "scenario" && Number.isInteger(item.planRound)) {
    return `随题标准 · 计划第 ${item.planRound} 轮${Number.isInteger(item.sourceRound) ? `（对话第 ${item.sourceRound} 轮）` : ""}`;
  }
  if (!Number.isInteger(item.sourceRound) || !text(item.sourceQuote)) return "";
  return `用户第 ${item.sourceRound} 轮：“${text(item.sourceQuote)}”${Number.isInteger(change.round) ? `；第 ${change.round} 轮变更：“${text(change.quote)}”` : ""}`;
}
