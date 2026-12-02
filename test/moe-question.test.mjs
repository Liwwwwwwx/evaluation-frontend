import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const compiled = ts.transpileModule(fs.readFileSync(new URL('../src/lib/moe-question.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { moeQuestionTitle, moeQuestionPreview } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('三道旧题使用同版本已确认的主题名', () => {
  for (const [heading, topic] of [
    ['新版案例一首轮，仅做基准及验证', '五层堆叠热仿真与基准验证'],
    ['案例二第二轮｜非圆柱微凸点', '非圆柱微凸点的回流形貌'],
    ['案例三第二轮｜部分接触的热压键合阵列', '热压键合阵列的部分接触与载荷'],
  ]) assert.equal(moeQuestionTitle(heading + '。请计算。', topic), topic);
});

test('无评分细则也能从题面提取名称，已有题名和实验中的轮次照常显示', () => {
  assert.equal(moeQuestionTitle('案例二｜第 2 轮：回流形貌。取 α=1.24。'), '回流形貌');
  assert.equal(moeQuestionTitle('新版案例一首轮，仅做基准及验证。求解稳态温度场。'), '求解稳态温度场');
  assert.equal(moeQuestionTitle('第一轮\n第2题\n分析微凸点'), '分析微凸点');
  assert.equal(moeQuestionTitle('【第二轮】热应力（第3轮）'), '热应力');
  assert.equal(moeQuestionTitle('第二轮加载时的温升。比较两次加载。', '数值仿真'), '第二轮加载时的温升');
  assert.equal(moeQuestionTitle('五层堆叠热仿真', '数值仿真'), '五层堆叠热仿真');
  assert.equal(moeQuestionTitle('第 2 轮：'), '题目');
});

test('题面预览略过题头，长文带省略号，短文保留单位和小数', () => {
  assert.equal(moeQuestionPreview('新版案例一首轮，仅做基准及验证。用 NumPy 求温度场。', '五层堆叠热仿真与基准验证'), '用 NumPy 求温度场。');
  assert.equal(moeQuestionPreview('回流形貌\r\n\r\n体积比 α=1.24。', '回流形貌'), '体积比 α=1.24。');
  assert.equal(moeQuestionPreview('第二轮加载时的温升', '第二轮加载时的温升'), '');
  const text = '验证单颗载荷。'.repeat(60);
  const excerpt = moeQuestionPreview('案例三第二轮｜部分接触。' + text, '热压键合');
  assert.equal(excerpt, text.slice(0, 140) + '…');
});
