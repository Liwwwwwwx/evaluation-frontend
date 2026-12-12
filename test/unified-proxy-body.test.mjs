import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProxy, NextRequest } from './helpers/load-proxy.mjs';

const { proxyUnified } = loadProxy('lib/unified-evaluation-proxy');

const path = '/api/evaluation/unified/runs';
const request = (body, headers = {}, signal) => new NextRequest(`http://localhost:6714${path}`, {
  method: 'POST', headers: { authorization: 'Bearer fake-token', 'content-type': 'application/json', ...headers },
  body, signal, duplex: 'half',
});
function trackFetch(t, status = 200) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    calls.push(options);
    return new Response('{}', { status, headers: { 'Content-Type': 'application/json' } });
  });
  return calls;
}
function chunkStream(chunks) {
  const state = { reads: 0, cancelled: false };
  const stream = new ReadableStream({
    pull(controller) {
      const chunk = chunks[state.reads++];
      if (chunk === undefined) controller.close();
      else controller.enqueue(chunk);
    },
    cancel() { state.cancelled = true; },
  }, { highWaterMark: 0 });
  return { stream, state };
}

test('声明超限的正文直接拒绝，不读取正文也不请求后端', async t => {
  const calls = trackFetch(t);
  const { stream, state } = chunkStream([new Uint8Array(33)]);
  const response = await proxyUnified(request(stream, { 'content-length': '33' }), path, { maxBodyBytes: 32 });
  assert.equal(response.status, 413);
  assert.deepEqual(state, { reads: 0, cancelled: true });
  assert.equal(calls.length, 0);
});

for (const headers of [{}, { 'content-length': '1' }]) {
  test(`分块正文按实际字节限制并停止读取：${JSON.stringify(headers)}`, async t => {
    const calls = trackFetch(t);
    const { stream, state } = chunkStream([new Uint8Array(20), new Uint8Array(20), new Uint8Array(20)]);
    assert.equal((await proxyUnified(request(stream, headers), path, { maxBodyBytes: 32 })).status, 413);
    assert.deepEqual(state, { reads: 2, cancelled: true });
    assert.equal(calls.length, 0);
  });
}

test('边界大小的中文正文跨分块完整转发，最终鉴权仍由后端执行', async t => {
  const calls = trackFetch(t, 401);
  const text = JSON.stringify({ question: '头盔测评😀' });
  const bytes = Buffer.from(text);
  const { stream } = chunkStream([bytes.subarray(0, 15), bytes.subarray(15, 18), bytes.subarray(18)]);
  assert.equal((await proxyUnified(request(stream), path, { maxBodyBytes: bytes.length })).status, 401);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, text);
  assert.equal(calls[0].headers.get('authorization'), 'Bearer fake-token');
});

test('保持各路由自定义大小上限，默认上限仍生效', async t => {
  const calls = trackFetch(t);
  const text = JSON.stringify({ question: '中'.repeat(6000) });
  assert.equal((await proxyUnified(request(text), path)).status, 413);
  assert.equal((await proxyUnified(request(text), path, { maxBodyBytes: 32 * 1024 })).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, text);
});

test('大量单字节分块仍完整转发中文正文', async t => {
  const calls = trackFetch(t);
  const text = JSON.stringify({ question: '头盔'.repeat(400) });
  const bytes = Buffer.from(text);
  const { stream } = chunkStream(Array.from(bytes, value => Uint8Array.of(value)));
  assert.equal((await proxyUnified(request(stream), path, { maxBodyBytes: bytes.length })).status, 200);
  assert.equal(calls[0].body, text);
});

test('正文流异常返回明确的 400，不转发后端', async t => {
  const calls = trackFetch(t);
  const stream = new ReadableStream({ pull(controller) { controller.error(new Error('private stream error')); } });
  const response = await proxyUnified(request(stream), path);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: '请求正文读取失败' });
  assert.equal(calls.length, 0);
});

test('慢正文超过 30 秒返回 408 并取消读取', async t => {
  const calls = trackFetch(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let cancelled = false;
  const stream = new ReadableStream({ cancel() { cancelled = true; } }, { highWaterMark: 0 });
  const pending = proxyUnified(request(stream), path);
  t.mock.timers.tick(30_000);
  const response = await pending;
  assert.equal(response.status, 408);
  assert.equal(cancelled, true);
  assert.equal(calls.length, 0);
});

test('客户端断开时取消正文读取，不转发后端', async t => {
  const calls = trackFetch(t);
  let cancelled = false;
  const controller = new AbortController();
  const stream = new ReadableStream({ cancel() { cancelled = true; } }, { highWaterMark: 0 });
  const pending = proxyUnified(request(stream, {}, controller.signal), path);
  controller.abort();
  assert.equal((await pending).status, 400);
  assert.equal(cancelled, true);
  assert.equal(calls.length, 0);
});

test('运行操作保留原有方法、路径和错误结构，复核大正文只在 AI 复核放行', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([options.method, url.pathname]);
    return Response.json({ ok: true });
  });
  const runId = '11111111-1111-4111-8111-111111111111';
  const params = Promise.resolve({ runId });
  const large = JSON.stringify({ note: 'a'.repeat(17000) });
  for (const action of ['answer-comparison', 'conversation-score', 'end', 'reply', 'review', 'review-ai', 'score', 'turns']) {
    const route = loadProxy(`app${path}/[runId]/${action}/route`);
    const both = ['answer-comparison', 'turns'].includes(action);
    assert.deepEqual(Object.keys(route).sort(), both ? ['GET', 'POST'] : ['POST']);
    const before = calls.length;
    const invalid = await route.POST(request('{}'), { params: Promise.resolve({ runId: 'bad' }) });
    assert.equal(invalid.status, 400);
    const message = '运行 ID 不正确';
    assert.deepEqual(await invalid.json(), action.startsWith('review') ? { ok: false, error: { code: 'INVALID_RUN', message } } : { error: message });
    assert.equal(calls.length, before);
    const result = await route.POST(request(action === 'review-ai' ? large : '{}'), { params });
    assert.equal(result.status, 200);
    assert.deepEqual(calls.at(-1), ['POST', `${path}/${runId}/${action}`]);
    if (action === 'review') assert.equal((await route.POST(request(large), { params })).status, 413);
    if (both) {
      const get = new NextRequest('http://localhost:6714', { headers: { authorization: 'Bearer fixture' } });
      assert.equal((await route.GET(get, { params })).status, 200);
      assert.deepEqual(calls.at(-1), ['GET', `${path}/${runId}/${action}`]);
    }
  }
});
