const SLOW_FRAME_LIMIT_MS = 50;

/** 保留原始帧间隔，仅扣除时间戳相减在 50ms 边界附近的浮点舍入误差。 */
function calculateFrameMetrics(rawFrames) {
  // 第一段从 performance.now() 到首次 rAF，沿用既有规则，不参与统计。
  if (!Array.isArray(rawFrames) || rawFrames.length < 2) throw new Error('没有可统计的有效帧样本');
  const frameSamples = rawFrames.slice(1).map(sample => {
    const start = sample?.start,
      end = sample?.end;
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(end - start) || end <= start) {
      throw new Error('帧样本时间戳无效，不能据此判定性能通过');
    }
    return { start, end };
  });
  const durations = frameSamples.map(({ start, end }) => end - start).sort((a, b) => a - b);
  const slowFrameSamples = [];
  for (const { start, end } of frameSamples) {
    const duration = end - start;
    // 容差随原始时间戳的数值精度缩放，不设毫秒级固定容差、不改变 50ms 预算。
    const subtractionError = Number.EPSILON * Math.max(Math.abs(start), Math.abs(end), SLOW_FRAME_LIMIT_MS) * 4;
    if (duration - SLOW_FRAME_LIMIT_MS > subtractionError) {
      slowFrameSamples.push({ start, end, duration, subtractionError });
    }
  }
  return {
    frameCount: durations.length,
    averageRafFps: (1000 * durations.length) / durations.reduce((sum, duration) => sum + duration, 0),
    frameP95: durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))],
    slowFrameRatio: slowFrameSamples.length / durations.length,
    // 原始时间戳与慢帧判定依据进入报告，后续可独立重算，不只保留汇总比例。
    frameSamples,
    slowFrameSamples
  };
}

module.exports = { calculateFrameMetrics };
