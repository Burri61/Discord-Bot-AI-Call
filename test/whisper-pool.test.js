const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { WhisperServerPool } = require('../src/whisper-pool');

test('sends WAV audio to the persistent server and surfaces HTTP errors', async () => {
  const filename = path.join(os.tmpdir(), `whisper-pool-${process.pid}.wav`);
  const audio = Buffer.from('RIFF-test-audio-data');
  let requestBody = '';
  let responseStatus = 200;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requestBody = Buffer.concat(chunks).toString('latin1');
      res.writeHead(responseStatus, { 'Content-Type': 'text/plain' });
      res.end(responseStatus === 200 ? ' transcript from server \n' : 'inference failed');
    });
  });

  fs.writeFileSync(filename, audio);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });

    const address = server.address();
    const pool = new WhisperServerPool({
      bin: 'unused',
      models: { en: 'unused-en', es: 'unused-es' },
      threads: 1,
      backend: 'cpu',
      onLog: () => {},
    });
    pool.workers.set('en', {
      endpoint: `http://127.0.0.1:${address.port}`,
      exitCode: null,
    });

    assert.equal(await pool.transcribe('en', filename), 'transcript from server');
    assert.match(requestBody, /name="file"; filename="whisper-pool-\d+\.wav"/);
    assert.match(requestBody, /name="response_format"\r\n\r\ntext/);
    assert.ok(requestBody.includes(audio.toString('latin1')));

    responseStatus = 503;
    await assert.rejects(pool.transcribe('en', filename), /HTTP 503: inference failed/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (fs.existsSync(filename)) fs.unlinkSync(filename);
  }
});
