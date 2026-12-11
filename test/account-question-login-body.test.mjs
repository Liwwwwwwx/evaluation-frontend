import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProxy, NextRequest } from './helpers/load-proxy.mjs';

const origin = 'http://localhost:6714';
const { POST: login } = loadProxy('app/api/auth/[action]/route');
const { POST: createAccount } = loadProxy('app/api/evaluation/accounts/route');
const { PATCH: changeAccess } = loadProxy('app/api/evaluation/accounts/[id]/access/route');
const { PUT: updateQuestion, DELETE: deleteQuestion } = loadProxy('app/api/question-bank/[action]/route');

for (const [name, handle, params, method, limit, structured] of [
  ['登录', login, { action: 'login' }, 'POST', 8192, true],
  ['创建账号', createAccount, {}, 'POST', 4096, true],
  ['分配权限', changeAccess, { id: 'test' }, 'PATCH', 16 * 1024, true],
  ['修改题目', updateQuestion, { action: 'update' }, 'PUT', 256 * 1024, false],
  ['删除题目', deleteQuestion, { action: 'delete' }, 'DELETE', 256 * 1024, false],
]) {
  const invoke = (stream, extra = {}) => handle(new NextRequest(origin + '/api/test', {
    method, body: stream, duplex: 'half', headers: { host: 'localhost:6714', origin,
      'content-type': 'application/json', ...(name === '登录' ? {} : { cookie: 'evaluation_session=test' }), ...extra },
  }), { params: Promise.resolve(params) });

  test(name + '拒绝声明超限及实际分块超限，停止读取且不转发', async t => {
    const upstream = t.mock.method(globalThis, 'fetch', () => assert.fail('不应转发'));
    for (const declared of [String(limit + 1), null, '1']) {
      let cancelled = false, reads = 0;
      const stream = new ReadableStream({
        pull(controller) { controller.enqueue(new Uint8Array(++reads === 1 ? limit : 1)); },
        cancel() { cancelled = true; },
      }, { highWaterMark: 0 });
      const response = await invoke(stream, declared === null ? {} : { 'content-length': declared });
      assert.equal(response.status, 413);
      const { error } = await response.json();
      assert.equal(structured ? error.code : error, structured ? 'REQUEST_TOO_LARGE' : '请求内容过大');
      assert.equal(reads, declared === String(limit + 1) ? 0 : 2);
      assert.ok(cancelled);
    }
    assert.equal(upstream.mock.callCount(), 0);
  });

  test(name + '允许正好达到字节上限的有效 JSON', async t => {
    const data = { username: '测试', password: 'test-only' };
    const upstream = t.mock.method(globalThis, 'fetch', async (_url, options) => {
      const value = JSON.parse(options.body);
      assert.equal(value.username, data.username);
      assert.equal(value.password, data.password);
      return Response.json({ ok: true });
    });
    const json = JSON.stringify(data);
    const response = await invoke(json + ' '.repeat(limit - Buffer.byteLength(json)));
    assert.equal(response.status, 200);
    assert.equal(upstream.mock.callCount(), 1);
  });

  test(name + '慢正文超时返回 408', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let cancelled = false;
    const pending = invoke(new ReadableStream({ cancel() { cancelled = true; } }));
    // 先让动态路由参数就绪，再推进读取期限。
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(30_000);
    assert.equal((await pending).status, 408);
    assert.ok(cancelled);
  });
}
