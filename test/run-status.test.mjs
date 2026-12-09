import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source = fs.readFileSync(new URL('../src/lib/run-status.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { formatRunTotalDuration, formatRunElapsed, isTerminalRun, isUncertainRun, runStatusLabel } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
test('已结束、失败和取消的运行允许开始下一次测评，未知或进行中的运行不允许', () => {
  for (const status of ['done', 'error', 'cancelled']) assert.equal(isTerminalRun(status), true);
  for (const status of ['queued', 'running', 'scoring', '', undefined, 'unknown']) assert.equal(isTerminalRun(status), false);
});
test('只有排队、运行和评分中的进程外快照显示状态待确认', () => {
  for (const status of ['queued', 'running', 'scoring']) { assert.equal(isUncertainRun(status, 'snapshot_only'), true); assert.equal(runStatusLabel(status, 'snapshot_only'), '状态待确认'); }
  assert.equal(runStatusLabel('running'), '运行中');
  assert.equal(runStatusLabel('done', 'snapshot_only'), '已结束');
  assert.equal(runStatusLabel('error', 'snapshot_only'), '失败');
});

test('总耗时用同一运行的起止时间，未结束或无效时不补时间', () => {
  const startedAt = '2026-12-02T09:00:00+08:00';
  const format = finishedAt => formatRunTotalDuration({ startedAt, finishedAt });
  assert.equal(format('2026-12-02T01:02:18Z'), '2 分 18 秒');
  assert.equal(format('2026-12-02T02:00:03Z'), '1 小时 3 秒');
  assert.equal(format('2026-12-02T01:00:00.250Z'), '不到 1 秒');
  assert.equal(format('2026-12-02T00:59:59Z'), null);
  assert.equal(format('bad date'), null);
  assert.equal(format(null), null);
});

test('进行中的运行按开始时间持续计算，非法时间不显示', () => {
  const startedAt = '2026-12-02T09:00:00+08:00';
  assert.equal(formatRunElapsed(startedAt, Date.parse('2026-12-02T01:02:18Z')), '2 分 18 秒');
  assert.equal(formatRunElapsed(startedAt, Date.parse('2026-12-02T02:00:03Z')), '1 小时 3 秒');
  assert.equal(formatRunElapsed(startedAt, Date.parse('2026-12-02T01:00:00.250Z')), '不到 1 秒');
  assert.equal(formatRunElapsed(startedAt, Date.parse('2026-12-02T00:59:59Z')), '不到 1 秒');
  assert.equal(formatRunElapsed('bad date', Date.now()), null);
  assert.equal(formatRunElapsed(null, Date.now()), null);
});
