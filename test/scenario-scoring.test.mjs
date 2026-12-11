import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProxy } from './helpers/load-proxy.mjs';
const { scenarioScoringCoverage, scenarioScoringProgress, scenarioScoringForTurns } = loadProxy('lib/scenario-scoring');
const { requirementSource } = loadProxy('lib/conversation-review');
const scoring = assessedRounds => ({ rubric: { scenario: { version: 'scenario-acceptance-v1', totalRounds: 4, assessedRounds } } });

test('新增追问和同轮重试后标记为上次结果，未变化不误报', () => {
  const saved = { ...scoring([1, 2]), startedAt: '2026-12-11T09:00:00Z',
    conversation: { rounds: [{ round: 1, question: '第一问', status: 'done' }, { round: 2, question: '第二问', status: 'done' }] } };
  const turn = { question: '第二问', status: 'done', finishedAt: '2026-12-11T08:59:00Z' };
  assert.equal(scenarioScoringProgress(scenarioScoringForTurns(saved, [turn])).stale, false);
  const changed = scenarioScoringForTurns(saved, [turn, { question: '第三问', status: 'done' }]);
  assert.equal(scenarioScoringProgress(changed).resultLabel, '上次阶段结果');
  assert.equal(scenarioScoringProgress(scenarioScoringForTurns(saved, [{ ...turn, finishedAt: '2026-12-11T10:00:00Z' }])).stale, true);
  assert.equal(saved.rubric.scenario.latest, undefined);
});

test('首轮评分只覆盖计划第一轮，其余显示未测', () => {
  const scope = scenarioScoringCoverage(scoring([1]));
  assert.equal(scope.partial, true);
  assert.deepEqual(scope.unassessed, [2, 3, 4]);
  assert.equal(scope.assessedLabel, '第 1 轮');
});
test('覆盖全部计划轮次才显示整题测完；额外对话序号不扩大范围', () => {
  assert.equal(scenarioScoringCoverage({ rubric: { scenario: { version: 'scenario-acceptance-v1', totalRounds: 4, assessedRounds: [1, 2, 3, 4], completedRounds: [1, 2, 3, 4], resultScope: 'overall' } } }).partial, false);
  assert.deepEqual(scenarioScoringCoverage(scoring([1, 1, 3, 7, '2'])).unassessed, [2, 4]);
});
test('旧评分不冒充已采用场景标准', () => {
  assert.equal(scenarioScoringCoverage({ rubric: { requirements: [] } }), null);
  assert.equal(scenarioScoringCoverage(scoring([])), null);
});
test('场景评分按 completedRounds 区分阶段结果和整题结果', () => {
  const partial = scenarioScoringProgress({ rubric: { scenario: { version: 'scenario-acceptance-v1', totalRounds: 4, assessedRounds: [1, 2], completedRounds: [1], resultScope: 'partial' } } });
  assert.equal(partial.completedLabel, '已测 2/4 轮');
  assert.equal(partial.resultLabel, '阶段结果');
  const overall = scenarioScoringProgress({ rubric: { scenario: { version: 'scenario-acceptance-v1', totalRounds: 4, assessedRounds: [1, 2, 3, 4], completedRounds: [1, 2, 3, 4], resultScope: 'overall' } } });
  assert.equal(overall.completedLabel, '已测 4/4 轮');
  assert.equal(overall.resultLabel, '整题结果');
});
test('场景评分尚无轮次时显示 0/M，而不是普通单轮结果', () => {
  const progress = scenarioScoringProgress({ rubric: { scenario: { version: 'scenario-acceptance-v1', totalRounds: 3, assessedRounds: [], completedRounds: [], resultScope: 'partial' } } });
  assert.equal(progress.completedLabel, '已测 0/3 轮');
  assert.equal(progress.resultLabel, '阶段结果');
  assert.deepEqual(progress.unassessed, [1, 2, 3]);
});
test('冻结验收要点不冒充用户原话，并区分计划轮次和实际对话轮次', () => {
  assert.equal(requirementSource({ sourceType: 'scenario', planRound: 2, sourceRound: 4, sourceQuote: '验收要求' }), '随题标准 · 计划第 2 轮（对话第 4 轮）');
  assert.equal(requirementSource({ sourceRound: 3, sourceQuote: '成本改为80元' }), '用户第 3 轮：“成本改为80元”');
});
