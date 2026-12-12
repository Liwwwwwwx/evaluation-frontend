import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importSource } from './load-source.mjs';

const {
  capsOf, effectiveConcurrency, normalizeConfig, schemePermissions, schemeServices,
  schemeSummary, totalOf, withConcurrency,
} = await importSource('../src/lib/batch-scheme.ts');
const { changeScheme, fetchSchemeCatalog, launchBatch, saveScheme } = await importSource('../src/lib/batch-api.ts');

test('批次配置保留旧题池数量，排除停用服务，自定义服务计入计划', () => {
  const legacy = { services: { literature: { aviation: 2, synthesis: 3 }, synthesis: 7, alloy: 5, 'new-material': 2, 'custom-mine': 4 } };
  const config = normalizeConfig(legacy, { services: { 'mission-material': 1 } });
  assert.deepEqual(config.services, { 'mission-material': 0, literature: 5, 'new-material': 0, 'custom-mine': 4 });
  assert.equal(totalOf(config), 9);
  assert.deepEqual(schemeServices(config).sort(), ['custom-mine', 'literature']);
  assert.equal(legacy.services.alloy, 5);
});

test('仅制备专项也计一个服务，配比题和材料题共用时只扣减出题数', () => {
  const single = { services: {}, rsiManufacturingCount: 2 };
  assert.deepEqual(schemeServices(single), ['alpha-combined-rsi']);
  assert.equal(schemeSummary(single).generated, 2);
  const config = { services: { 'alpha-rsi': 3, 'alpha-combined-rsi': 2, 'new-material': 1, 'new-material-rsi': 4 }, includeNewMaterial: true, rsiManufacturingCount: 5 };
  const summary = schemeSummary(config);
  assert.equal(summary.total, 15);
  assert.equal(summary.generated, 12);
  assert.equal(summary.commonCount, 2);
  assert.equal(summary.commonMaterialCount, 1);
  assert.equal(summary.valid, true);
});

test('缺失、非整数、负数、单服务和总量超限都禁止保存与发起', () => {
  for (const value of ['', 0, -1, 1.5, 101]) {
    assert.equal(schemeSummary({ services: { literature: value } }).valid, false, String(value));
  }
  const services = { 'alpha-rsi': 100, 'alpha-combined-rsi': 99, literature: 100, 'mission-material': 100 };
  assert.equal(schemeSummary({ services, rsiManufacturingCount: 1 }).valid, true);
  assert.equal(schemeSummary({ services, rsiManufacturingCount: 2 }).overServiceLimit, true);
  assert.equal(schemeSummary({ services: { ...services, 'custom-extra': 2 } }).valid, false);
  assert.equal(schemeSummary({ services, concurrency: { literature: '' } }).valid, false);
});

test('列表明细与编辑表单按同一并发上限显示，不修改历史配置', () => {
  const caps = capsOf({ concurrencyCaps: { literature: 2 } });
  const item = { services: { literature: 3, 'literature-aircraft': 4 }, concurrency: { literature: 5 } };
  const editable = withConcurrency(item, caps);
  assert.equal(effectiveConcurrency(item, caps, 'literature'), 2);
  assert.deepEqual(editable.concurrency, { literature: 2, 'literature-aircraft': 1 });
  assert.equal(item.concurrency.literature, 5);
});

test('管理员仅能指定他人的方案为夜间配置，夜间配置所有者也不能直接删除', () => {
  const admin = { userId: 'a', canManage: true, canSetNightly: true, canRun: true };
  const other = { createdBy: 'b', isNightly: false };
  assert.deepEqual(schemePermissions(other, admin), { own: false, edit: false, launch: false, setNightly: true, remove: false });
  const own = { createdBy: 'a', isNightly: true };
  assert.deepEqual(schemePermissions(own, admin), { own: true, edit: true, launch: true, setNightly: false, remove: false });
  assert.equal(schemePermissions({ ...own, isNightly: false }, admin).remove, true);
});

test('读取配置校验版本，并把取消信号传给请求', async t => {
  const { signal } = new AbortController();
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/evaluation/unified/batch-schemes');
    assert.equal(init.signal, signal);
    return Response.json({ items: [] });
  });
  await assert.rejects(fetchSchemeCatalog(signal), /后端版本/);
});

test('保存直接使用写入响应，切换夜间方案只提交版本与标识', async t => {
  const item = { id: 'scheme', version: 3, name: '晚间', isNightly: false, config: { services: { literature: 1 } } };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.method, 'POST');
    assert.ok(init.headers['Idempotency-Key']);
    calls.push(JSON.parse(init.body));
    return Response.json({ item });
  });
  assert.deepEqual(await saveScheme(item), item);
  await changeScheme('setNightly', item);
  assert.deepEqual(calls, [item, { action: 'setNightly', id: 'scheme', version: 3 }]);
});

test('手动批次重试沿用请求编号和原始方案，服务端错误保留状态码', async t => {
  const payload = { config: { services: { literature: 2 } }, schemeId: 's1', schemeVersion: 3 };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/evaluation/unified/batch-schemes/run');
    assert.equal(init.headers['Idempotency-Key'], 'fixed-request');
    calls.push(JSON.parse(init.body));
    if (calls.length === 1) return Response.json({ error: { message: '稍后再试' } }, { status: 503 });
    return Response.json({ batchId: 'b1', reused: true }, { status: 202 });
  });
  const pending = { ...payload, key: 'fixed-request', schemeName: '原配置名称' };
  await assert.rejects(launchBatch(pending), { status: 503, message: '稍后再试' });
  assert.equal(await launchBatch(pending), 'b1');
  assert.deepEqual(calls, [payload, payload]);
});
