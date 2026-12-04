import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// 直接渲染工作台实际使用的状态组件；隔离与分数展示无关的路由、样式和耗时依赖。
const text = fs.readFileSync(new URL('../src/components/moe-workspace.tsx', import.meta.url), 'utf8');
const source = ts.createSourceFile('moe-workspace.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(['OutcomeLabel', 'judgeTotal', 'labels', 'reviewLabels', 'modeLabels']);
const declarations = source.statements.filter(node =>
  (ts.isFunctionDeclaration(node) && names.has(node.name?.text)) ||
  (ts.isVariableStatement(node) && node.declarationList.declarations.some(item => names.has(item.name.getText(source))))
).map(node => node.getText(source)).join('\n');
const compiled = ts.transpileModule(`const styles = {}; const formatRunTotalDuration = () => null;\n${declarations}\nexport { OutcomeLabel };`, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText.replaceAll('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime')));
const { OutcomeLabel } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const render = judges => renderToStaticMarkup(React.createElement(OutcomeLabel, {
  outcome: { status: 'scored', score: null }, judges,
})).replace(/<[^>]*>/g, '');

test('内容质量保留双评委分歧，不生成跨模型平均分', () => {
  const result = render({ deepSeekScore: { contentQuality: 40 }, qwenScore: { contentQuality: 90 } });
  assert.match(result, /DeepSeek 内容质量 40 \/ 100/);
  assert.match(result, /千问 内容质量 90 \/ 100/);
  assert.doesNotMatch(result, /65/);
});

test('零分保留，另一评委缺失时明确显示未提供', () => {
  const result = render({ deepSeekScore: { contentQuality: 0 } });
  assert.match(result, /DeepSeek 内容质量 0 \/ 100/);
  assert.match(result, /千问 内容质量 未提供/);
});

test('空值和非有限分数不会显示成有效分数', () => {
  for (const value of [null, undefined, NaN, Infinity]) {
    const result = render({ deepSeekScore: { contentQuality: value }, qwenScore: { contentQuality: 90 } });
    assert.match(result, /DeepSeek 内容质量 未提供/);
    assert.match(result, /千问 内容质量 90 \/ 100/);
  }
});
