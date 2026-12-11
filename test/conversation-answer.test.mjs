import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const cache = new Map();
function source(path) {
  if (cache.has(path)) return cache.get(path);
  const compiled = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const code = compiled.replace(/from "([^"]+)"/g, (_, specifier) => {
    if (specifier === 'next/link') return `from "data:text/javascript,${encodeURIComponent('export default function Link(){return null}')}"`;
    if (specifier.endsWith('.css')) return `from "data:text/javascript,${encodeURIComponent('export default {}')}"`;
    if (!specifier.startsWith('@/')) return `from "${import.meta.resolve(specifier)}"`;
    const base = '../src/' + specifier.slice(2); const relative = fs.existsSync(new URL(base + '.tsx', import.meta.url)) ? base + '.tsx' : base + '.ts';
    return `from "${source(relative)}"`;
  });
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`; cache.set(path, url); return url;
}
const { ConversationAnswer } = await import(source('../src/components/conversation-answer.tsx'));
const { UnifiedScores } = await import(source('../src/components/unified-scores.tsx'));
const { buildRunRawAnswer } = await import(source('../src/lib/run-markdown.ts'));
const render = (events, props = {}) => renderToStaticMarkup(React.createElement(ConversationAnswer, { content: '[start]独立正文[end]', run: { details: { displayEvents: events } }, ...props }));

test('场景评分展示随题标准来源与未测轮次，不把首轮通过展示成整题完成', () => {
  const quality = { version: 'evaluation-v1', total: 80, taskCompletion: { status: 'completed', requirements: [] } };
  const html = renderToStaticMarkup(React.createElement(UnifiedScores, {
    scores: { deepSeekScore: { status: 'ready', quality }, qwenScore: { status: 'ready', quality } },
    run: { scoring: { version: 'evaluation-v1', rubric: { scenario: { version: 'scenario-acceptance-v1', totalRounds: 4, assessedRounds: [1] }, requirements: [] } } },
  }));
  assert.match(html, /采用随题验收标准/);
  assert.match(html, /第 2、3、4 轮未测，整题未测完/);
  assert.match(html, /本次范围完成度/);
});

test('已有场景运行的旧评分明确提示重评，不伪称已使用新标准', () => {
  const html = renderToStaticMarkup(React.createElement(UnifiedScores, {
    scores: { deepSeekScore: { status: 'ready', quality: { version: 'evaluation-v1', total: 80 } } },
    run: { scenario: { plan: { version: 1 } }, scoring: { version: 'evaluation-v1' } },
  }));
  assert.match(html, /旧评分尚未采用随题验收标准，请重新评分/);
});

test('等待首段输出时显示三点，收到正文、过程或结束后移除', () => {
  const waiting = render([], { content: '', streaming: true });
  assert.match(waiting, /role="status" class="answer-waiting"/);
  assert.equal((waiting.match(/<i aria-hidden="true"/g) || []).length, 3);
  assert.doesNotMatch(render([], { content: '已开始回答', streaming: true }), /answer-waiting/);
  assert.doesNotMatch(render([{ type: 'display.process.step', title: '查询资料' }], { content: '', streaming: true }), /answer-waiting/);
  assert.match(render([], { content: '', streaming: false }), /暂无正文输出/);
});

test('过程、团队和总结各自展示，最终完整总结替换预览且不暴露传输标记', () => {
  const html = render([
    { type: 'display.process.step', event_id: 'step', title: '查询团队', status: 'success', detail: '已选定文献团队', metrics: [{ label: '数量', value: 0 }] },
    { type: 'display.team_output', event_id: 'team', phase: 'end', status: 'success', team: { name: '文献团队' }, delta: '团队交付 **热导率**，$k=1$。', elapsed_s: 2 },
    { type: 'display.final_answer', event_id: 'summary', phase: 'end', delta: '旧预览', content: '最终结论' },
  ]);
  for (const value of ['独立正文', '查询团队', '文献团队', '热导率', 'katex', '最终结论', '2 秒']) assert.ok(html.includes(value), value);
  assert.match(html, /团队输出 · 文献团队/);
  assert.doesNotMatch(html, /旧预览|\[start\]|\[end\]/);
  assert.equal((html.match(/class="conversation-output(?: |")/g) || []).length, 1);
  assert.match(html, /class="conversation-final"/);
  assert.match(html, /class="conversation-steps"/);
});

test('进行中和异常收尾有独立状态，不把缺少结束帧显示为成功', () => {
  const events = [{ type: 'display.team_output', event_id: 't', phase: 'delta', delta: '部分成果', team: { name: '材料团队' } }];
  assert.match(render(events, { streaming: true }), /生成中/);
  assert.match(render(events, { streaming: false }), /已结束/);
  assert.doesNotMatch(render(events, { streaming: false }), /已完成/);
});

test('过程步骤按 text_offset 穿插，同一位置的步骤合并成一个内联块', () => {
  const html = render([
    { type: 'display.process.step', event_id: 's1', step_id: 's1', text_offset: 4, title: '检索文献', status: 'success' },
    { type: 'display.process.step', event_id: 's2', step_id: 's2', text_offset: 4, title: '校验矩阵', status: 'success' },
    { type: 'display.process.step', event_id: 's3', step_id: 's3', text_offset: 4, title: '汇总方案', status: 'success' },
  ], { content: '前段\n\n后段' });
  assert.ok(html.indexOf('前段') < html.indexOf('检索文献'));
  assert.ok(html.indexOf('检索文献') < html.indexOf('后段'));
  assert.equal((html.match(/class="conversation-steps"/g) || []).length, 1);
});

test('重复步骤逐条展示，不合并次数，失败前缀不重复', () => {
  const html = render([
    { type: 'display.process.step', event_id: 'retry-1', title: '执行命令', status: 'failed', detail: '失败：无输出信息', metrics: [{ label: '耗时', value: 659, unit: 'ms' }] },
    { type: 'display.process.step', event_id: 'retry-2', title: '执行命令', status: 'failed', detail: '失败：无输出信息', metrics: [{ label: '耗时', value: 659, unit: 'ms' }] },
  ]);
  assert.equal((html.match(/class="conversation-step tone-failed"/g) || []).length, 2);
  assert.equal((html.match(/执行命令/g) || []).length, 2);
  assert.equal((html.match(/class="conversation-step-metrics"/g) || []).length, 2);
  assert.doesNotMatch(html, /<div class="conversation-step-metrics"/);
  assert.match(html, /执行过程 · 2 步/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /class="conversation-steps-body" hidden=""/);
  assert.match(html, /conversation-steps-state tone-failed">失败</);
  assert.doesNotMatch(html, /×\s*2|共执行/);
  assert.doesNotMatch(html, /失败：/);
});

test('一组步骤只有部分失败时标记部分失败', () => {
  const html = render([
    { type: 'display.process.step', event_id: 'failed', title: '执行命令', status: 'failed', detail: '失败：无输出信息' },
    { type: 'display.process.step', event_id: 'success', title: '执行命令', status: 'success' },
  ]);
  assert.match(html, /conversation-steps-state tone-failed">部分失败</);
  assert.doesNotMatch(html, /conversation-steps-state tone-failed">失败</);
});

test('运行中的执行过程默认展开，结束后折叠', () => {
  const running = render([{ type: 'display.process.step', event_id: 'running', title: '执行命令', status: 'running' }], { streaming: true });
  assert.match(running, /aria-expanded="true"/);
  assert.doesNotMatch(running, /class="conversation-steps-body" hidden=""/);
  const completedDuringRun = render([{ type: 'display.process.step', event_id: 'done-live', title: '执行命令', status: 'success' }], { streaming: true });
  assert.match(completedDuringRun, /aria-expanded="true"/);
  const done = render([{ type: 'display.process.step', event_id: 'done', title: '执行命令', status: 'success' }], { streaming: false });
  assert.match(done, /aria-expanded="false"/);
  assert.match(done, /class="conversation-steps-body" hidden=""/);
});

test('文件链接收成下载短链，普通链接保持正文链接', () => {
  const html = render([], { content: '交付：[正立方体.stl](https://www.science42.tech/minio/jupyterfile-science-evaluation/agent_outputs/a.stl?X-Amz-Signature=abc)\n\n参考：[公开说明](https://example.com/doc)' });
  assert.match(html, /class="run-file-link"/);
  assert.match(html, /<span>正立方体\.stl<\/span>/);
  assert.match(html, /href="https:\/\/example\.com\/doc"/);
});

test('长步骤详情保留键盘可展开入口', () => {
  const html = render([{ type: 'display.process.step', event_id: 'long', title: '执行命令', status: 'failed', detail: '失败：' + 'x'.repeat(100) }], { streaming: false });
  assert.match(html, /class="conversation-step-detail-toggle"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /class="conversation-step-detail" hidden=""/);
});

test('原始回答导出只拼接正文、团队输出和最终总结，不带装饰', () => {
  const run = { runId: 'run-raw', answer: '[start]正文开头 [report.html](https://www.science42.tech/minio/jupyterfile-science-evaluation/agent_outputs/task-1/report.html?X-Amz-Signature=secret)[end]', run: { details: { artifacts: [{ name: 'one.csv', extension: 'csv', size: 2048, url: 'https://example.test/one.csv' }], displayEvents: [
    { type: 'display.process.step', title: '执行命令', status: 'success', detail: '不应导出' },
    { type: 'display.team_output', phase: 'end', content: '团队交付正文', team: { name: 'CAD几何建模与生成' } },
    { type: 'display.final_answer', phase: 'end', content: '最终总结正文' },
  ] } } };
  const text = buildRunRawAnswer(run, { origin: 'https://app.test' });
  assert.ok(text.includes('正文开头'));
  assert.ok(text.includes('团队交付正文'));
  assert.ok(text.includes('最终总结正文'));
  assert.ok(text.includes('文件清单（1 个）'));
  assert.ok(text.includes('report.html'));
  assert.doesNotMatch(text, /X-Amz-Signature/);
  assert.ok(text.includes('one.csv [CSV · 2 KB] https://app.test/api/evaluation/unified/runs/run-raw/artifacts/0'));
  assert.doesNotMatch(text, /\*\*|执行命令|不应导出|评分|\[start\]|\[end\]/);
});

test('未知JSON不混入正文，HTML不执行，围栏风险按原文展示', () => {
  const html = render([{ type: 'unrecognized', password: '不得渲染', value: '原始JSON' }, { type: 'display.final_answer', event_id: 'f', phase: 'end', fence_risk: true, content: '<script>alert(1)</script>' }]);
  assert.doesNotMatch(html, /不得渲染|原始JSON|<script>/); assert.match(html, /&lt;script&gt;/);
});

test('追问、补充答复和建议正常展示，不自动创建新对话', () => {
  const html = render([{ type: 'display.followup_request', event_id: 'q', questions: [{ id: 'q1', question: '目标温度？' }] }, { type: 'display.followup_answer', event_id: 'a', answer: '采用服务默认条件' }, { type: 'display.recommendations', event_id: 'r', items: [{ text: '验证热循环' }] }]);
  assert.match(html, /目标温度/); assert.match(html, /采用服务默认条件/); assert.match(html, /验证热循环/); assert.doesNotMatch(html, /<form|<button/);
});

test('生成过程中只提示结束后评分，评分区不再展示机检依据', () => {
  const pending = renderToStaticMarkup(React.createElement(UnifiedScores, { scores: null, executionStatus: 'running' }));
  assert.match(pending, /回答生成完成后自动评分/); assert.doesNotMatch(pending, /DeepSeek|千问/);
  const html = renderToStaticMarkup(React.createElement(UnifiedScores, { run: { scoring: { version: 'evaluation-v1' }, markdownSyntax: { status: 'observe', coverage: 'full', issues: [{ sourceLabel: '团队输出：文献', line: 2, severity: 'warning', detail: '公式未闭合' }] } }, scores: {} }));
  assert.match(html, /无评分/); assert.doesNotMatch(html, /团队输出：文献|第 2 行|Markdown 机检/);
});


test('团队块按原文位置插入，保持前后正文顺序', () => {
  const html = render([{ type: 'display.team_output', event_id: 'team', text_offset: 4, phase: 'end', delta: '团队中间输出' }], { content: '前段\n\n后段' });
  assert.ok(html.indexOf('前段') < html.indexOf('团队中间输出')); assert.ok(html.indexOf('团队中间输出') < html.indexOf('后段'));
});

test('团队块不会切开代码围栏或完整块公式', () => {
  for (const body of ['```python\na = 1\n\nb = 2\n```\n\n尾段', '$$\na = 1\n\nb = 2\n$$\n\n尾段']) {
    const html = render([{ type: 'display.team_output', event_id: 't', phase: 'end', delta: '团队块', text_offset: 10 }], { content: body });
    const visibleText = html.replace(/<[^>]*>/g, '');
    assert.ok(visibleText.indexOf('团队块') < visibleText.indexOf('b = 2')); assert.ok(visibleText.indexOf('b = 2') < visibleText.indexOf('尾段'));
  }
});

test('进程外旧快照的团队和步骤显示状态待确认，不推断已结束或仍在运行', () => {
  const html = render([
    { type: 'display.process.step', event_id: 'step-unknown', title: '查询服务', status: 'running' },
    { type: 'display.team_output', event_id: 'team-unknown', phase: 'delta', status: 'running', delta: '已保存的内容' },
  ], { streaming: false, uncertain: true });
  assert.equal((html.match(/状态待确认/g) || []).length, 2);
  assert.match(html, /已保存的内容/);
  assert.doesNotMatch(html, /生成中|运行中|已结束/);
});

test('缺失或为空的步骤状态不推断成功，明确的终态保持原样', () => {
  for (const uncertain of [false, true]) {
    const html = render([
      { type: 'display.process.step', event_id: 'missing', title: '缺失状态' },
      { type: 'display.process.step', event_id: 'blank', title: '空状态', status: ' ' },
      { type: 'display.process.step', event_id: 'success', title: '明确成功', status: 'success' },
      { type: 'display.process.step', event_id: 'failed', title: '明确失败', status: 'failed' },
    ], { uncertain });
    assert.equal((html.match(/状态待确认/g) || []).length, 2);
    assert.equal((html.match(/status-success/g) || []).length, 1);
    assert.equal((html.match(/status-failed/g) || []).length, 1);
  }
});

test('ALPHA 实时与重新打开都在每条产品消息内穿插步骤，消息末尾显示本条总结', () => {
  const first = '检查🔎。\n\n';
  const content = first + '检查完毕。' + '补充说明。';
  const run = { details: {
    productMessages: [{ textStart: 0, eventStart: 0 }, { textStart: first.length + '检查完毕。'.length, eventStart: 2 }],
    displayEvents: [
      { type: 'display.process.step', event_id: 's', text_offset: first.length, title: '读取选材技能', status: 'success' },
      { type: 'display.final_answer', event_id: 'f', phase: 'end', content: '第一条总结' },
      { type: 'display.process.step', event_id: 's', text_offset: 0, title: '读取附录', status: 'success' },
      { type: 'display.final_answer', event_id: 'f', phase: 'end', content: '第二条总结' },
    ],
  } };
  for (const streaming of [true, false]) {
    const html = render([], { content, run, streaming });
    const positions = ['检查🔎', '读取选材技能', '检查完毕', '第一条总结', '读取附录', '补充说明', '第二条总结'].map(label => html.indexOf(label));
    assert.ok(positions.every((position, i) => position >= 0 && (!i || position > positions[i - 1])));
    assert.doesNotMatch(html, /class="conversation-steps-body" hidden/);
    assert.equal((html.match(/class="conversation-final(?: |")/g) || []).length, 2);
  }
});
