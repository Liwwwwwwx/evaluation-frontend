type Row = Record<string, unknown>;
const object = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
export type ScenarioScoredTurn = { question: string; status: string; startedAt?: string; finishedAt?: string };

export function scenarioScoringForTurns(scoring: unknown, turns: ScenarioScoredTurn[] | null) {
  if (!scoring || typeof scoring !== "object") return null;
  const value = object(scoring);
  const rubric = object(value.rubric);
  const scenario = object(rubric.scenario);
  if (!scenario.version || turns === null) return value;
  const rounds = object(value.conversation).rounds;
  const startedAt = Date.parse(String(value.startedAt || ''));
  const changed = !Array.isArray(rounds) || rounds.length !== turns.length + 1 || turns.some((turn, index) => {
    const previous = object(rounds[index + 1]);
    return previous.question !== turn.question || previous.status !== turn.status
      || [turn.startedAt, turn.finishedAt].some(date => date && Date.parse(date) > startedAt);
  });
  return changed ? { ...value, rubric: { ...rubric, scenario: { ...scenario, latest: false } } } : value;
}

/** 场景题从运行快照和首层来源标记两处识别，兼容历史详情接口。 */
export function isScenarioRun(value: unknown) {
  const root = object(value);
  const nested = object(root.run);
  return root.questionSourceType === "scenario" || nested.questionSourceType === "scenario"
    || Boolean(object(root.scenario).plan) || Boolean(object(nested.scenario).plan);
}

export function scenarioTotalRounds(value: unknown) {
  const root = object(value);
  const nested = object(root.scenario);
  const plan = object(nested.plan);
  const rounds = plan.rounds;
  if (Array.isArray(rounds) && rounds.length >= 2 && rounds.length <= 6) return rounds.length;
  return typeof nested.totalRounds === "number" && Number.isInteger(nested.totalRounds) && nested.totalRounds >= 2 && nested.totalRounds <= 6
    ? nested.totalRounds : null;
}

function roundNumbers(value: unknown, total: number) {
  return Array.isArray(value)
    ? [...new Set(value.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= total))].sort((a, b) => a - b)
    : [];
}

/**
 * 场景评分的展示范围。后端明确返回 completedRounds/resultScope 时优先采用，
 * 旧结果才退回用 assessedRounds 推导，避免把“已送评”误写成“整题完成”。
 */
export function scenarioScoringProgress(scoring: unknown, fallbackTotalRounds: number | null = null) {
  const scenario = object(object(object(scoring).rubric).scenario);
  const total = scenario.totalRounds ?? fallbackTotalRounds;
  if ((scenario.version && scenario.version !== "scenario-acceptance-v1") || typeof total !== "number" || !Number.isInteger(total) || total < 2 || total > 6) return null;
  const assessed = roundNumbers(scenario.assessedRounds, total);
  const completed = roundNumbers(scenario.completedRounds, total);
  const hasCompletedRounds = Array.isArray(scenario.completedRounds);
  const effectiveCompleted = hasCompletedRounds ? completed : assessed;
  if (!assessed.length) return {
    total, assessed: [], completed: [], unassessed: Array.from({ length: total }, (_, i) => i + 1),
    resultScope: "partial" as const, partial: true, stale: false,
    assessedLabel: "暂无", completedLabel: `已测 0/${total} 轮`, unassessedLabel: `第 ${Array.from({ length: total }, (_, i) => i + 1).join("、")} 轮`, resultLabel: "阶段结果",
  };
  const unassessed = Array.from({ length: total }, (_, i) => i + 1).filter(n => !assessed.includes(n));
  const explicitScope = scenario.resultScope === "overall" || scenario.resultScope === "partial" ? scenario.resultScope : null;
  const resultScope = explicitScope || (hasCompletedRounds && unassessed.length === 0 && effectiveCompleted.length === total ? "overall" : "partial");
  return {
    total,
    assessed,
    completed: effectiveCompleted,
    unassessed,
    resultScope,
    partial: resultScope !== "overall" || unassessed.length > 0,
    stale: scenario.latest === false,
    assessedLabel: assessed.length ? `第 ${assessed.join("、")} 轮` : "暂无",
    completedLabel: `已测 ${assessed.length}/${total} 轮`,
    unassessedLabel: unassessed.length ? `第 ${unassessed.join("、")} 轮` : "",
    resultLabel: `${scenario.latest === false ? "上次" : ""}${resultScope === "overall" && unassessed.length === 0 ? "整题结果" : "阶段结果"}`,
  };
}

export function scenarioScoringCoverage(scoring: unknown) {
  const progress = scenarioScoringProgress(scoring);
  if (!progress || !progress.assessed.length) return null;
  return progress;
}
