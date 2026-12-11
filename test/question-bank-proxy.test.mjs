import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProxy, NextRequest } from './helpers/load-proxy.mjs';

const { GET } = loadProxy('app/api/question-bank/[action]/route');

test('题库代理转发测试集列表与筛选参数', async t => {
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: new URL(url), cookie: options.headers.get('cookie') });
    return new Response(JSON.stringify({ items: [] }), { headers: { 'Content-Type': 'application/json' } });
  };
  const request = path => new NextRequest(`http://localhost:6714${path}`, { headers: { Cookie: 'evaluation_session=test-session' } });
  const params = action => ({ params: Promise.resolve({ action }) });

  assert.equal((await GET(request('/api/question-bank/test-sets'), params('test-sets'))).status, 200);
  assert.equal(requests[0].url.pathname, '/api/question-bank/test-sets');
  assert.equal(requests[0].cookie, 'evaluation_session=test-session');

  const query = new URLSearchParams({ testSet: '材料研发测试案例集', source: 'fixed', ignored: 'value' });
  assert.equal((await GET(request(`/api/question-bank/questions?${query}`), params('questions'))).status, 200);
  assert.equal(requests[1].url.searchParams.get('testSet'), '材料研发测试案例集');
  assert.equal(requests[1].url.searchParams.get('source'), 'fixed');
  assert.equal(requests[1].url.searchParams.has('ignored'), false);
  await GET(request('/api/question-bank/questions?catalog=all&categories=1&category=:advanced_research&search=abc&offset=20'), params('questions'));
  assert.equal(requests[2].url.searchParams.get('catalog'), 'all');
  assert.equal(requests[2].url.searchParams.get('categories'), '1');
  assert.equal(requests[2].url.searchParams.get('category'), ':advanced_research');
  assert.equal(requests[2].url.searchParams.get('search'), 'abc');
  assert.equal(requests[2].url.searchParams.get('offset'), '20');
});
