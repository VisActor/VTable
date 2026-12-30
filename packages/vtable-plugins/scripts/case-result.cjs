/** 所有异步操作结束后统一裁决，超时标记不能被晚到的成功结果覆盖。 */
function finalizeCase(record, resourceFailures = []) {
  const failures = [...resourceFailures];
  if (record.timeout) failures.push('案例超过执行时限');
  if (failures.length) {
    record.status = 'failed';
    record.failure = [record.failure, ...failures].filter(Boolean).join('；');
  }
}

module.exports = { finalizeCase };
