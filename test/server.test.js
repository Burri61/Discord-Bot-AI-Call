const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const net = require('net');

const { createDashboardServer, HOST } = require('../src/server');

async function findAvailablePort() {
  const reservation = net.createServer();
  await new Promise((resolve, reject) => {
    reservation.once('error', reject);
    reservation.listen(0, HOST, resolve);
  });
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

test('forwards the selected voice with TTS requests', async () => {
  const bot = new EventEmitter();
  let speakArguments;
  bot.getWhisperStats = () => ({});
  bot.speakText = async (...args) => {
    speakArguments = args;
    return { ok: true, channelName: 'Voice' };
  };
  const dashboard = createDashboardServer(bot, { port: await findAvailablePort() });
  const { url } = await dashboard.listen();

  try {
    const response = await fetch(`${url}/api/voice/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId: 'guild-1', text: 'Hola', voice: 'piper-sharvard' }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(speakArguments, ['guild-1', 'Hola', 'piper-sharvard']);
    assert.deepEqual(await response.json(), { ok: true, channelName: 'Voice' });
  } finally {
    await dashboard.close();
  }
});
