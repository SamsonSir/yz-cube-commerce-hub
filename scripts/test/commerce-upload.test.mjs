import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api } from '../../apps/console/src/lib/api.ts';

test('价格表上传遇到 nginx 的 HTML 413 时提示管理员调整上传上限', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>413 Request Entity Too Large</html>', {
    status: 413, headers: { 'Content-Type': 'text/html' },
  }));
  await assert.rejects(api('/cockpit/commerce/products/import', {method: 'POST'}), {
    status: 413, message: '服务器上传上限过小，请管理员按发布说明调整',
  });
});
