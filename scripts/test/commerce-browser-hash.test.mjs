import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileHash } from '../../apps/console/src/app/cockpit/commerce-ui/browser-folder-hash.ts';

test('浏览器目录图片和分块视频的 SHA-256 与服务端一致', async () => {
  const threshold = 6 * 1024 * 1024;
  const data = Buffer.alloc(threshold + 64);
  for (let i = 0; i < data.length; i++) data[i] = (i * 3 + Math.floor(i / 256)) & 255;
  for (const size of [0, threshold - 1, threshold, threshold + 1, threshold + 55, threshold + 56, threshold + 63, threshold + 64]) {
    const input = data.subarray(0, size);
    const expected = createHash('sha256').update(input).digest('hex');
    assert.equal(await fileHash(new Blob([input])), expected, '字节数 ' + size);
  }
});
