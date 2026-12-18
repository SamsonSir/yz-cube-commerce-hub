import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import type { Server } from 'node:http';

// Exercise Node HTTP parsing, Express middleware and Nest routing using a memory-only socket.
export async function request(
  server: Server,
  method: string,
  path: string,
  body?: unknown,
  member = 'admin',
  origin = 'http://127.0.0.1:3100',
) {
  const chunks: Buffer[] = [];
  const socket = Object.assign(
    new Duplex({
      read() {},
      write(chunk, _, cb) {
        chunks.push(Buffer.from(chunk));
        cb();
      },
    }),
    { localPort: 4100 },
  );
  const closed = once(socket, 'finish');
  server.emit('connection', socket);
  const payload = body === undefined ? '' : JSON.stringify(body);
  const entityHeaders =
    body === undefined
      ? ''
      : 'Content-Type: application/json\r\nContent-Length: ' + Buffer.byteLength(payload) + '\r\n';
  socket.push(
    Buffer.from(
      method +
        ' /api/v1/cockpit/commerce' +
        path +
        ' HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nOrigin: ' +
        origin +
        '\r\nConnection: close\r\n' +
        'X-Cockpit-Member: ' +
        member +
        '\r\n' +
        entityHeaders +
        '\r\n' +
        payload,
    ),
  );
  await closed;
  const response = Buffer.concat(chunks);
  const boundary = response.indexOf('\r\n\r\n');
  const head = response.subarray(0, boundary).toString();
  const raw = response.subarray(boundary + 4);
  const data = /Content-Type: image\/jpeg/i.test(head) ? raw : JSON.parse(raw.toString());
  return { status: Number(head.split(' ')[1]), data };
}

// Both gateways have a global error filter. The upload client needs the same typed
// prerequisite response from the offline and the standalone production route.
export async function checkBrowserPhotos(server: Server, shop: string) {
  const folder = 'YZD888（浏览器相机）';
  const original = await sharp({ create: { width: 240, height: 120, channels: 3, background: 'green' } }).png().toBuffer();
  const hash = createHash('sha256').update(original).digest('hex');
  const small = await sharp(original).resize(120, 60).webp().toBuffer();
  const asset = { path: folder + '/相机.png', hash, size: original.length, thumbnail: 'data:image/webp;base64,' + small.toString('base64') };
  const scanned = await request(server, 'POST', '/products/browser-scan', { folder, files: [asset] });
  assert.equal(scanned.status, 201, JSON.stringify(scanned.data));
  const id = scanned.data.products[0].id;
  const image = () => request(server, 'GET', '/images/' + hash);
  assert.equal((await sharp((await image()).data).metadata()).width, 120);
  const picked = await request(server,'POST','/products/' + id + '/asset-use',{
    version:scanned.data.products[0].version,hash,kind:'single',
  });
  assert.equal(picked.status,201,JSON.stringify(picked.data));
  const white = () => request(server, 'POST', '/products/' + id + '/white');
  const missing = await white();
  assert.equal(missing.status, 428);
  assert.deepEqual(missing.data.assets, [{ hash, path: asset.path, source: 'browser' }]);
  assert.equal(missing.data.shop, shop);
  assert.equal(missing.data.code, 'BROWSER_ORIGINAL_REQUIRED');
  const body = { data: original.toString('base64'), hash };
  assert.equal((await request(server, 'POST', '/products/browser-original', { ...body, shop: 'other-shop' })).status, 403);
  assert.equal((await request(server, 'POST', '/products/browser-original', body)).status, 201);
  assert.equal((await sharp((await image()).data).metadata()).width, 240);
  assert.equal((await white()).status, 201);
}
