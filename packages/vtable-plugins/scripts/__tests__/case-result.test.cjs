const { test } = require('node:test');
const assert = require('node:assert/strict');
const { finalizeCase } = require('../case-result.cjs');

test('超时与最后操作成功竞争时，超时必须覆盖通过状态', () => {
  const record = { timeout: true, status: 'passed' };
  finalizeCase(record);
  assert.equal(record.status, 'failed');
  assert.match(record.failure, /超过执行时限/);
});

test('最后补采失败或超预算都必须推翻先前的通过状态', () => {
  for (const reason of ['没有有效的进程族 RSS 样本', 'RSS 采样失败', 'RSS 超过验收预算']) {
    const record = { status: 'passed' };
    finalizeCase(record, [reason]);
    assert.equal(record.status, 'failed');
    assert.equal(record.failure, reason);
  }
});

test('运行失败、采样失败和超时原因均保留', () => {
  const failures = ['读取失败'];
  const record = { status: 'failed', failure: '断言失败', timeout: true };
  finalizeCase(record, failures);
  assert.equal(record.status, 'failed');
  assert.equal(record.failure, '断言失败；读取失败；案例超过执行时限');
  assert.deepEqual(failures, ['读取失败']);
});

test('通过且测量正常时保留结果，原有运行失败也不转为通过', () => {
  for (const record of [{ status: 'passed' }, { status: 'failed', failure: '原始错误' }]) {
    const before = { ...record };
    finalizeCase(record);
    assert.deepEqual(record, before);
  }
});
