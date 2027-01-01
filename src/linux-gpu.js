const fs = require('node:fs');
const path = require('node:path');

function read(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}

function entries(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

function counters(records, pci) {
  const values = new Map();
  for (const record of records) {
    const client = record.match(/^drm-client-id:\s*(\d+)/m)?.[1];
    if (!client || record.match(/^drm-pdev:\s*(\S+)/m)?.[1] !== pci) continue;
    for (const [, engine, ns] of record.matchAll(/^drm-engine-([\w-]+):\s*(\d+)\s+ns/gm)) {
      values.set(client + ':' + engine, Number(ns));
    }
  }
  return values;
}

function utilization(previous, current, elapsedNs) {
  if (!previous || elapsedNs <= 0) return null;
  const totals = new Map();
  for (const [key, value] of current) {
    if (!previous.has(key)) continue;
    const engine = key.split(':')[1];
    const delta = value - previous.get(key);
    if (delta < 0) continue;
    totals.set(engine, (totals.get(engine) || 0) + delta);
  }
  return totals.size ? Math.min(100, Math.round(1000 * Math.max(...totals.values()) / elapsedNs) / 10) : null;
}

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);

// pmon reports per-process SM utilization. A dash means unsupported, not zero.
function nvidiaActivity(text, index, pids) {
  const values = new Map();
  for (const line of text.split('\n')) {
    const [gpu, pid, , sm] = line.trim().split(/\s+/);
    if (Number(gpu) === index && pids.includes(Number(pid)) && /^\d+$/.test(sm)) {
      values.set(pid, Number(sm));
    }
  }
  return values.size ? Math.min(100, [...values.values()].reduce((a,b) => a+b, 0)) : null;
}

async function nvidia(pci, pids) {
  const options = { timeout: 3500, maxBuffer: 128 * 1024 };
  const { stdout } = await exec('nvidia-smi', ['--query-gpu=index,pci.bus_id,utilization.gpu',
    '--format=csv,noheader,nounits'], options);
  for (const row of stdout.trim().split('\n')) {
    const [index, id, busy] = row.split(/,\s*/);
    if (!id?.toLowerCase().endsWith(pci) || !/^\d+$/.test(busy)) continue;
    let whisper = pids.length ? null : 0;
    if (pids.length) {
      const result = await exec('nvidia-smi', ['pmon', '-s', 'u', '-c', '1'], options).catch(() => null);
      if (result) whisper = nvidiaActivity(result.stdout, Number(index), pids);
    }
    return { system: Number(busy), whisper, vendor: 'NVIDIA' };
  }
  return null;
}

// Xe can expose cycles rather than engine time. Compare like-for-like snapshots.
function cycles(records, pci) {
  const values = new Map();
  for (const rec of records) {
    const id = rec.match(/^drm-client-id:\s*(\d+)/m)?.[1];
    if (!id || rec.match(/^drm-pdev:\s*(\S+)/m)?.[1] !== pci) continue;
    for (const [, kind, engine, value] of rec.matchAll(/^drm-(cycles|total-cycles)-([\w-]+):\s*(\d+)/gm)) {
      const key = id + ':' + engine;
      const pair = values.get(key) || {};
      pair[kind] = Number(value);
      values.set(key, pair);
    }
  }
  return values;
}

function cyclePercent(previous, current) {
  const engines = new Map();
  for (const [key, pair] of current) {
    const before = previous?.get(key);
    if (!before) continue;
    const total = pair['total-cycles'] - before['total-cycles'];
    const used = pair.cycles - before.cycles;
    if (!(total > 0 && used >= 0)) continue;
    const engine = key.split(':')[1];
    engines.set(engine, (engines.get(engine) || 0) + used / total);
  }
  return engines.size ? Math.min(100, Math.round(1000 * Math.max(...engines.values())) / 10) : null;
}

let last;
async function sample(stats) {
  const root = '/sys/class/drm';
  const vendors = { '0x1002': 'AMD', '0x8086': 'Intel', '0x10de': 'NVIDIA' };
  const cards = entries(root).filter(name => /^card\d+$/.test(name)).map(name => {
    const device = path.join(root, name, 'device');
    const pci = read(device + '/uevent').match(/^PCI_SLOT_NAME=(\S+)/m)?.[1];
    return { device, pci, vendor: vendors[read(device + '/vendor')] };
  }).filter(c => c.pci && c.vendor);
  const pids = stats.backend === 'cpu' ? [] : [...new Set(stats.serverPids || [])]
    .filter(pid => Number.isInteger(pid) && pid > 0);
  const records = [];
  for (const pid of pids) {
    const dir = '/proc/' + pid + '/fdinfo/';
    for (const fd of entries(dir)) records.push(read(dir + fd));
  }
  const card = cards.find(c => records.some(r => r.includes(c.pci))) ||
    cards.find(c => c.vendor !== 'Intel') || cards[0];
  if (!card) return null;
  const { device, pci, vendor } = card;
  if (vendor === 'NVIDIA') return nvidia(pci, pids);
  const busy = read(device + '/gpu_busy_percent');
  const now = process.hrtime.bigint();
  const values = counters(records, pci);
  const ticks = cycles(records, pci);
  let whisper = pids.length ? null : 0;
  if (pids.length && last?.pci === pci) {
    whisper = utilization(last.values, values, Number(now - last.now)) ?? cyclePercent(last.ticks, ticks);
  }
  last = { pci, values, ticks, now };
  return { system: /^\d+$/.test(busy) ? Number(busy) : null, whisper, vendor };
}

module.exports = { sample, counters, utilization, nvidiaActivity, cycles, cyclePercent };
