import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = new URL('../src/', import.meta.url).pathname;
function loadProxy(name) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, name + '.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)(dependency => {
    if (dependency.startsWith('@/')) return loadProxy(dependency.slice(2));
    if (dependency.startsWith('.')) return loadProxy(path.join(path.dirname(name), dependency));
    return require(dependency);
  }, mod, mod.exports);
  return mod.exports;
}
const { nextScenarioRound, scenarioRoundToPrepare } = loadProxy('lib/scenario-progress');
const { scenarioRoundQuestion } = loadProxy('lib/scenario-run');
const { isScenarioFillKey, isScenarioSpaceInput } = loadProxy('lib/scenario-composer');
const plan = { rounds: [
  { question: '第一轮用户要求', inputs: [] },
  { question: '第二轮用户要求', inputs: [{ kind: 'inline', description: '批量条件', content: '200 g' }] },
  { question: '第三轮用户要求', inputs: [] },
] };
test('自由追问不推进计划，失败阻止下一轮，重新生成成功后继续', () => {
  assert.deepEqual(nextScenarioRound(plan, [{ question: '额外澄清', status: 'done' }]), { index: 1, blocked: false });
  const second = { question: scenarioRoundQuestion(plan.rounds[1]), status: 'failed' };
  assert.deepEqual(nextScenarioRound(plan, [second]), { index: 1, blocked: true });
  second.status = 'done';
  assert.deepEqual(nextScenarioRound(plan, [second, { question: '额外澄清', status: 'done' }]), { index: 2, blocked: false });
  assert.deepEqual(nextScenarioRound(plan, [second, { question: scenarioRoundQuestion(plan.rounds[2]), status: 'done' }]), { index: 3, blocked: false });
});
test('题面包括实际内联输入，验收答案不进入发给服务的正文', () => {
  const text = scenarioRoundQuestion({ ...plan.rounds[1], acceptance: ['hidden rubric'], deliverable: 'hidden delivery' });
  assert.ok(text.includes('200 g'));
  assert.ok(!text.includes('hidden rubric'));
});

test('首轮成功且历史已读到后准备第二轮，未完成或历史未知时不填入', () => {
  assert.equal(scenarioRoundToPrepare(plan, [], true), 1);
  assert.equal(scenarioRoundToPrepare(plan, [], false), null);
  assert.equal(scenarioRoundToPrepare(plan, null, true), null);
});
test('运行、失败和停止均不准备下一轮，重试成功后再推进', () => {
  for (const status of ['running', 'failed', 'stopped']) {
    assert.equal(scenarioRoundToPrepare(plan, [{ question: scenarioRoundQuestion(plan.rounds[1]), status }], true), null);
  }
  assert.equal(scenarioRoundToPrepare(plan, [{ question: scenarioRoundQuestion(plan.rounds[1]), status: 'done' }], true), 2);
});
test('额外追问结束后仍准备同一计划轮次，未成功的额外追问不抢先填入', () => {
  assert.equal(scenarioRoundToPrepare(plan, [{ question: '额外澄清', status: 'done' }], true), 1);
  assert.equal(scenarioRoundToPrepare(plan, [{ question: '额外澄清', status: 'failed' }], true), null);
});
test('整题完成后不再提供下一轮候选', () => {
  const turns = plan.rounds.slice(1).map(round => ({ question: scenarioRoundQuestion(round), status: 'done' }));
  assert.equal(scenarioRoundToPrepare(plan, turns, true), null);
});

test('电脑 Tab 和触屏空格填入，普通空格及导航组合键保留原行为', () => {
  const event = { key: 'Tab', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 9, repeat: false };
  assert.equal(isScenarioFillKey(event, false), true);
  assert.equal(isScenarioFillKey({ ...event, key: ' ', keyCode: 32 }, false), false);
  assert.equal(isScenarioFillKey({ ...event, key: ' ', keyCode: 32 }, true), true);
  for (const field of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey', 'isComposing', 'repeat']) {
    assert.equal(isScenarioFillKey({ ...event, [field]: true }, true), false, field);
  }
  assert.equal(isScenarioFillKey({ ...event, keyCode: 229 }, true), false);
});
test('手机软键盘单次空格可填入，粘贴、选词及已有文字不触发', () => {
  const event = { inputType: 'insertText', data: ' ', isComposing: false };
  assert.equal(isScenarioSpaceInput(event, ' '), true);
  assert.equal(isScenarioSpaceInput(event, '已有文字 '), false);
  assert.equal(isScenarioSpaceInput({ ...event, inputType: 'insertFromPaste' }, ' '), false);
  assert.equal(isScenarioSpaceInput({ ...event, inputType: 'insertCompositionText' }, ' '), false);
  assert.equal(isScenarioSpaceInput({ ...event, isComposing: true }, ' '), false);
});
