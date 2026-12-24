const test = require('node:test');
const assert = require('node:assert/strict');

const { parseGpuEngineMetrics, parseGpuUtilization } = require('../src/metrics');

test('parses valid Windows GPU utilization samples', () => {
  assert.equal(parseGpuUtilization('37\r\n'), 37);
  assert.equal(parseGpuUtilization('24.6\n'), 24.6);
});

test('rejects invalid or out-of-range GPU utilization samples', () => {
  assert.equal(parseGpuUtilization(''), null);
  assert.equal(parseGpuUtilization('not available'), null);
  assert.equal(parseGpuUtilization('-1'), null);
  assert.equal(parseGpuUtilization('101'), null);
});

test('parses separate Whisper and system GPU engine utilization', () => {
  assert.deepEqual(
    parseGpuEngineMetrics('{"systemUtilizationPercent":98,"whisperUtilizationPercent":4.5}'),
    {
      systemUtilizationPercent: 98,
      whisperUtilizationPercent: 4.5,
    }
  );
});

test('keeps unavailable Whisper GPU measurements distinct from zero', () => {
  assert.deepEqual(
    parseGpuEngineMetrics('{"systemUtilizationPercent":12,"whisperUtilizationPercent":null}'),
    {
      systemUtilizationPercent: 12,
      whisperUtilizationPercent: null,
    }
  );
  assert.equal(parseGpuEngineMetrics('invalid'), null);
});
