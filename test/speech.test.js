const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('node:stream');

const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-mod-speech-rules-'));
process.env.BOT_DATA_DIR = dataDirectory;
test.after(() => fs.rmSync(dataDirectory, { recursive: true, force: true }));
const { addCustomTrigger } = require('../src/triggers');
for (const word of ['mandarina', 'cereza', 'lima', 'mango']) addCustomTrigger(word);

const {
  ModBot,
  WHISPER_PATHS,
  resolveWhisperPaths,
  analyzeWavSpeech,
  isLikelyHallucination,
  scalePcm16Volume,
} = require('../src/bot');

function createWav(samples) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16000, 24);
  buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, index) => buffer.writeInt16LE(sample, 44 + index * 2));
  return buffer;
}

function makeCollection(items) {
  const collection = new Map(items.map((item) => [item.id, item]));
  collection.filter = (predicate) =>
    makeCollection(Array.from(collection.values()).filter(predicate));
  collection.sort = (compare) =>
    makeCollection(Array.from(collection.values()).sort(compare));
  collection.map = (mapper) => Array.from(collection.values()).map(mapper);
  return collection;
}

test('accepts short voiced clips while rejecting silence', () => {
  const filename = path.join(os.tmpdir(), `discord-mod-speech-${process.pid}.wav`);
  const samples = new Array(3200).fill(0);
  samples.fill(1500, 0, 960);

  try {
    fs.writeFileSync(filename, createWav(samples));
    const result = analyzeWavSpeech(filename);
    assert.equal(result.ok, true);
    assert.equal(result.durationSeconds, 0.2);

    fs.writeFileSync(filename, createWav(new Array(3200).fill(0)));
    assert.equal(analyzeWavSpeech(filename).ok, false);
  } finally {
    if (fs.existsSync(filename)) fs.unlinkSync(filename);
  }
});

test('does not discard a repeated configured trigger as a hallucination', () => {
  const repeatedTrigger = 'mandarina mandarina mandarina mandarina mandarina mandarina';
  assert.equal(isLikelyHallucination(repeatedTrigger), true);
  assert.equal(isLikelyHallucination(repeatedTrigger, true), false);
  assert.equal(isLikelyHallucination('[Música]', true), true);
});

test('queues each valid audio clip for both forced language passes', () => {
  const filename = path.join(os.tmpdir(), `discord-mod-dual-language-${process.pid}.wav`);
  const bot = new ModBot();
  const samples = new Array(3200).fill(0);
  samples.fill(1500, 0, 960);
  bot.processQueue = () => {};

  try {
    fs.writeFileSync(filename, createWav(samples));
    bot.enqueueWhisper(filename, 'user-1', { id: 'guild-1' }, { id: 'voice-1' });

    assert.deepEqual(bot.whisperQueue.map((job) => job.lang), ['en', 'es']);
    assert.equal(bot.whisperQueue[0].model, WHISPER_PATHS.modelEn);
    assert.equal(bot.whisperQueue[1].model, WHISPER_PATHS.modelEs);
    assert.equal(bot.whisperQueue[0].shared, bot.whisperQueue[1].shared);
  } finally {
    bot.whisperQueue.length = 0;
    if (fs.existsSync(filename)) fs.unlinkSync(filename);
  }
});

test('uses English-specialized Small for English and multilingual Small for Spanish', () => {
  const fresh = resolveWhisperPaths(process.platform, () => false);
  assert.equal(path.basename(fresh.modelEn), 'ggml-small.en.bin');
  assert.equal(path.basename(fresh.modelEs), 'ggml-small.bin');
});

test('switches Whisper between normal and low-resource scheduling', () => {
  const bot = new ModBot();
  const priorities = [];
  bot.whisperPool = {
    setProcessPriority: (priority) => priorities.push(priority),
  };

  const lowResourceSnapshot = bot.setLowResourceMode(true);
  assert.equal(lowResourceSnapshot.whisper.lowResourceMode, true);
  assert.equal(lowResourceSnapshot.whisper.maxConcurrent, 1);
  assert.equal(priorities[0], os.constants.priority.PRIORITY_BELOW_NORMAL);

  const normalSnapshot = bot.setLowResourceMode(false);
  assert.equal(normalSnapshot.whisper.lowResourceMode, false);
  assert.equal(normalSnapshot.whisper.maxConcurrent, 2);
  assert.equal(priorities[1], os.constants.priority.PRIORITY_NORMAL);
});

test('includes human members and avatars in voice channel status', () => {
  const bot = new ModBot();
  const person = {
    id: 'person-1',
    user: { username: 'alice', globalName: 'Alice', bot: false },
    displayName: 'Alice',
    displayAvatarURL: () => 'https://cdn.example/alice.png',
  };
  const botMember = {
    id: 'bot-1',
    user: { username: 'helper', bot: true },
    displayName: 'Helper',
    displayAvatarURL: () => 'https://cdn.example/helper.png',
  };
  const channels = [
    {
      id: 'voice-1',
      name: 'General',
      position: 0,
      isVoiceBased: () => true,
      members: makeCollection([person, botMember]),
    },
    {
      id: 'voice-afk',
      name: 'Sala de descanso',
      position: 1,
      isVoiceBased: () => true,
      members: makeCollection([person]),
    },
  ];
  const guild = {
    id: 'guild-1',
    name: 'Test Guild',
    iconURL: () => null,
    channels: { cache: makeCollection(channels) },
  };
  bot.client = {
    isReady: () => true,
    guilds: { cache: makeCollection([guild]) },
  };

  const [snapshot] = bot.getGuildsSnapshot();
  const [voiceChannel, afkChannel] = snapshot.voiceChannels;
  assert.equal(voiceChannel.memberCount, 1);
  assert.deepEqual(voiceChannel.members[0], {
    id: 'person-1',
    username: 'alice',
    displayName: 'Alice',
    avatarUrl: 'https://cdn.example/alice.png',
  });
  assert.equal(afkChannel.name, 'Sala de descanso');
  assert.equal(afkChannel.memberCount, 1);
});

test('does not attach duplicate decoders when speaking start repeats for one user', async () => {
  const bot = new ModBot();
  const speaking = new EventEmitter();
  const opusStreams = [];
  let subscriptionCount = 0;
  let transcriptionStreamCount = 0;
  const receiver = {
    speaking,
    subscribe: () => {
      subscriptionCount++;
      const stream = new PassThrough();
      opusStreams.push(stream);
      return stream;
    },
  };
  bot.saveAndTranscribe = () => {
    transcriptionStreamCount++;
  };

  bot.setupListening({ receiver }, {}, {});
  speaking.emit('start', 'user-1');
  speaking.emit('start', 'user-1');

  assert.equal(subscriptionCount, 1);
  assert.equal(transcriptionStreamCount, 1);
  assert.equal(bot.getWhisperStats().totalSpeakingStarts, 2);

  const closed = new Promise((resolve) => opusStreams[0].once('close', resolve));
  opusStreams[0].destroy();
  await closed;
  speaking.emit('start', 'user-1');

  assert.equal(subscriptionCount, 2);
  assert.equal(transcriptionStreamCount, 2);
  assert.equal(bot.getWhisperStats().totalSpeakingStarts, 3);
});

async function processQueuedJobs(bot) {
  const jobs = bot.whisperQueue.splice(0);
  await Promise.all(jobs.map((job) => bot.processWhisperJob(job, bot.whisperRunGeneration)));
  for (const job of jobs) bot.completeWhisperJob(job);
}

test('shows English and Spanish transcripts together in one voice chat item', async () => {
  const filename = path.join(os.tmpdir(), `discord-mod-translations-${process.pid}.wav`);
  const bot = new ModBot();
  const samples = new Array(3200).fill(0);
  samples.fill(1500, 0, 960);
  const memberInfo = {
    userId: 'user-1',
    username: 'test-user',
    displayName: 'Test User',
    avatarUrl: null,
  };
  let moderationCalls = 0;
  bot.processQueue = () => {};
  bot.whisperPool = {
    transcribe: async (lang) => ({
      en: 'We need to keep looking.',
      es: 'Y de aquí la chica.',
    })[lang],
  };
  bot.resolveMemberInfo = async () => memberInfo;
  bot.moderateUser = async () => {
    moderationCalls++;
  };

  try {
    fs.writeFileSync(filename, createWav(samples));
    bot.enqueueWhisper(filename, memberInfo.userId, { id: 'guild-1' }, { id: 'voice-1' });
    await processQueuedJobs(bot);

    assert.equal(bot.chatMessages.length, 1);
    assert.equal(bot.chatMessages[0].translations.en.text, 'We need to keep looking.');
    assert.equal(bot.chatMessages[0].translations.es.text, 'Y de aquí la chica.');
    assert.equal(bot.chatMessages[0].triggered, false);
    assert.equal(moderationCalls, 0);
  } finally {
    bot.whisperQueue.length = 0;
    fs.rmSync(filename, { force: true });
  }
});

test('moderates once when both language transcripts match a trigger', async () => {
  const filename = path.join(os.tmpdir(), `discord-mod-triggered-translations-${process.pid}.wav`);
  const bot = new ModBot();
  const samples = new Array(3200).fill(0);
  samples.fill(1500, 0, 960);
  const memberInfo = {
    userId: 'user-1',
    username: 'test-user',
    displayName: 'Test User',
    avatarUrl: null,
  };
  let moderationCalls = 0;
  bot.processQueue = () => {};
  bot.whisperPool = {
    transcribe: async () => 'cereza',
  };
  bot.resolveMemberInfo = async () => memberInfo;
  bot.moderateUser = async () => {
    moderationCalls++;
  };

  try {
    fs.writeFileSync(filename, createWav(samples));
    bot.enqueueWhisper(filename, memberInfo.userId, { id: 'guild-1' }, { id: 'voice-1' });
    await processQueuedJobs(bot);

    assert.equal(bot.chatMessages.length, 1);
    assert.equal(bot.chatMessages[0].translations.en.text, 'cereza');
    assert.equal(bot.chatMessages[0].translations.es.text, 'cereza');
    assert.equal(bot.chatMessages[0].triggered, true);
    assert.equal(moderationCalls, 1);
  } finally {
    bot.whisperQueue.length = 0;
    fs.rmSync(filename, { force: true });
  }
});

test('moderates repeated trigger speech instead of dropping it as a hallucination', async () => {
  const filename = path.join(os.tmpdir(), `discord-mod-repeated-trigger-${process.pid}.wav`);
  const bot = new ModBot();
  const samples = new Array(3200).fill(0);
  samples.fill(1500, 0, 960);
  const memberInfo = {
    userId: 'user-1',
    username: 'test-user',
    displayName: 'Test User',
    avatarUrl: null,
  };
  let moderationCalls = 0;
  bot.processQueue = () => {};
  bot.whisperPool = {
    transcribe: async () => 'mandarina mandarina mandarina mandarina mandarina mandarina',
  };
  bot.resolveMemberInfo = async () => memberInfo;
  bot.moderateUser = async () => {
    moderationCalls++;
  };

  try {
    fs.writeFileSync(filename, createWav(samples));
    bot.enqueueWhisper(filename, memberInfo.userId, { id: 'guild-1' }, { id: 'voice-1' });
    await processQueuedJobs(bot);

    assert.equal(bot.chatMessages.length, 1);
    assert.equal(bot.chatMessages[0].triggered, true);
    assert.equal(moderationCalls, 1);
  } finally {
    bot.whisperQueue.length = 0;
    fs.rmSync(filename, { force: true });
  }
});

test('kicks immediately on the first trigger after re-entry', () => {
  const bot = new ModBot();
  const memberInfo = {
    userId: 'user-1',
    username: 'test-user',
    displayName: 'Test User',
    avatarUrl: null,
  };
  const guild = { id: 'guild-1' };
  const key = 'guild-1:user-1';
  const member = { id: memberInfo.userId, displayName: memberInfo.displayName };
  let moderationCalls = 0;
  bot.moderateUser = async () => {
    moderationCalls++;
  };

  bot.rekickEligibleUsers.add(key);
  bot.handleVoiceStateUpdate(
    { id: member.id, guild, member, channelId: null },
    { id: member.id, guild, member, channelId: 'voice-1' }
  );
  const session = bot.reentrySessions.get(key);
  assert.ok(session);

  const match = { matchedText: 'cereza' };
  const progress = bot.handleMatchedTrigger(
    'cereza',
    'es',
    match,
    memberInfo,
    guild,
    { name: 'Voice' }
  );
  assert.equal(moderationCalls, 1);
  assert.equal(session.triggerCount, 1);
  assert.equal(session.kickTimer, null);
  assert.equal(progress.reentryCount, 1);
  assert.equal(progress.reentryThreshold, 1);
  assert.equal(progress.reentryKickPending, true);

  bot.handleMatchedTrigger('cereza', 'es', match, memberInfo, guild, { name: 'Voice' });
  assert.equal(moderationCalls, 1);
  bot.clearReentrySession(key);
});

test('validates TTS input length and rejects blank text', async () => {
  const bot = new ModBot();
  await assert.rejects(bot.speakText('guild-1', '   '), /Enter text/);
  await assert.rejects(bot.speakText('guild-1', 'a'.repeat(501)), /500 characters/);
  await assert.rejects(bot.speakText('guild-1', 'hola', 'missing'), /Invalid text-to-speech voice/);
  await assert.rejects(bot.speakText('guild-1', 'hola', '__proto__'), /Invalid text-to-speech voice/);
});

test('attenuates 16-bit TTS samples to 70% playback level', () => {
  const input = Buffer.alloc(10);
  [-30000, -15000, 0, 15000, 30000].forEach((sample, index) => {
    input.writeInt16LE(sample, index * 2);
  });

  const output = scalePcm16Volume(input, 70 / 90);

  assert.deepEqual(
    Array.from({ length: 5 }, (_, index) => output.readInt16LE(index * 2)),
    [-23333, -11667, 0, 11667, 23333]
  );
  assert.deepEqual(
    Array.from({ length: 5 }, (_, index) => input.readInt16LE(index * 2)),
    [-30000, -15000, 0, 15000, 30000]
  );
});

test('cleans up the WAV reader when TTS playback input is invalid', async () => {
  const filename = path.join(os.tmpdir(), `discord-mod-invalid-tts-${process.pid}.wav`);
  const bot = new ModBot();
  fs.writeFileSync(filename, 'not a WAV file');

  try {
    await assert.rejects(bot.playSpeechFile('guild-1', { subscribe() {} }, filename));
    assert.equal(bot.ttsCancellations.size, 0);
  } finally {
    fs.rmSync(filename, { force: true });
  }
});

test('kicks on the first match in a bilingual re-entry segment and lists all matched words', async () => {
  const filename = path.join(os.tmpdir(), `discord-mod-reentry-multiple-${process.pid}.wav`);
  const bot = new ModBot();
  const samples = new Array(3200).fill(0);
  samples.fill(1500, 0, 960);
  const memberInfo = {
    userId: 'user-3',
    username: 'test-user',
    displayName: 'Test User',
    avatarUrl: null,
  };
  const guild = { id: 'guild-1' };
  const channel = { id: 'voice-1', name: 'Voice' };
  const member = { id: memberInfo.userId, displayName: memberInfo.displayName };
  const key = 'guild-1:user-3';
  let moderationCalls = 0;
  bot.processQueue = () => {};
  bot.whisperPool = {
    transcribe: async (lang) => lang === 'en'
      ? 'cereza'
      : 'cereza, lima, mango',
  };
  bot.resolveMemberInfo = async () => memberInfo;
  bot.moderateUser = async () => {
    moderationCalls++;
  };

  bot.rekickEligibleUsers.add(key);
  bot.handleVoiceStateUpdate(
    { id: member.id, guild, member, channelId: null },
    { id: member.id, guild, member, channelId: channel.id }
  );
  const session = bot.reentrySessions.get(key);
  session.joinedAt = Date.now() - 2_500;

  try {
    fs.writeFileSync(filename, createWav(samples));
    bot.enqueueWhisper(filename, memberInfo.userId, guild, channel);
    await processQueuedJobs(bot);

    assert.equal(session.triggerCount, 1);
    assert.equal(moderationCalls, 1);
    assert.deepEqual(bot.chatMessages[0].matchedWords, ['cereza', 'lima', 'mango']);
  } finally {
    bot.whisperQueue.length = 0;
    bot.clearReentrySession(key);
    fs.rmSync(filename, { force: true });
  }
});
