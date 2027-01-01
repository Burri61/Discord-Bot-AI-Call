const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { saveSetting } = require('../src/preferences');
const { createDashboardServer } = require('../src/server');
const { ModBot } = require('../src/bot');
const { download } = require('../scripts/download');

test('local settings preserve overrides and reject injected lines', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modbot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, 'UI_PORT=3847\r\nVOICE_MODERATION=observe\r\n');
  const mock = 'a'.repeat(48);
  saveSetting('DISCORD_TOKEN', mock, file);
  saveSetting('VOICE_MODERATION', 'disconnect', file);
  const fields = require('dotenv').parse(fs.readFileSync(file));
  assert.equal(fields.DISCORD_TOKEN, mock);
  assert.equal(fields.UI_PORT, '3847');
  assert.equal(fields.VOICE_MODERATION, 'disconnect');
  assert.throws(() => saveSetting('DISCORD_TOKEN', mock + '\nUI_PORT=2', file));
  assert.throws(() => saveSetting('VOICE_MODERATION', 'other', file));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
});

test('rejects foreign settings requests and supports same-origin mode changes', async t => {
  const bot = new ModBot();
  bot.setModerationMode = mode => ({ moderationMode: mode });
  const server = createDashboardServer(bot, { port: 0 });
  const { url } = await server.listen();
  t.after(() => server.close());
  const post = origin => fetch(url + '/api/bot/moderation', {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin },
    body: JSON.stringify({ mode: 'observe' }),
  });
  assert.equal((await post('https://example.org')).status, 403);
  assert.equal((await (await post(url)).json()).moderationMode, 'observe');
});

test('flag mode stops a disconnect while Discord member lookup is pending', async () => {
  const bot = new ModBot();
  bot.moderationMode = 'disconnect';
  let calls = 0;
  const guild = { members: { fetch: async () => {
    bot.moderationMode = 'observe';
    return { voice: { channelId: 'v', disconnect() { calls++; } } };
  } } };
  await bot.moderateUser('sample', 'en', {}, { userId: '1' }, guild, { id: 'v' });
  assert.equal(calls, 0);
});

test('a failed download cannot replace an existing model', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modbot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'model');
  fs.writeFileSync(file, 'original');
  await assert.rejects(download('data:text/plain,invalid', file, 'wrong'), /Checksum/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'original');
  assert.deepEqual(fs.readdirSync(dir), ['model']);
});
