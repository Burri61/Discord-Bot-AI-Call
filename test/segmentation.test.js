const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { PassThrough } = require('stream');

const { ModBot } = require('../src/bot');

const FRAME_BYTES = 640;

function createFrames(count, sample) {
  const buffer = Buffer.alloc(count * FRAME_BYTES);
  if (sample !== 0) {
    for (let offset = 0; offset < buffer.length; offset += 2) {
      buffer.writeInt16LE(sample, offset);
    }
  }
  return buffer;
}

async function captureSegments(audio) {
  const bot = new ModBot();
  const stream = new PassThrough();
  const files = [];
  bot.enqueueWhisper = (filename) => files.push(filename);
  bot.saveAndTranscribe(stream, 'test-user', {}, {});

  const ended = new Promise((resolve) => stream.once('end', resolve));
  stream.write(audio.subarray(0, 777));
  stream.end(audio.subarray(777));
  await ended;

  try {
    return files.map((filename) => ({
      filename,
      wav: fs.readFileSync(filename),
    }));
  } finally {
    for (const filename of files) {
      if (fs.existsSync(filename)) fs.unlinkSync(filename);
    }
  }
}

test('keeps brief pauses between words together in one valid WAV segment', async () => {
  const audio = Buffer.concat([
    createFrames(10, 1500),
    createFrames(13, 0),
    createFrames(10, 1500),
  ]);
  const segments = await captureSegments(audio);

  assert.equal(segments.length, 1);
  assert.equal(segments[0].wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(segments[0].wav.readUInt32LE(24), 16000);
  assert.equal(segments[0].wav.readUInt16LE(22), 1);
  assert.equal(segments[0].wav.readUInt16LE(34), 16);
  assert.equal(segments[0].wav.readUInt32LE(40), segments[0].wav.length - 44);
  assert.equal(segments[0].wav.readUInt32LE(40), 33 * FRAME_BYTES);
});

test('splits utterances after a pause longer than half a second', async () => {
  const audio = Buffer.concat([
    createFrames(10, 1500),
    createFrames(25, 0),
    createFrames(10, 1500),
  ]);
  const segments = await captureSegments(audio);

  assert.equal(segments.length, 2);
  assert.equal(segments[0].wav.readUInt32LE(40), 35 * FRAME_BYTES);
  assert.equal(segments[1].wav.readUInt32LE(40), 10 * FRAME_BYTES);
});

test('forces a new segment after five seconds of continuous speech', async () => {
  const audio = Buffer.concat([
    createFrames(250, 1500),
    createFrames(5, 1500),
  ]);
  const segments = await captureSegments(audio);

  assert.equal(segments.length, 2);
  assert.equal(segments[0].wav.readUInt32LE(40), 250 * FRAME_BYTES);
  assert.equal(segments[1].wav.readUInt32LE(40), 5 * FRAME_BYTES);
});
