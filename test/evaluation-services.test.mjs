import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const compiled = ts.transpileModule(fs.readFileSync(new URL('../src/lib/evaluation-services.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { availableEvaluationServices, preferredEvaluationService, isEvaluationService } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('主服务可用时优先选择Mission，保留已选择的可用服务', () => {
  const services = availableEvaluationServices([{ key: 'mission-material', enabled: true }, { key: 'literature', enabled: true }]);
  assert.equal(preferredEvaluationService(services, 'mission-material'), 'mission-material');
  assert.equal(preferredEvaluationService(services, 'unknown'), 'mission-material');
  assert.equal(preferredEvaluationService(services, 'literature'), 'literature');
});

test('Mission无配置或写权限时不误启用，其他可用服务和全禁用状态可区分', () => {
  const services = availableEvaluationServices([{ key: 'mission-material', enabled: false }, { key: 'literature', enabled: true }]);
  assert.equal(services.find(item => item.key === 'mission-material').enabled, false);
  assert.equal(preferredEvaluationService(services, 'mission-material'), 'literature');
  for (const input of [null, {}, [], [{ key: 'mission-material', enabled: 'true' }], [null]]) {
    const unavailable = availableEvaluationServices(input);
    assert.equal(unavailable.some(item => item.enabled), false);
    assert.equal(preferredEvaluationService(unavailable, 'mission-material'), 'mission-material');
  }
});

test('1110进入新建入口，未知服务仍被忽略', () => {
  const services = availableEvaluationServices([{ key: 'alpha-rsi', enabled: true }, { key: 'unregistered', enabled: true }]);
  assert.equal(services.some(item => item.key === 'unregistered'), false);
  assert.equal(services.find(item => item.key === 'alpha-rsi')?.enabled, true);
  assert.equal(services.some(item => item.enabled), true);
  assert.equal(isEvaluationService('alpha-rsi'), true);
  assert.equal(isEvaluationService('mission-material'), true);
});

test('两个 RSI 独立可用，新材料按后端开关生效，退役服务不可选择', () => {
  const services = availableEvaluationServices(['alpha-rsi', 'alpha-combined-rsi', 'alloy', 'synthesis', 'new-material'].map(key => ({ key, enabled: true })));
  assert.equal(services.find(item => item.key === 'alpha-rsi')?.label, '材料配比 RSI');
  assert.equal(services.find(item => item.key === 'alpha-combined-rsi')?.enabled, true);
  assert.equal(services.find(item => item.key === 'new-material')?.enabled, true);
  assert.equal(availableEvaluationServices([{ key: 'new-material', enabled: false }]).find(item => item.key === 'new-material')?.enabled, false);
  assert.equal(services.some(item => ['alloy', 'synthesis'].includes(item.key)), false);
});

test('新旧两个新材料服务分别读取启用状态', () => {
  const services = availableEvaluationServices([{ key: 'new-material', enabled: false }, { key: 'new-material-rsi', enabled: true }]);
  assert.equal(services.find(item => item.key === 'new-material')?.enabled, false);
  assert.deepEqual(services.find(item => item.key === 'new-material-rsi'), { key: 'new-material-rsi', label: '新材料 RSI', enabled: true });
});

test('Physics MoE 可作为新建测评服务直接提问', () => {
  const services = availableEvaluationServices([{ key: 'physics-moe', enabled: true }, { key: 'mission-material', enabled: true }]);
  assert.deepEqual(services.find(item => item.key === 'physics-moe'), { key: 'physics-moe', label: 'Physics MoE', enabled: true });
  assert.equal(isEvaluationService('physics-moe'), true);
  assert.equal(availableEvaluationServices([{ key: 'physics-moe', enabled: false }]).find(item => item.key === 'physics-moe')?.enabled, false);
});

test('新建测评使用配置中的名称、开关与自定义服务，不再补回已删除服务', () => {
  const items = [{ key: 'mission-material', enabled: false, label: '科研协作' }, { key: 'custom-example', enabled: true, label: '应用研究' }];
  assert.deepEqual(availableEvaluationServices(items), items);
  assert.equal(isEvaluationService('custom-example'), true);
  assert.equal(preferredEvaluationService(availableEvaluationServices(items), 'literature'), 'custom-example');
});
