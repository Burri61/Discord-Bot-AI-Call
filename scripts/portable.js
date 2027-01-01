const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { download } = require('./download');
const root = path.resolve(__dirname, '..');
process.chdir(root);
require('dotenv').config({ quiet: true });
const { WHISPER_PATHS: paths } = require('../src/bot');
const url = 'http://127.0.0.1:' + (Number(process.env.UI_PORT) || 3847);
const base = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/';
const models = [
  ['ggml-small.bin', '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b', 'WHISPER_MODEL_ES'],
  ['ggml-small.en.bin', 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d', 'WHISPER_MODEL_EN'],
];

function openPanel() {
  console.log('Dashboard: ' + url + '  |  Use Exit to stop the bot.');
  const windows = process.platform === 'win32';
  const { DISCORD_TOKEN, ...env } = process.env;
  const child = spawn(windows ? 'rundll32.exe' : 'xdg-open',
    windows ? ['url.dll,FileProtocolHandler', url] : [url], { detached: true, stdio: 'ignore', env });
  child.on('error', () => console.log('Open the dashboard link above.'));
  child.unref();
}
async function ready() {
  try {
    const r = await fetch(url + '/api/state', { signal: AbortSignal.timeout(1200) });
    return r.ok && Boolean((await r.json()).bot);
  } catch { return false; }
}
async function main() {
  if (process.argv.includes('--check')) {
    require('@snazzah/davey');
    require('libsodium-wrappers');
    if (!fs.existsSync(paths.serverBin) || paths.serverBackend !== 'vulkan') throw Error('Missing GPU server');
    for (const bin of [paths.bin, paths.cpuServerBin]) {
      execFileSync(bin, ['--help'], { stdio: 'pipe', timeout: 20000 });
    }
    const { ModBot } = require('../src/bot');
    const server = require('../src/server').createDashboardServer(new ModBot(), { port: 0 });
    const address = await server.listen();
    try {
      const response = await fetch(address.url + '/api/state');
      if (!response.ok) throw Error('Dashboard check failed: ' + await response.text());
      const state = await response.json();
      if (state.triggers.length || state.bot.hasToken || state.bot.moderationMode !== 'observe') {
        throw Error('Expected fresh installation');
      }
    } finally { await server.close(); }
    return;
  }
  if (await ready()) return openPanel();
  for (const [file, hash, key] of models) {
    const dest = path.join('whisper', 'models', file);
    if (process.env[key] || fs.existsSync(dest)) continue;
    console.log('First launch: downloading ' + file + ' (466 MiB). Keep this window open.');
    await download(base + file, dest, hash);
  }
  // Resolve the model paths again after the first download.
  const child = spawn(process.execPath, ['index.js'], { stdio: 'inherit' });
  child.on('exit', code => { process.exitCode = code || 0; });
  for (let i = 0; i < 80 && child.exitCode === null; i++) {
    if (await ready()) return openPanel();
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error('Dashboard did not start. Check the console and port ' + url);
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
