import type { ComparisonRequirement, ComparisonRun } from "./comparison-preview";
import { comparableJudge, totalOf, type JudgeKey } from "@/lib/comparison-validity";

export const judgeKeys: JudgeKey[] = ["deepSeekScore", "qwenScore"];
export const judgeLabels: Record<JudgeKey, string> = { deepSeekScore: "DeepSeek", qwenScore: "千问" };
export const taskLabels: Record<string, string> = { completed: "已完成", partial: "部分完成", clarification: "请求补充信息", failed: "未完成", unclear: "无法确认" };
export const qualificationLabels: Record<string, string> = { qualified: "合格", not_qualified: "未合格", unclear: "无法判断" };
export const requirementLabels: Record<string, string> = { met: "满足", partial: "部分", missing: "缺失", unclear: "无法确认" };

type ComparisonMatrixRow = {
  key: string;
  label: string;
  left?: ComparisonRequirement;
  right?: ComparisonRequirement;
  same: boolean;
  winner: string;
};

function rankRequirement(status: string) {
  return ({ met: 3, partial: 2, unclear: 1, missing: 0 } as Record<string, number>)[status] || 0;
}

function compareRequirement(left: string, right: string) {
  const l = rankRequirement(left);
  const r = rankRequirement(right);
  return r > l ? "右侧更好" : r < l ? "左侧更好" : "持平";
}

function normalizeRequirement(value: string) {
  return value.trim().toLowerCase().replace(/[\s，。；：、,.!?;:()[\]【】]/g, "");
}

export function comparisonRequirementRows(left: ComparisonRun, right: ComparisonRun, judgeKey: JudgeKey, comparable: boolean): ComparisonMatrixRow[] {
  const map = new Map<string, ComparisonMatrixRow>();
  const add = (item: ComparisonRequirement, side: "left" | "right") => {
    const normalized = normalizeRequirement(item.requirement) || item.id;
    const existing = map.get(normalized);
    if (existing) {
      if (side === "left") existing.left = item; else existing.right = item;
      return;
    }
    map.set(normalized, {
      key: normalized,
      label: item.requirement,
      ...(side === "left" ? { left: item } : { right: item }),
      same: false,
      winner: "仅一侧列出",
    });
  };
  for (const item of left.scores[judgeKey].quality?.taskCompletion?.requirements || []) add(item, "left");
  for (const item of right.scores[judgeKey].quality?.taskCompletion?.requirements || []) add(item, "right");
  const rows = [...map.values()];
  for (const row of rows) {
    if (!comparable) { row.same = false; row.winner = "不可比"; continue; }
    if (!row.left || !row.right) continue;
    row.same = rankRequirement(row.left.status) === rankRequirement(row.right.status);
    row.winner = compareRequirement(row.left.status, row.right.status);
  }
  return rows;
}

export function shortTopic(value: string) {
  if (/成分优化|配比优化/.test(value)) return "成分优化";
  if (/挤压/.test(value)) return "挤压路线";
  if (/固溶|时效/.test(value)) return "固溶时效";
  if (/未定参数|假设/.test(value)) return "参数假设";
  if (/成分范围|余量|合计/.test(value)) return "成分范围";
  if (/T6/i.test(value)) return "T6 状态";
  if (/25/.test(value)) return "25℃ 强度";
  if (/成分/.test(value)) return "成分方案";
  return value.length > 16 ? `${value.slice(0, 16)}…` : value;
}

export function commonGapLabels(rows: ComparisonMatrixRow[], comparable: boolean) {
  if (!comparable) return [];
  const gap = (item?: ComparisonRequirement) => item?.status === "partial" || item?.status === "missing";
  return rows.filter(row => gap(row.left) && gap(row.right)).map(row => row.label);
}

export function comparisonVerdict(left: ComparisonRun, right: ComparisonRun, preview: boolean) {
  if (!judgeKeys.every(key => comparableJudge(left, right, key, preview))) {
    return { title: "评分暂不可比较", bothComparable: false, bothFailed: false };
  }
  const delta = (key: JudgeKey) => (totalOf(right.scores[key]) as number) - (totalOf(left.scores[key]) as number);
  const dsDelta = delta("deepSeekScore");
  const qwDelta = delta("qwenScore");
  const leader = dsDelta > 0 && qwDelta > 0 ? right : dsDelta < 0 && qwDelta < 0 ? left : null;
  const bothFailed = [left, right].every(run => judgeKeys.every(key => run.scores[key].quality?.qualification?.status === "not_qualified"));
  const title = leader ? `${leader.serviceLabel} 总分领先${bothFailed ? "，但双方都未合格" : ""}` : dsDelta === 0 && qwDelta === 0 ? "两家评委总分持平" : "两家评委总分结论不一致";
  return { title, bothComparable: true, bothFailed };
}
