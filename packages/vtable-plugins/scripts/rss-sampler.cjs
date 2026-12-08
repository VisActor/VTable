/* 采样缺失或异常必须阻断验收，不能把未测到的内存当作零。 */
function createRssSampler({ read, resourceLimitBytes, onResourceLimit }) {
  let peakBytes = null;
  let samples = 0;
  let resourceLimit = false;
  const errors = [];

  const sample = () => {
    try {
      const bytes = read();
      if (!Number.isFinite(bytes) || bytes <= 0) {
        throw new Error('RSS 采样必须返回有效的正数');
      }
      samples++;
      peakBytes = peakBytes === null ? bytes : Math.max(peakBytes, bytes);
      if (peakBytes > resourceLimitBytes && !resourceLimit) {
        resourceLimit = true;
        onResourceLimit?.();
      }
      return true;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  const snapshot = () => ({ rssPeak: peakBytes, rssSamples: samples, rssErrors: [...errors], resourceLimit });

  const failures = budgetBytes => {
    const reasons = [];
    if (!samples) reasons.push('没有有效的进程族 RSS 样本');
    if (errors.length) reasons.push('进程族 RSS 采样失败：' + errors.join('；'));
    if (resourceLimit) reasons.push('进程族 RSS 触发停止保护');
    if (budgetBytes !== undefined && peakBytes !== null && peakBytes > budgetBytes) {
      reasons.push('进程族 RSS 超过验收预算');
    }
    return reasons;
  };

  return { sample, snapshot, failures };
}

module.exports = { createRssSampler };
