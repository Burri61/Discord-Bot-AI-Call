const os = require('os');
const { execFile } = require('child_process');

let prevCpuUsage = process.cpuUsage();
let prevHrTime = process.hrtime.bigint();
let prevSystemCpus = os.cpus();

let cachedWhisperMemMb = 0;
let cachedWhisperCount = 0;
let pollingWhisper = false;
let cachedWhisperGpuPercent = null;
let cachedSystemGpuPercent = null;
let cachedGpuAvailable = process.platform === 'win32' ? null : false;
let gpuVendor = '';
let cachedGpuUpdatedAt = null;
let pollingGpu = false;
let nextGpuSampleAt = 0;

const GPU_SAMPLE_INTERVAL_MS = 1_000;
const GPU_RETRY_INTERVAL_MS = 30_000;

function parseGpuUtilization(stdout) {
  const output = String(stdout || '').trim();
  if (!output) return null;
  const value = Number(output);
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  return Number(value.toFixed(1));
}

function parseGpuEngineMetrics(stdout) {
  let samples;
  try {
    samples = JSON.parse(String(stdout || '').trim());
  } catch {
    return null;
  }

  if (!samples || typeof samples !== 'object') return null;
  return {
    systemUtilizationPercent: parseGpuUtilization(samples.systemUtilizationPercent),
    whisperUtilizationPercent: parseGpuUtilization(samples.whisperUtilizationPercent),
  };
}

function sampleGpuUtilization(whisperStats) {
  if (process.platform === 'linux') {
    if (pollingGpu || Date.now() < nextGpuSampleAt) return;
    pollingGpu = true;
    nextGpuSampleAt = Date.now() + GPU_SAMPLE_INTERVAL_MS;
    require('./linux-gpu').sample(whisperStats).catch(() => null).then(gpu => {
      cachedGpuAvailable = !!gpu;
      gpuVendor = gpu?.vendor || '';
      cachedSystemGpuPercent = gpu?.system ?? null;
      cachedWhisperGpuPercent = gpu?.whisper ?? null;
      cachedGpuUpdatedAt = gpu ? Date.now() : null;
      pollingGpu = false;
      if (!gpu) nextGpuSampleAt = Date.now() + GPU_RETRY_INTERVAL_MS;
    });
    return;
  }
  if (process.platform !== 'win32' || pollingGpu || Date.now() < nextGpuSampleAt) return;

  pollingGpu = true;
  nextGpuSampleAt = Date.now() + GPU_SAMPLE_INTERVAL_MS;
  const whisperPids = [...new Set(
    (whisperStats.serverPids || [])
      .map(Number)
      .filter((pid) => Number.isInteger(pid) && pid > 0)
  )];
  const pidList = whisperPids.join(',');
  const command = [
    "$ErrorActionPreference='Stop'",
    `$whisperPids=@(${pidList})`,
    "$samples=Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction Stop",
    "$systemMaximum=($samples | Measure-Object -Property UtilizationPercentage -Maximum).Maximum",
    "if ($null -eq $systemMaximum) { exit 3 }",
    "$whisperRows=@($samples | Where-Object { $_.Name -match '^pid_(\\d+)_' -and $whisperPids -contains [int]$Matches[1] })",
    "$whisperMaximum=$null",
    "if ($whisperRows.Count -gt 0) { $whisperMaximum=($whisperRows | Measure-Object -Property UtilizationPercentage -Maximum).Maximum }",
    "$whisperValue=$null",
    "if ($null -ne $whisperMaximum) { $whisperValue=[Math]::Round([Math]::Max(0,[Math]::Min(100,[double]$whisperMaximum)),1) }",
    "[pscustomobject]@{systemUtilizationPercent=[Math]::Round([Math]::Max(0,[Math]::Min(100,[double]$systemMaximum)),1); whisperUtilizationPercent=$whisperValue} | ConvertTo-Json -Compress",
  ].join('; ');

  execFile(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    { timeout: 5000, windowsHide: true, maxBuffer: 64 * 1024 },
    (err, stdout) => {
      pollingGpu = false;
      const metrics = err ? null : parseGpuEngineMetrics(stdout);
      if (!metrics || metrics.systemUtilizationPercent === null) {
        cachedGpuAvailable = false;
        cachedWhisperGpuPercent = null;
        cachedSystemGpuPercent = null;
        nextGpuSampleAt = Date.now() + GPU_RETRY_INTERVAL_MS;
        return;
      }

      cachedGpuAvailable = true;
      cachedWhisperGpuPercent = metrics.whisperUtilizationPercent;
      cachedSystemGpuPercent = metrics.systemUtilizationPercent;
      cachedGpuUpdatedAt = Date.now();
    }
  );
}

function getPlatformLabel() {
  if (process.platform === 'win32') return 'Windows';
  if (process.platform === 'linux') return 'Linux';
  if (process.platform === 'darwin') return 'macOS';
  return process.platform;
}

function getSystemCpuPercent() {
  const current = os.cpus();
  let idleDiff = 0;
  let totalDiff = 0;

  for (let i = 0; i < current.length; i++) {
    const prevTimes = prevSystemCpus[i] ? prevSystemCpus[i].times : current[i].times;
    const currTimes = current[i].times;

    const prevTotal = prevTimes.user + prevTimes.nice + prevTimes.sys + prevTimes.idle + prevTimes.irq;
    const currTotal = currTimes.user + currTimes.nice + currTimes.sys + currTimes.idle + currTimes.irq;

    totalDiff += Math.max(0, currTotal - prevTotal);
    idleDiff += Math.max(0, currTimes.idle - prevTimes.idle);
  }

  prevSystemCpus = current;
  if (totalDiff === 0) return 0;
  return Number((((totalDiff - idleDiff) / totalDiff) * 100).toFixed(1));
}

function getProcessCpuPercent() {
  const currentUsage = process.cpuUsage();
  const currentHr = process.hrtime.bigint();

  const userDiffUs = currentUsage.user - prevCpuUsage.user;
  const sysDiffUs = currentUsage.system - prevCpuUsage.system;
  const elapsedUs = Number(currentHr - prevHrTime) / 1000;

  prevCpuUsage = currentUsage;
  prevHrTime = currentHr;

  if (elapsedUs <= 0) return 0;
  const cores = Math.max(1, os.cpus().length);
  const pct = ((userDiffUs + sysDiffUs) / (elapsedUs * cores)) * 100;
  return Number(Math.min(100, Math.max(0, pct)).toFixed(2));
}

function sampleWhisperProcesses(whisperStats) {
  const activeCount = whisperStats.activeCount || 0;
  const serverPids = new Set(
    [...(whisperStats.serverPids || []), whisperStats.serverPid]
      .filter(Boolean)
      .map(Number)
  );

  if (activeCount <= 0 && serverPids.size === 0) {
    cachedWhisperMemMb = 0;
    cachedWhisperCount = 0;
    return;
  }
  if (pollingWhisper) return;
  pollingWhisper = true;

  if (process.platform === 'win32') {
    const filter = ['/FI', 'IMAGENAME eq whisper-*', '/FO', 'CSV', '/NH'];

    execFile('tasklist', filter, { timeout: 1500, windowsHide: true }, (err, stdout) => {
      pollingWhisper = false;
      if (err || !stdout) return;

      let totalKb = 0;
      let count = 0;
      for (const line of stdout.trim().split(/\r?\n/)) {
        if (!line || line.startsWith('INFO:')) continue;
        const cols = line.split('","').map((c) => c.replace(/^"|"$/g, ''));
        const name = cols[0]?.toLowerCase() || '';
        const pid = Number(cols[1]);
        const trackedServer = serverPids.has(pid);
        const activeCli = activeCount > 0 && name.startsWith('whisper-cli');
        if (
          cols.length >= 5 &&
          name.startsWith('whisper-') &&
          (serverPids.size === 0 || trackedServer || activeCli)
        ) {
          count++;
          const memDigits = cols[4].replace(/[^\d]/g, '');
          if (memDigits) totalKb += Number(memDigits);
        }
      }
      cachedWhisperCount = count;
      cachedWhisperMemMb = Number((totalKb / 1024).toFixed(1));
    });
    return;
  }

  const psArgs = ['-C', 'whisper-cli,whisper-server', '-o', 'pid=,rss=,comm='];

  execFile('ps', psArgs, { timeout: 1500 }, (err, stdout) => {
    pollingWhisper = false;
    if (err || !stdout) return;

    let totalKb = 0;
    let count = 0;
    for (const line of stdout.trim().split(/\r?\n/)) {
      const [pidValue, memoryValue, name] = line.trim().split(/\s+/);
      const pid = Number(pidValue);
      const kb = Number(memoryValue);
      const trackedServer = serverPids.has(pid);
      const activeCli = activeCount > 0 && name === 'whisper-cli';
      if (
        Number.isFinite(kb) &&
        kb > 0 &&
        (serverPids.size === 0 || trackedServer || activeCli)
      ) {
        count++;
        totalKb += kb;
      }
    }
    cachedWhisperCount = count;
    cachedWhisperMemMb = Number((totalKb / 1024).toFixed(1));
  });
}

function collectMetrics(whisperStats = {}) {
  sampleWhisperProcesses(whisperStats);
  sampleGpuUtilization(whisperStats);
  const activeWhisper = whisperStats.activeCount || 0;
  const whisperPids = (whisperStats.serverPids || [])
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 0);
  const serverProcessCount = Math.max(
    (whisperStats.serverPids || []).length,
    whisperStats.serverPid ? 1 : 0
  );

  const mem = process.memoryUsage();
  const botRssMb = Number((mem.rss / (1024 * 1024)).toFixed(1));
  const botHeapMb = Number((mem.heapUsed / (1024 * 1024)).toFixed(1));

  const totalSysMemMb = Number((os.totalmem() / (1024 * 1024)).toFixed(0));
  const freeSysMemMb = Number((os.freemem() / (1024 * 1024)).toFixed(0));
  const usedSysMemMb = totalSysMemMb - freeSysMemMb;
  const sysMemPercent = Number(((usedSysMemMb / totalSysMemMb) * 100).toFixed(1));

  const botCpuPercent = getProcessCpuPercent();
  const sysCpuPercent = getSystemCpuPercent();

  const totalBotMemMb = Number((botRssMb + cachedWhisperMemMb).toFixed(1));
  const botRamSharePercent = Number(((totalBotMemMb / totalSysMemMb) * 100).toFixed(2));

  return {
    timestamp: Date.now(),
    platform: process.platform,
    platformLabel: getPlatformLabel(),
    uptimeSeconds: Math.floor(process.uptime()),
    cpuCores: os.cpus().length,
    botCpuPercent,
    botRssMb,
    botHeapMb,
    whisperMemMb: cachedWhisperMemMb,
    whisperRunningProcesses: Math.max(activeWhisper, cachedWhisperCount),
    totalBotMemMb,
    botRamSharePercent,
    sysCpuPercent,
    gpu: {
      status: cachedGpuAvailable === null
        ? 'sampling'
        : cachedGpuAvailable
        ? 'available'
        : 'unavailable',
      whisperUtilizationPercent: whisperPids.length === 0
        ? 0
        : cachedWhisperGpuPercent,
      systemUtilizationPercent: cachedSystemGpuPercent,
      utilizationPercent: cachedSystemGpuPercent,
      updatedAt: cachedGpuUpdatedAt,
      vendor: gpuVendor,
      description: process.platform === 'linux' ? 'GPU and Whisper activity where supported by the driver.' : 'Busiest GPU engine for Whisper and the whole system.',
    },
    totalSysMemMb,
    usedSysMemMb,
    freeSysMemMb,
    sysMemPercent,
    whisper: {
      activeCount: activeWhisper,
      maxConcurrent: whisperStats.maxConcurrent || 1,
      totalSpeakingStarts: whisperStats.totalSpeakingStarts || 0,
      totalAudioSegments: whisperStats.totalAudioSegments || 0,
      queueLength: whisperStats.queueLength || 0,
      maxQueueSize: whisperStats.maxQueueSize || 10,
      totalProcessed: whisperStats.totalProcessed || 0,
      totalDropped: whisperStats.totalDropped || 0,
      totalRejectedAudio: whisperStats.totalRejectedAudio || 0,
      lastDurationMs: whisperStats.lastDurationMs || 0,
      avgDurationMs: whisperStats.avgDurationMs || 0,
      serverRunning: serverProcessCount > 0,
      serverProcessCount,
      backend: whisperStats.backend || null,
      modelName: whisperStats.modelName || 'small',
      languageMode: whisperStats.languageMode || 'auto',
    },
  };
}

module.exports = {
  collectMetrics,
  parseGpuEngineMetrics,
  parseGpuUtilization,
};
