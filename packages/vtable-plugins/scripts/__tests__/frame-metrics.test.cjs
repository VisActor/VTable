const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateFrameMetrics } = require('../frame-metrics.cjs');

const firstFrame = { start: 0, end: 1000 };
const metricsFor = (start, end) => calculateFrameMetrics([firstFrame, { start, end }]);

test('已捕获的 50ms 加浮点误差不算慢帧，FPS和P95保留原始差值', () => {
  const start = 4095.6,
    end = 4145.6;
  const duration = end - start;
  assert.equal(duration, 50.000000000000455);
  const metrics = metricsFor(start, end);
  assert.equal(metrics.slowFrameRatio, 0);
  assert.deepEqual(metrics.slowFrameSamples, []);
  assert.equal(metrics.frameP95, duration);
  assert.equal(metrics.averageRafFps, 1000 / duration);
  assert.deepEqual(metrics.frameSamples, [{ start, end }]);
});

test('精确50ms不计慢帧，真实50.0001ms和50.1ms仍严格计入', () => {
  for (const start of [0, 1000, 4095.6, 1e6, 1e9]) {
    assert.equal(metricsFor(start, start + 50).slowFrameRatio, 0, '精确边界不应因时间戳尺度误计');
    for (const duration of [50.0001, 50.1, 66.7]) {
      const metrics = metricsFor(start, start + duration);
      assert.equal(metrics.slowFrameRatio, 1, '真实超时不应被舍入误差容差吞掉');
      const slow = metrics.slowFrameSamples[0];
      assert.equal(slow.start, start);
      assert.equal(slow.end, start + duration);
      assert.equal(slow.duration, start + duration - start);
      assert(slow.duration - 50 > slow.subtractionError);
    }
  }
});

test('跨不同时间戳尺度的相减舍入误差只按机器精度处理', () => {
  for (const [start, end] of [
    [4095.6, 4145.6],
    [1048575.6, 1048625.6],
    [1e9 + 0.6, 1e9 + 50.6]
  ]) {
    const metrics = metricsFor(start, end);
    assert.equal(metrics.slowFrameRatio, 0);
    assert.equal(metrics.frameP95, end - start);
  }
});

test('首帧排除、帧数、FPS均值、P95索引和慢帧分母沿用原口径', () => {
  const raw = [
    firstFrame,
    { start: 1000, end: 1010 },
    { start: 1010, end: 1030 },
    { start: 1030, end: 1080 },
    { start: 1080, end: 1140 }
  ];
  const before = structuredClone(raw);
  const metrics = calculateFrameMetrics(raw);
  const oldDurations = raw
    .slice(1)
    .map(({ start, end }) => end - start)
    .sort((a, b) => a - b);
  assert.equal(metrics.frameCount, 4);
  assert.equal(
    metrics.averageRafFps,
    (1000 * oldDurations.length) / oldDurations.reduce((sum, duration) => sum + duration, 0)
  );
  assert.equal(
    metrics.frameP95,
    oldDurations[Math.min(oldDurations.length - 1, Math.floor(oldDurations.length * 0.95))]
  );
  assert.equal(metrics.slowFrameRatio, 1 / 4);
  assert.equal(metrics.slowFrameSamples.length, 1);
  assert.deepEqual(metrics.slowFrameSamples[0], {
    start: 1080,
    end: 1140,
    duration: 60,
    subtractionError: Number.EPSILON * 1140 * 4
  });
  assert.deepEqual(metrics.frameSamples, raw.slice(1));
  assert.deepEqual(raw, before);
});

test('小样本P95仍使用原先floor(n×0.95)的位置', () => {
  const raw = [firstFrame];
  let start = 1000;
  for (let duration = 1; duration <= 20; duration++) {
    raw.push({ start, end: start + duration });
    start += duration;
  }
  const metrics = calculateFrameMetrics(raw);
  assert.equal(metrics.frameP95, 20);
  assert.equal(metrics.frameCount, 20);
  assert.equal(metrics.slowFrameRatio, 0);
});

test('没有有效统计帧或含损坏样本时明确失败，不能静默变成通过', () => {
  for (const raw of [
    undefined,
    [],
    [firstFrame],
    [firstFrame, { start: 0, end: 0 }],
    [firstFrame, { start: 100, end: 99 }],
    [firstFrame, { start: NaN, end: 50 }],
    [firstFrame, { start: 0, end: Infinity }],
    [firstFrame, { start: 0, end: 16 }, { start: 16, end: NaN }]
  ]) {
    assert.throws(() => calculateFrameMetrics(raw), /有效帧样本|帧样本时间戳无效/);
  }
});
