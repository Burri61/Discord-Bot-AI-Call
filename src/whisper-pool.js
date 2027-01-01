const fs = require('fs/promises');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const LANGUAGES = ['en', 'es'];
const SERVER_START_TIMEOUT_MS = 90_000;
const REQUEST_TIMEOUT_MS = 60_000;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function reserveLocalPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(address.port);
      });
    });
  });
}

class WhisperServerPool {
  constructor({ bin, models, threads, backend, onLog }) {
    this.bin = bin;
    this.models = models;
    this.threads = threads;
    this.backend = backend;
    this.onLog = onLog;
    this.workers = new Map();
  }

  get processIds() {
    return Array.from(this.workers.values())
      .map((worker) => worker.child.pid)
      .filter(Boolean);
  }

  setProcessPriority(priority) {
    const failures = [];
    for (const worker of this.workers.values()) {
      if (!worker.child.pid || worker.exitCode !== null) continue;
      try {
        os.setPriority(worker.child.pid, priority);
      } catch (err) {
        failures.push(`${worker.lang}: ${err.message}`);
      }
    }
    if (failures.length > 0) {
      throw new Error(failures.join('; '));
    }
  }

  async start() {
    try {
      for (const lang of LANGUAGES) {
        await this.startWorker(lang);
      }
    } catch (err) {
      try {
        await this.stop();
      } catch (stopErr) {
        throw new Error(`${err.message}. Cleanup also failed: ${stopErr.message}`);
      }
      throw err;
    }
  }

  async startWorker(lang) {
    const port = await reserveLocalPort();
    const args = [
      '-m', this.models[lang],
      '-t', String(this.threads),
      '-p', '1',
      '-l', lang,
      '-nt',
      '-bs', '1',
      '-bo', '1',
      '-mc', '0',
      '-nf',
      '-sns',
      '-nth', '0.45',
      '-lpt', '-1.0',
      '--host', '127.0.0.1',
      '--port', String(port),
    ];
    if (this.backend === 'cpu') args.push('--no-gpu');
    const { DISCORD_TOKEN, ...env } = process.env;
    const child = spawn(this.bin, args, {
      env,
      cwd: path.dirname(this.bin),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const worker = {
      lang,
      child,
      endpoint: `http://127.0.0.1:${port}`,
      output: '',
      logBuffer: '',
      stopping: false,
      exitCode: null,
      startError: null,
    };
    this.workers.set(lang, worker);

    const handleOutput = (chunk) => {
      worker.logBuffer += chunk.toString();
      const lines = worker.logBuffer.split(/\r?\n/);
      worker.logBuffer = lines.pop() || '';
      for (const line of lines) {
        worker.output = `${worker.output}${line}\n`.slice(-32_000);
        if (/Vulkan|use gpu|backend|device|error|failed/i.test(line)) {
          const level = /error|failed/i.test(line) ? 'warn' : 'info';
          this.onLog(level, `Whisper ${lang}: ${line.trim()}`);
        }
      }
    };
    child.stdout.on('data', handleOutput);
    child.stderr.on('data', handleOutput);
    child.on('error', (err) => {
      worker.startError = err;
    });
    child.on('exit', (code, signal) => {
      worker.exitCode = code;
      if (!worker.stopping) {
        this.onLog('error', `Whisper ${lang} server exited unexpectedly (${signal || code}).`);
      }
    });

    try {
      await this.waitUntilReady(worker);
      if (this.backend === 'vulkan' && !/using Vulkan\d* backend/i.test(worker.output)) {
        throw new Error(`The ${lang} server started without confirming Vulkan.`);
      }
      this.onLog('info', `Whisper ${lang} ready at ${worker.endpoint}.`);
    } catch (err) {
      await this.stopWorker(worker);
      this.workers.delete(lang);
      throw err;
    }
  }

  async waitUntilReady(worker) {
    const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
    let lastError = null;
    while (Date.now() < deadline) {
      if (worker.startError) throw worker.startError;
      if (worker.exitCode !== null) {
        throw new Error(`The ${worker.lang} Whisper server exited during startup: ${worker.output}`);
      }

      let response;
      try {
        response = await fetch(`${worker.endpoint}/health`, {
          signal: AbortSignal.timeout(1_500),
        });
      } catch (err) {
        lastError = err;
        await wait(250);
        continue;
      }

      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
      await wait(250);
    }

    const detail = lastError instanceof Error ? lastError.message : lastError || 'startup timeout';
    throw new Error(`Whisper ${worker.lang} did not become ready: ${detail}. ${worker.output}`);
  }

  async transcribe(lang, filename) {
    const worker = this.workers.get(lang);
    if (!worker || worker.exitCode !== null) {
      throw new Error(`No Whisper server is running for ${lang}.`);
    }

    const audio = await fs.readFile(filename);
    const form = new FormData();
    form.append('file', new Blob([audio], { type: 'audio/wav' }), path.basename(filename));
    form.append('response_format', 'text');

    const response = await fetch(`${worker.endpoint}/inference`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Whisper ${lang} returned HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
    return text.trim();
  }

  async stop() {
    const workers = Array.from(this.workers.values());
    this.workers.clear();
    const results = await Promise.allSettled(workers.map((worker) => this.stopWorker(worker)));
    const failures = results.filter((result) => result.status === 'rejected');
    if (failures.length > 0) {
      const details = failures.map((result) => result.reason.message).join('; ');
      throw new Error(`Could not stop ${failures.length} Whisper processes: ${details}`);
    }
  }

  async stopWorker(worker) {
    if (worker.exitCode !== null || worker.child.signalCode !== null) return;
    worker.stopping = true;
    const exited = new Promise((resolve) => worker.child.once('exit', resolve));
    worker.child.kill();
    const forceKillTimeout = setTimeout(() => {
      if (worker.child.exitCode === null && worker.child.signalCode === null) {
        worker.child.kill('SIGKILL');
      }
    }, 2_000);
    forceKillTimeout.unref();
    let exitTimeout;
    try {
      await Promise.race([
        exited,
        new Promise((_, reject) => {
          exitTimeout = setTimeout(
            () => reject(new Error(`Timed out stopping Whisper ${worker.lang}.`)),
            5_000
          );
        }),
      ]);
    } finally {
      clearTimeout(forceKillTimeout);
      clearTimeout(exitTimeout);
    }
  }
}

module.exports = {
  WhisperServerPool,
};
