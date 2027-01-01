const { test } = require('node:test');
const assert = require('node:assert/strict');
const { counters, utilization } = require('../src/linux-gpu');
test('AMD: count each DRM client once and separate engines and devices', () => {
  const row = (id, ns, pci='A') => 'drm-pdev: '+pci+'\ndrm-client-id: '+id+'\ndrm-engine-gfx: '+ns+' ns\ndrm-engine-compute: 1 ns';
  const prev = counters([row(1,10), row(2,0)], 'A');
  const next = counters([row(1,30), row(1,30), row(2,5), row(3,99,'B')], 'A');
  assert.equal(utilization(prev,next,100),25);
  assert.equal(utilization(next,next,100),0);
  assert.equal(utilization(null,next,100),null);
  assert.equal(utilization(new Map(),next,100),null);
});
const { nvidiaActivity, cycles, cyclePercent } = require('../src/linux-gpu');
test('NVIDIA pmon filters by GPU and PID and treats missing samples as unknown', () => {
  const rows = '0 12 C 13 0\n0 13 C 4 0\n1 13 C 70 0\n0 14 G - 0';
  assert.equal(nvidiaActivity(rows, 0, [12, 13]), 17);
  assert.equal(nvidiaActivity(rows, 0, [14]), null);
});
test('Intel Xe computes usage from client cycle deltas', () => {
  const row = (n, total) => cycles(['drm-client-id: 1\ndrm-pdev: A\ndrm-cycles-render: '+n+'\ndrm-total-cycles-render: '+total], 'A');
  assert.equal(cyclePercent(row(40,100),row(60,200)),20);
  assert.equal(cyclePercent(row(40,100),row(40,100)),null);
});
