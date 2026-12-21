const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRssSampler } = require('../rss-sampler.cjs');

const samplerFor = read => createRssSampler({ read, resourceLimitBytes: 300 });

test('未采样时明确记录缺失并阻断验收', () => {
  const sampler = samplerFor(() => 100);
  assert.equal(sampler.snapshot().rssPeak, null);
  assert(sampler.failures(200).some(reason => reason.includes('没有有效')));
});

test('读取命令失败不能作为零内存通过', () => {
  const sampler = samplerFor(() => {
    throw new Error('ps 不可用');
  });
  assert.equal(sampler.sample(), false);
  assert.equal(sampler.snapshot().rssPeak, null);
  assert.equal(sampler.snapshot().rssSamples, 0);
  assert(sampler.failures(200).some(reason => reason.includes('ps 不可用')));
});

test('即使已有有效样本，后续采样失败仍阻断验收', () => {
  let count = 0;
  const sampler = samplerFor(() => {
    if (count++) throw new Error('读取失败');
    return 100;
  });
  sampler.sample();
  sampler.sample();
  assert.equal(sampler.snapshot().rssPeak, 100);
  assert(sampler.failures(200).some(reason => reason.includes('读取失败')));
});

test('零、负值、非数及无穷大均不是有效样本', () => {
  for (const value of [0, -1, NaN, Infinity, undefined, '100']) {
    const sampler = samplerFor(() => value);
    assert.equal(sampler.sample(), false);
    assert.equal(sampler.snapshot().rssSamples, 0);
    assert(sampler.failures(200).length > 0);
  }
});

test('正常样本保留峰值和数量，快照不会被调用方修改', () => {
  const values = [100, 180, 120];
  const sampler = samplerFor(() => values.shift());
  for (let index = 0; index < 3; index++) sampler.sample();
  const snapshot = sampler.snapshot();
  snapshot.rssErrors.push('调用方修改');
  assert.deepEqual(sampler.snapshot(), { rssPeak: 180, rssSamples: 3, rssErrors: [], resourceLimit: false });
  assert.deepEqual(sampler.failures(200), []);
});

test('最后一个样本超过预算也不能通过', () => {
  const values = [100, 250];
  const sampler = samplerFor(() => values.shift());
  sampler.sample();
  assert.deepEqual(sampler.failures(200), []);
  sampler.sample();
  assert(sampler.failures(200).some(reason => reason.includes('超过验收预算')));
});

test('达到资源保护时只触发一次停止，并始终判定失败', () => {
  let stops = 0;
  const sampler = createRssSampler({ read: () => 400, resourceLimitBytes: 300, onResourceLimit: () => stops++ });
  sampler.sample();
  sampler.sample();
  assert.equal(stops, 1);
  assert.equal(sampler.snapshot().resourceLimit, true);
  assert(sampler.failures().some(reason => reason.includes('停止保护')));
});

test('停止回调抛错仍保留峰值、保护标记与失败原因', () => {
  const sampler = createRssSampler({
    read: () => 400,
    resourceLimitBytes: 300,
    onResourceLimit: () => {
      throw new Error('停止失败');
    }
  });
  sampler.sample();
  assert.equal(sampler.snapshot().rssPeak, 400);
  assert.equal(sampler.snapshot().resourceLimit, true);
  assert(sampler.failures().some(reason => reason.includes('停止失败')));
});
