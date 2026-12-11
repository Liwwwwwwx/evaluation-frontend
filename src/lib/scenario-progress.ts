import type { ScenarioPlan } from "@/components/scenario-plan";
import { scenarioRoundQuestion } from "@/lib/scenario-run";
type Turn = { question: string; status: string };

export function nextScenarioRound(plan: ScenarioPlan, turns: Turn[]) {
  let cursor = 0;
  for (let index = 1; index < plan.rounds.length; index++) {
    const text = scenarioRoundQuestion(plan.rounds[index]);
    const offset = turns.slice(cursor).findIndex(turn => turn.question.trim() === text.trim());
    if (offset < 0) return { index, blocked: false };
    const matched = cursor + offset;
    if (turns[matched].status !== "done") return { index, blocked: true };
    cursor = matched + 1;
  }
  return { index: plan.rounds.length, blocked: false };
}

/** 只在前序回答成功结束后准备下一轮；额外追问失败时也不抢先填入。 */
export function scenarioRoundToPrepare(plan: ScenarioPlan, turns: Turn[] | null, firstCompleted: boolean) {
  if (!firstCompleted || !turns || turns.some(turn => turn.status !== "done")) return null;
  const next = nextScenarioRound(plan, turns);
  return !next.blocked && next.index < plan.rounds.length ? next.index : null;
}
