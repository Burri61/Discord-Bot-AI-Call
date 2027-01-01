const http = require('http');
const fs = require('fs');
const path = require('path');

const { collectMetrics } = require('./metrics');
const { getHistorySummary, clearHistory } = require('./history');
const { getRulesSummary, addCustomTrigger, removeCustomTrigger } = require('./triggers');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const HOST = '127.0.0.1';
const DEFAULT_PORT = Number(process.env.UI_PORT) || 3847;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Request body is too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function createDashboardServer(bot, options = {}) {
  const port = options.port ?? DEFAULT_PORT;
  const sseClients = new Set();
  let installation;
  function installVoices() {
    if (!installation) {
      const { DISCORD_TOKEN, ...env } = process.env;
      installation = new Promise((resolve, reject) => {
        require('node:child_process').execFile(process.execPath,
          [path.resolve(__dirname, '../scripts/setup-piper.js'), '--managed'],
          { env, windowsHide: true, timeout: 900000 },
          err => err ? reject(Error('Voice setup failed. Check your connection and free space, then retry.')) : resolve());
      }).finally(() => { installation = null; });
    }
    return installation;
  }

  function broadcast(event, data) {
    if (sseClients.size === 0) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      res.write(payload);
    }
  }

  bot.on('status', (data) => broadcast('status', data));
  bot.on('chat', (data) => broadcast('chat', data));
  bot.on('kick', (data) => {
    broadcast('kick', {
      record: data,
      history: getHistorySummary(),
    });
  });
  bot.on('log', (data) => broadcast('log', data));

  const metricsTimer = setInterval(() => {
    const metrics = collectMetrics(bot.getWhisperStats());
    broadcast('metrics', metrics);
  }, 1000);
  metricsTimer.unref();

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const authority = `${HOST}:${server.address().port}`;
      const origin = `http://${authority}`;
      if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== origin)) {
        return sendJson(res, 403, { error: 'The dashboard only accepts requests to its loopback address.' });
      }
      if (req.method === 'POST' && req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return sendJson(res, 415, { error: 'application/json is required.' });
      }

      const pathname = new URL(req.url, origin).pathname;
      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, {
          bot: bot.getStatusSnapshot(),
          chat: bot.chatMessages,
          history: getHistorySummary(),
          triggers: getRulesSummary(),
          logs: bot.logs,
          metrics: collectMetrics(bot.getWhisperStats()),
        });
      }

      if (req.method === 'POST' && ['/api/setup/token', '/api/bot/moderation', '/api/setup/voices'].includes(pathname)) {
        if (req.headers.origin !== origin) return sendJson(res, 403, { error: 'Use the local dashboard.' });
        const body = await readJsonBody(req);
        if (pathname === '/api/bot/moderation') {
          return sendJson(res, 200, bot.setModerationMode(body.mode));
        }
        if (pathname === '/api/setup/voices') {
          await installVoices();
          return sendJson(res, 200, { ok: true });
        }
        if (!['offline', 'error'].includes(bot.status)) throw Error('Stop the bot before changing the token.');
        const token = String(body.token || '').trim();
        require('./preferences').saveSetting('DISCORD_TOKEN', token);
        process.env.DISCORD_TOKEN = token;
        return sendJson(res, 200, await bot.start());
      }

      if (req.method === 'POST' && pathname === '/api/bot/start') {
        const snapshot = await bot.start();
        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'POST' && pathname === '/api/bot/stop') {
        const snapshot = await bot.stop();
        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'POST' && pathname === '/api/bot/restart') {
        await bot.stop();
        const snapshot = await bot.start();
        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'POST' && pathname === '/api/bot/performance-mode') {
        const body = await readJsonBody(req);
        const snapshot = bot.setLowResourceMode(body.enabled);
        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'POST' && pathname === '/api/voice/join') {
        const body = await readJsonBody(req);
        const snapshot = await bot.joinChannelById(body.guildId, body.channelId);
        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'POST' && pathname === '/api/voice/leave') {
        const body = await readJsonBody(req);
        const snapshot = bot.leaveGuildVoice(body.guildId);
        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'POST' && pathname === '/api/voice/speak') {
        const body = await readJsonBody(req);
        const result = await bot.speakText(body.guildId, body.text, body.voice);
        return sendJson(res, 200, result);
      }

      if (req.method === 'GET' && pathname === '/api/triggers') {
        return sendJson(res, 200, { triggers: getRulesSummary() });
      }

      if (req.method === 'POST' && pathname === '/api/triggers') {
        const body = await readJsonBody(req);
        const triggers = addCustomTrigger(body.word, Boolean(body.isRegex));
        broadcast('triggers', { triggers });
        return sendJson(res, 200, { triggers });
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/triggers/')) {
        const id = decodeURIComponent(pathname.slice('/api/triggers/'.length));
        const triggers = removeCustomTrigger(id);
        broadcast('triggers', { triggers });
        return sendJson(res, 200, { triggers });
      }

      if (req.method === 'DELETE' && pathname === '/api/history') {
        clearHistory();
        const history = getHistorySummary();
        broadcast('history', history);
        return sendJson(res, 200, history);
      }

      if (req.method === 'POST' && pathname === '/api/app/shutdown') {
        sendJson(res, 200, { ok: true });
        setTimeout(async () => {
          clearInterval(metricsTimer);
          await bot.stop();
          server.close(() => process.exit(0));
          setTimeout(() => process.exit(0), 1000).unref();
        }, 150);
        return;
      }

      // Serve static files from public/
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(PUBLIC_DIR, relPath);
      const relativePath = path.relative(PUBLIC_DIR, fullPath);
      if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        return res.end('Not Found');
      }

      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      sendJson(res, 400, { error: err.message || 'Request failed' });
    }
  });

  function listen() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, HOST, () => {
        server.removeListener('error', reject);
        const actualPort = server.address().port;
        resolve({ url: `http://${HOST}:${actualPort}`, port: actualPort });
      });
    });
  }

  async function close() {
    clearInterval(metricsTimer);
    for (const res of sseClients) res.end();
    sseClients.clear();
    await new Promise((resolve) => server.close(resolve));
  }

  return { server, listen, close, port };
}

module.exports = { createDashboardServer, DEFAULT_PORT, HOST };
