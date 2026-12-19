const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Resolver } = require('node:dns/promises');
const https = require('node:https');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const { setImmediate: settle } = require('node:timers/promises');

// 使用 Node 运行真实的 ListTable、Stage 和 VRender 图片加载器，避免 Electron 的浏览器环境。
require('ts-node').register({ project: require.resolve('../../tsconfig.json') });
require('typescript-transform-paths').register();
global.__VERSION__ = 'test';
global.__DEV__ = true;
const { ListTable } = require('../../src/index');

const host = 'images.example.test';
const ipv4 = '93.184.216.34';
const ipv6 = '2606:4700:4700::1111';
const url = 'https://' + host + '/avatar.png';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

// 只替代绘制操作，保留单元格创建、资源状态和 Stage 生命周期。
function createCanvas(width, height, frames) {
  // 仅记录被导出的画布实际绘制过的图片，排除其他画布的绘制。
  const images = [];
  const canvas = {
    width,
    height,
    getContext: () => context,
    toBuffer() {
      frames.push(images.slice());
      return Buffer.alloc(0);
    }
  };
  const context = new Proxy(
    { canvas, measureText: () => ({ width: 10 }), drawImage: image => images.push(image) },
    { get: (target, key) => (key in target ? target[key] : () => {}) }
  );
  return canvas;
}

// 记录解码器的原始入参，直接传递 URL 即使能“解码”也必须使测试失败。
function imageCell(t, value, remoteImages) {
  const decoded = [];
  const frames = [];
  const table = new ListTable({
    mode: 'node',
    modeParams: {
      createCanvas: (width, height) => createCanvas(width, height, frames),
      remoteImages,
      async loadImage(input) {
        decoded.push(input);
        return { width: 1, height: 1 };
      }
    },
    canvasWidth: 180,
    canvasHeight: 120,
    showHeader: false,
    columns: [{ field: 'avatar', cellType: 'image', width: 96 }],
    records: [{ avatar: value }]
  });
  t.after(() => table.release());
  const image = table.scenegraph.getCell(0, 0).getChildByName('image');
  assert.equal(image.attribute.image, value);
  return { decoded, resource: image.resources.get(value), table, frames };
}

test('Node image cells deny remote URLs by default before DNS or decoding', async t => {
  const network = mockNetwork(t);
  const { resource, decoded } = imageCell(t, url);
  await settle();
  assert.deepEqual(decoded, []);
  assert.equal(resource.state, 'fail');
  assert.deepEqual(network.queries, []);
  assert.deepEqual(network.requests, []);
});

// 仅替换解析和传输边界，测试不访问真实域名或内网。
function mockNetwork(t, { v4 = [ipv4], v6 = [], respond = response } = {}) {
  const queries = [];
  const requests = [];
  for (const [method, answer] of [
    ['resolve4', v4],
    ['resolve6', v6]
  ]) {
    t.mock.method(Resolver.prototype, method, async name => {
      queries.push([method, name]);
      return answer;
    });
  }
  t.mock.method(https, 'request', (options, callback) => {
    requests.push(options);
    const request = new EventEmitter();
    request.end = () => callback(respond());
    return request;
  });
  return { queries, requests };
}

// 模拟 IncomingMessage，允许分块、缺失长度和提前断流。
function response({ status = 200, headers = {}, chunks = [png], complete = true } = {}) {
  const body = chunks === null ? new Readable({ read() {} }) : Readable.from(chunks);
  body.statusCode = status;
  body.headers = { 'content-type': 'image/png', ...headers };
  body.rawHeaders = Object.entries(body.headers).flat();
  body.complete = complete;
  return body;
}

// 走公开的 Node 子入口，保持浏览器构建不依赖 Node 网络模块。
function allowedSource() {
  const { createHttpsImageSource } = require('@visactor/vrender-kits/node/image-source');
  return createHttpsImageSource({ hosts: [host] });
}

for (const input of [
  '/tmp/avatar.png',
  'file:///tmp/avatar.png',
  'http://' + host + '/avatar.png',
  'https://other.' + host + '/avatar.png',
  'https://user:password@' + host + '/avatar.png',
  'https://' + host + ':8443/avatar.png',
  'https://127.0.0.1/avatar.png',
  'data:image/svg+xml;base64,PHN2Zy8+',
  'data:image/png;base64,AAAA'
]) {
  test('rejects before DNS or decode: ' + input, async t => {
    const network = mockNetwork(t);
    const { decoded, resource } = imageCell(t, input, allowedSource());
    await settle();
    assert.equal(resource.state, 'fail');
    assert.deepEqual(decoded, []);
    assert.deepEqual(network.queries, []);
    assert.deepEqual(network.requests, []);
  });
}

const bothQueries = [
  ['resolve4', host],
  ['resolve6', host]
];
for (const address of [
  '10.1.2.3',
  '127.0.0.1',
  '169.254.169.254',
  '224.0.0.1',
  '192.0.2.1',
  '240.0.0.1',
  '::1',
  'fd00::1',
  'fe80::1',
  'ff02::1',
  '2001:db8::1',
  '::ffff:93.184.216.34'
]) {
  test('denies the entire mixed DNS answer containing ' + address, async t => {
    const answer = address.includes(':') ? { v6: [ipv6, address] } : { v4: [ipv4, address], v6: [ipv6] };
    const { queries, requests } = mockNetwork(t, answer);
    const { decoded, resource } = imageCell(t, url, allowedSource());
    await settle();
    assert.equal(resource.state, 'fail');
    assert.deepEqual(queries, bothQueries);
    assert.deepEqual(requests, []);
    assert.deepEqual(decoded, []);
  });
}

for (const family of [4, 6]) {
  test('pins a validated IPv' + family + ' address and only decodes verified bytes', async t => {
    const { queries, requests } = mockNetwork(t, {
      v4: family === 4 ? [ipv4] : [],
      v6: [ipv6],
      respond: () => response({ chunks: [png.subarray(0, 10), png.subarray(10)] })
    });
    const { decoded, resource } = imageCell(t, url + '?v=1#fragment', allowedSource());
    await settle();
    assert.equal(resource.state, 'success');
    assert.deepEqual(queries, bothQueries);
    assert.equal(requests.length, 1);
    const [options] = requests;
    assert.equal(options.hostname, family === 4 ? ipv4 : ipv6);
    assert.equal(options.family, family);
    assert.equal(options.port, 443);
    assert.equal(options.method, 'GET');
    assert.equal(options.path, '/avatar.png?v=1');
    assert.equal(options.headers.Host, host);
    assert.equal(options.servername, host);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.agent, false);
    assert.equal(options.autoSelectFamily, false);
    assert.deepEqual(decoded, [png]);
    assert.ok(Buffer.isBuffer(decoded[0]));
  });
}

test('a synchronous export does not wait for a pending HTTPS image', async t => {
  const stream = response({ chunks: null });
  mockNetwork(t, { respond: () => stream });
  const { table, resource, frames } = imageCell(t, url, allowedSource());
  await settle();
  assert.equal(resource.state, 'loading');
  table.getImageBuffer();
  assert.deepEqual(frames, [[]]);

  stream.push(png);
  stream.push(null);
  await settle();
  assert.equal(resource.state, 'success');
  table.getImageBuffer();
  assert.ok(frames[1].includes(resource.data));
});

test('a preloaded image is drawn on the first export without a second fetch or decode', async t => {
  const { requests } = mockNetwork(t);
  const bytes = await allowedSource().read(url, new AbortController().signal);
  assert.deepEqual(bytes, png);
  const avatar = { width: 1, height: 1 };
  const { table, decoded, frames } = imageCell(t, avatar);
  table.getImageBuffer();
  assert.ok(frames[0].includes(avatar));
  assert.equal(requests.length, 1);
  assert.deepEqual(decoded, []);
});

const limit = 5 * 1024 * 1024;
for (const [name, options] of [
  ['redirect', { status: 302, headers: { location: url + '?next' } }],
  ['non-image MIME', { headers: { 'content-type': 'text/html' } }],
  ['mismatched JPEG', { headers: { 'content-type': 'image/jpeg' } }],
  ['invalid PNG', { chunks: [Buffer.from('not an image')] }],
  ['encoded response', { headers: { 'content-encoding': 'gzip' } }],
  ['oversized header', { headers: { 'content-length': String(limit + 1) } }],
  ['oversized stream', { chunks: [png, Buffer.alloc(limit)] }],
  ['truncated stream', { complete: false }],
  ['incorrect length', { headers: { 'content-length': String(png.length + 1) } }]
]) {
  test('does not follow or decode a ' + name + ' response', async t => {
    const { queries, requests } = mockNetwork(t, { respond: () => response(options) });
    const { decoded, resource } = imageCell(t, url, allowedSource());
    await settle();
    assert.equal(resource.state, 'fail');
    assert.equal(requests.length, 1);
    assert.deepEqual(queries, bothQueries);
    assert.deepEqual(decoded, []);
  });
}

test('a valid inline PNG needs no network or allowlist', async t => {
  const network = mockNetwork(t);
  const { decoded, resource } = imageCell(t, 'data:image/png;base64,' + png.toString('base64'));
  await settle();
  assert.equal(resource.state, 'success');
  assert.deepEqual(decoded, [png]);
  assert.deepEqual(network.queries, []);
  assert.deepEqual(network.requests, []);
});

test('separate tables cannot share authorization or decoded resources', async t => {
  const network = mockNetwork(t);
  const allowed = imageCell(t, url, allowedSource());
  await settle();
  const denied = imageCell(t, url);
  await settle();
  assert.equal(allowed.resource.state, 'success');
  assert.equal(denied.resource.state, 'fail');
  assert.deepEqual(allowed.decoded, [png]);
  assert.deepEqual(denied.decoded, []);
  assert.equal(network.requests.length, 1);
});

test('an empty DNS answer cannot start a download', async t => {
  const { queries, requests } = mockNetwork(t, { v4: [], v6: [] });
  const { resource, decoded } = imageCell(t, url, allowedSource());
  await settle();
  assert.equal(resource.state, 'fail');
  assert.deepEqual(queries, bothQueries);
  assert.deepEqual(requests, []);
  assert.deepEqual(decoded, []);
});

test('an AAAA lookup error cannot be ignored even with a public A record', async t => {
  const { requests } = mockNetwork(t, {
    v6: Promise.reject(Object.assign(new Error('DNS failure'), { code: 'ESERVFAIL' }))
  });
  const { resource, decoded } = imageCell(t, url, allowedSource());
  await settle();
  assert.equal(resource.state, 'fail');
  assert.deepEqual(requests, []);
  assert.deepEqual(decoded, []);
});

test('the five-second deadline includes DNS and rejects a late public answer', async t => {
  const pending = Promise.withResolvers();
  const { queries, requests } = mockNetwork(t, { v6: pending.promise });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { resource, decoded } = imageCell(t, url, allowedSource());
  await settle();
  assert.deepEqual(queries, bothQueries);
  assert.equal(resource.state, 'loading');
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(resource.state, 'fail');
  pending.resolve([ipv6]);
  await settle();
  assert.deepEqual(requests, []);
  assert.deepEqual(decoded, []);
});

test('releasing a table cancels an active download before late bytes can be decoded', async t => {
  const stream = response({ chunks: null });
  const { requests } = mockNetwork(t, { respond: () => stream });
  const { table, decoded } = imageCell(t, url, allowedSource());
  await settle();
  assert.equal(requests.length, 1);
  const { signal } = requests[0];
  assert.equal(signal.aborted, false);
  table.release();
  assert.equal(signal.aborted, true);
  stream.push(png);
  stream.push(null);
  await settle();
  assert.deepEqual(decoded, []);
});

test('even a custom source returning a URL cannot pass it to the decoder', async t => {
  const { resource, decoded } = imageCell(t, url, { key: value => value, read: async value => value });
  await settle();
  assert.equal(resource.state, 'fail');
  assert.deepEqual(decoded, []);
});
