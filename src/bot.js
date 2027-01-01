const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { Client, GatewayIntentBits, PermissionFlagsBits } = require('discord.js');
const {
  joinVoiceChannel,
  EndBehaviorType,
  getVoiceConnection,
  createAudioPlayer,
  createAudioResource,
  StreamType,
  AudioPlayerStatus,
  NoSubscriberBehavior,
  entersState,
  VoiceConnectionStatus,
} = require('@discordjs/voice');
const prism = require('prism-media');
const wav = require('wav');

const { findMatchedTriggers } = require('./triggers');
const { addKickRecord } = require('./history');
const { WhisperServerPool } = require('./whisper-pool');

const ROOT_DIR = path.join(__dirname, '..');
const TMP_DIR = path.join(ROOT_DIR, 'tmp_audio');
const MAX_TTS_CHARACTERS = 500;
const { saveSetting } = require('./preferences');
const TTS_SYNTHESIS_TIMEOUT_MS = 60_000;
const TTS_PLAYBACK_TIMEOUT_MS = 90_000;
const TTS_SYNTHESIS_VOLUME_PERCENT = 90;
const TTS_PLAYBACK_VOLUME_PERCENT = 70;
const TTS_PLAYBACK_GAIN = TTS_PLAYBACK_VOLUME_PERCENT / TTS_SYNTHESIS_VOLUME_PERCENT;
const PIPER_VOICE_DIR = path.join(ROOT_DIR, 'whisper', 'voices');
const PIPER_RUNTIME_DIR = path.join(ROOT_DIR, 'whisper', 'piper-runtime');
const PIPER_WORKER = path.join(ROOT_DIR, 'whisper', 'piper', 'worker.py');
const PIPER_VOICES = {
  'piper-davefx': {
    model: 'es_ES-davefx-medium',
    label: 'Piper DaveFX',
  },
  'piper-sharvard': {
    model: 'es_ES-sharvard-medium',
    label: 'Piper Sharvard (male)',
    speakerId: 0,
  },
};

function pickFirstExisting(candidates, fallback, exists = fs.existsSync) {
  for (const candidate of candidates) {
    if (candidate && exists(candidate)) return candidate;
  }
  return fallback;
}

function resolveWhisperPaths(platform = process.platform, exists = fs.existsSync) {
  const isWin = platform === 'win32';
  const home = os.homedir();
  const runtime = path.join(ROOT_DIR, 'whisper', 'bin');
  const cpuDir = path.join(runtime, 'Release');
  const vulkanDir = path.join(runtime, isWin ? 'Vulkan' : 'vulkan');
  const exe = (name) => isWin ? `${name}.exe` : name;
  const override = (key) => process.env[key] ? path.resolve(ROOT_DIR, process.env[key]) : null;

  const binCandidates = isWin
    ? [
        path.join(cpuDir, exe('whisper-cli')),
        path.join(runtime, exe('whisper-cli')),
        path.join(vulkanDir, exe('whisper-cli')),
      ]
    : [
        path.join(cpuDir, 'whisper-cli'),
        path.join(runtime, 'whisper-cli'),
        path.join(vulkanDir, 'whisper-cli'),
        path.join(home, 'whisper.cpp', 'build', 'bin', 'whisper-cli'),
        '/usr/local/bin/whisper-cli',
        '/usr/bin/whisper-cli',
      ];

  const vulkanServerBin = path.join(vulkanDir, exe('whisper-server'));
  const cpuServerCandidates = [
    path.join(cpuDir, exe('whisper-server')),
    path.join(runtime, exe('whisper-server')),
    ...(isWin ? [] : [
      path.join(home, 'whisper.cpp', 'build', 'bin', 'whisper-server'),
      '/usr/local/bin/whisper-server',
      '/usr/bin/whisper-server',
    ]),
  ];

  const modelEnCandidates = [
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-small.en.bin'),
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-small.bin'),
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-medium-q5_0.bin'),
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-large-v3-turbo-q5_0.bin'),
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-base.en.bin'),
    path.join(home, 'whisper.cpp', 'models', 'ggml-base.en.bin'),
  ];

  const modelEsCandidates = [
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-small.bin'),
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-medium-q5_0.bin'),
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-large-v3-turbo-q5_0.bin'),
    path.join(ROOT_DIR, 'whisper', 'models', 'ggml-base.bin'),
    path.join(home, 'whisper.cpp', 'models', 'ggml-base.bin'),
  ];

  const cpuServerBin = override('WHISPER_CPU_SERVER_BIN') ||
    pickFirstExisting(cpuServerCandidates, cpuServerCandidates[0]);
  const requestedBackend = process.env.WHISPER_SERVER_BACKEND;
  const serverBin = override('WHISPER_SERVER_BIN') || (requestedBackend === 'cpu'
    ? cpuServerBin
    : pickFirstExisting([vulkanServerBin, cpuServerBin], vulkanServerBin));
  const serverBackend = requestedBackend === 'cpu' ? 'cpu'
    : (requestedBackend === 'vulkan' || serverBin === vulkanServerBin ? 'vulkan' : 'cpu');

  return {
    bin: override('WHISPER_BIN') || pickFirstExisting(binCandidates, exe('whisper-cli')),
    serverBin,
    cpuServerBin,
    serverBackend,
    modelEn: override('WHISPER_MODEL_EN') || pickFirstExisting(modelEnCandidates, modelEnCandidates[0], exists),
    modelEs: override('WHISPER_MODEL_ES') || pickFirstExisting(modelEsCandidates, modelEsCandidates[0], exists),
  };
}

const WHISPER_PATHS = resolveWhisperPaths();

const NORMAL_MAX_CONCURRENT_WHISPER = 2;
const LOW_RESOURCE_MAX_CONCURRENT_WHISPER = 1;
const WHISPER_THREADS = Math.min(4, os.cpus().length);
const MAX_QUEUE_SIZE = 8;
const WHISPER_TIMEOUT_MS = 60_000;
const MAX_CHAT_ITEMS = 300;
const MAX_LOG_ITEMS = 200;
const REENTRY_KICK_THRESHOLD = 1;

const MIN_WAV_BYTES = 4800; // ~0.15s at 16kHz 16-bit mono
const MIN_PEAK_AMPLITUDE = 700;
const FRAME_RMS_THRESHOLD = 280;
const MIN_ACTIVE_FRAMES = 3; // ~60ms of speech energy
const PCM_FRAME_BYTES = 640; // 20ms at 16kHz, 16-bit mono
const PHRASE_SILENCE_FRAMES = 25; // ~500ms; avoid splitting on brief pauses between words
const MAX_SPEECH_SEGMENT_FRAMES = 250; // 5 seconds

const SILENCE_GHOST_PHRASES = new Set([
  'you',
  'thank you',
  'thanks',
  'thanks for watching',
  'thank you for watching',
  'foreign language',
  'blank audio',
  'music',
  'bye',
  'y',
  'eh',
  'ah',
  'mm',
  'hmm',
  'subtítulos realizados por la comunidad de amara.org',
  'subtitulos realizados por la comunidad de amara.org',
]);

function analyzeWavSpeech(filename) {
  let buf;
  try {
    buf = fs.readFileSync(filename);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }

  if (buf.length < 44 + MIN_WAV_BYTES) {
    return { ok: false, reason: 'too_short' };
  }

  const pcm = buf.subarray(44);
  const totalSamples = Math.floor(pcm.length / 2);
  const durationSeconds = totalSamples / 16000;
  const frameSamples = 320; // 20ms at 16kHz
  let peak = 0;
  let activeFrames = 0;

  for (let offset = 0; offset + frameSamples <= totalSamples; offset += frameSamples) {
    let sumSq = 0;
    for (let i = 0; i < frameSamples; i++) {
      const sample = pcm.readInt16LE((offset + i) * 2);
      const abs = sample < 0 ? -sample : sample;
      if (abs > peak) peak = abs;
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / frameSamples);
    if (rms >= FRAME_RMS_THRESHOLD) activeFrames++;
  }

  if (peak < MIN_PEAK_AMPLITUDE || activeFrames < MIN_ACTIVE_FRAMES) {
    return { ok: false, reason: 'low_energy', peak, activeFrames };
  }
  return { ok: true, peak, activeFrames, durationSeconds };
}

function pcmFrameHasSpeech(frame) {
  let sumSq = 0;
  for (let offset = 0; offset < frame.length; offset += 2) {
    const sample = frame.readInt16LE(offset);
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / (frame.length / 2)) >= FRAME_RMS_THRESHOLD;
}

function createPcmWav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function isLikelyHallucination(text, hasMatchedTrigger = false) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return true;

  // Non-speech markers like [Música], (risas), *suspiro*
  if (/^[\[\(\*].*[\]\)\*]$/.test(trimmed)) return true;

  const normalized = trimmed
    .toLowerCase()
    .replace(/[.,!?¿¡"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized || SILENCE_GHOST_PHRASES.has(normalized)) return true;

  // Repeated sentences/clauses, e.g. "We are going to be a family family. We are going to be a family family."
  const sentences = trimmed
    .toLowerCase()
    .split(/[.!?]+/)
    .map((s) => s.replace(/[^a-záéíóúüñ0-9\s]/gi, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (!hasMatchedTrigger && sentences.length >= 2) {
    const uniqueSentences = new Set(sentences);
    if (uniqueSentences.size === 1 && sentences[0].split(' ').length >= 2) {
      return true;
    }
  }

  // Detect consecutive word repetition or low lexical diversity loops (e.g. "family family ... family family")
  const words = normalized.split(' ').filter(Boolean);
  if (!hasMatchedTrigger && words.length >= 6) {
    const uniqueRatio = new Set(words).size / words.length;
    if (uniqueRatio <= 0.45) return true;
  }

  // Detect 3+ consecutive identical words (e.g. "no no no no" / "family family family")
  if (!hasMatchedTrigger) {
    let streak = 1;
    for (let i = 1; i < words.length; i++) {
      if (words[i] === words[i - 1]) {
        streak++;
        if (streak >= 3) return true;
      } else {
        streak = 1;
      }
    }
  }

  return false;
}

function scalePcm16Volume(buffer, gain) {
  const scaled = Buffer.from(buffer);
  for (let offset = 0; offset + 1 < scaled.length; offset += 2) {
    scaled.writeInt16LE(Math.round(scaled.readInt16LE(offset) * gain), offset);
  }
  return scaled;
}

class ModBot extends EventEmitter {
  constructor() {
    super();
    fs.mkdirSync(TMP_DIR, { recursive: true });

    this.client = null;
    this.status = 'offline';
    this.moderationMode = process.env.VOICE_MODERATION === 'disconnect' ? 'disconnect' : 'observe';
    this.lastError = null;
    this.botTag = null;
    this.botAvatar = null;

    this.userCache = new Map();
    this.activeVoice = new Map();
    this.rekickEligibleUsers = new Set();
    this.reentrySessions = new Map();
    this.ttsBusyGuilds = new Set();
    this.ttsCancellations = new Map();
    this.chatMessages = [];
    this.logs = [];

    this.alreadyProcessed = new Set();
    this.moderatedClips = new Set();
    this.whisperQueue = [];
    this.activeWhisperCount = 0;
    this.cliWhisperProcesses = new Set();
    this.lowResourceMode = false;
    this.maxConcurrentWhisper = NORMAL_MAX_CONCURRENT_WHISPER;
    this.audioSegmentSequence = 0;
    this.whisperPool = null;
    this.whisperRunGeneration = 0;

    this.whisperStats = {
      totalSpeakingStarts: 0,
      totalAudioSegments: 0,
      totalProcessed: 0,
      totalDropped: 0,
      totalRejectedAudio: 0,
      totalDurationMs: 0,
      lastDurationMs: 0,
    };
  }

  addLog(level, message) {
    const entry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      level,
      message,
    };
    this.logs.unshift(entry);
    if (this.logs.length > MAX_LOG_ITEMS) this.logs.length = MAX_LOG_ITEMS;
    this.emit('log', entry);
  }

  pushChat(item) {
    const entry = {
      id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      ...item,
    };
    this.chatMessages.push(entry);
    if (this.chatMessages.length > MAX_CHAT_ITEMS) {
      this.chatMessages.shift();
    }
    this.emit('chat', entry);
    return entry;
  }

  getWhisperStats() {
    const processed = this.whisperStats.totalProcessed;
    return {
      activeCount: this.activeWhisperCount,
      maxConcurrent: this.maxConcurrentWhisper,
      lowResourceMode: this.lowResourceMode,
      queueLength: this.whisperQueue.length,
      maxQueueSize: MAX_QUEUE_SIZE,
      serverPids: this.whisperPool ? this.whisperPool.processIds : [],
      backend: this.whisperPool ? this.whisperPool.backend : null,
      totalSpeakingStarts: this.whisperStats.totalSpeakingStarts,
      totalAudioSegments: this.whisperStats.totalAudioSegments,
      totalProcessed: processed,
      totalDropped: this.whisperStats.totalDropped,
      totalRejectedAudio: this.whisperStats.totalRejectedAudio,
      lastDurationMs: this.whisperStats.lastDurationMs,
      avgDurationMs: processed > 0 ? Math.round(this.whisperStats.totalDurationMs / processed) : 0,
    };
  }

  setLowResourceMode(enabled) {
    if (typeof enabled !== 'boolean') {
      throw new Error('Game mode must be true or false.');
    }

    if (this.lowResourceMode === enabled) return this.getStatusSnapshot();

    this.lowResourceMode = enabled;
    this.maxConcurrentWhisper = enabled
      ? LOW_RESOURCE_MAX_CONCURRENT_WHISPER
      : NORMAL_MAX_CONCURRENT_WHISPER;
    this.applyWhisperProcessPriority();
    this.addLog(
      'info',
      enabled
        ? 'Game mode enabled. One transcription at a time with reduced CPU priority.'
        : 'Game mode disabled. Restored normal priority and concurrency.'
    );
    this.emitStatus();
    this.processQueue();
    return this.getStatusSnapshot();
  }

  applyWhisperProcessPriority() {
    const priority = this.lowResourceMode
      ? os.constants.priority.PRIORITY_BELOW_NORMAL
      : os.constants.priority.PRIORITY_NORMAL;
    if (this.whisperPool) {
      try {
        this.whisperPool.setProcessPriority(priority);
      } catch (err) {
        this.addLog('warn', `Could not change Whisper process priority: ${err.message}`);
      }
    }
    for (const child of this.cliWhisperProcesses) {
      if (!child.pid) continue;
      try {
        os.setPriority(child.pid, priority);
      } catch (err) {
        this.addLog('warn', `Could not change Whisper CLI process priority: ${err.message}`);
      }
    }
  }

  getGuildsSnapshot() {
    if (!this.client || !this.client.isReady()) return [];
    return this.client.guilds.cache.map((guild) => {
      const voiceChannels = guild.channels.cache
        .filter((ch) => ch.isVoiceBased())
        .sort((a, b) => a.position - b.position)
        .map((ch) => {
          const members = ch.members
            ? ch.members
                .filter((member) => !member.user.bot)
                .map((member) => ({
                  id: member.id,
                  username: member.user.username,
                  displayName: member.displayName || member.user.globalName || member.user.username,
                  avatarUrl: member.displayAvatarURL({ size: 64 }),
                }))
            : [];
          return {
            id: ch.id,
            name: ch.name,
            memberCount: members.length,
            members,
          };
        });

      const active = this.activeVoice.get(guild.id) || null;
      return {
        id: guild.id,
        name: guild.name,
        iconUrl: guild.iconURL({ size: 64 }) || null,
        voiceChannels,
        connectedChannelId: active ? active.channelId : null,
        connectedChannelName: active ? active.channelName : null,
      };
    });
  }

  setModerationMode(mode) {
    saveSetting('VOICE_MODERATION', mode);
    this.moderationMode = mode;
    if (mode === 'observe') {
      this.rekickEligibleUsers.clear();
      for (const key of this.reentrySessions.keys()) this.clearReentrySession(key);
    }
    this.emitStatus();
    return this.getStatusSnapshot();
  }

  getStatusSnapshot() {
    return {
      status: this.status,
      lastError: this.lastError,
      botTag: this.botTag,
      botAvatar: this.botAvatar,
      guilds: this.getGuildsSnapshot(),
      activeVoice: Array.from(this.activeVoice.values()),
      moderationMode: this.moderationMode,
      hasToken: Boolean(process.env.DISCORD_TOKEN),
      applicationId: this.client?.user?.id || null,
      whisper: this.getWhisperStats(),
    };
  }

  emitStatus() {
    this.emit('status', this.getStatusSnapshot());
  }

  async resolveMemberInfo(guild, userId) {
    const cached = this.userCache.get(userId);
    if (cached) return cached;

    try {
      const member = await guild.members.fetch(userId);
      const info = {
        userId,
        username: member.user.username,
        tag: member.user.tag,
        displayName: member.displayName || member.user.globalName || member.user.username,
        avatarUrl: member.displayAvatarURL({ size: 64 }),
      };
      this.userCache.set(userId, info);
      return info;
    } catch {
      return {
        userId,
        username: userId,
        tag: userId,
        displayName: `User ${userId.slice(-4)}`,
        avatarUrl: null,
      };
    }
  }

  async start() {
    if (this.status === 'online' || this.status === 'connecting') {
      return this.getStatusSnapshot();
    }

    const token = process.env.DISCORD_TOKEN;
    if (!token) {
      this.status = 'error';
      this.lastError = 'Set DISCORD_TOKEN in .env';
      this.addLog('error', this.lastError);
      this.emitStatus();
      throw new Error(this.lastError);
    }

    this.status = 'connecting';
    this.lastError = null;
    this.addLog('info', `Whisper CLI: ${WHISPER_PATHS.bin}`);
    this.addLog('info', `English Whisper model: ${path.basename(WHISPER_PATHS.modelEn)}`);
    this.addLog('info', `Spanish Whisper model: ${path.basename(WHISPER_PATHS.modelEs)}`);
    if (!fs.existsSync(WHISPER_PATHS.bin)) {
      this.addLog('warn', `Whisper CLI was not found at ${WHISPER_PATHS.bin}`);
    }
    this.addLog('info', 'Connecting to Discord…');
    this.emitStatus();
    await this.startWhisperPool();

    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
      ],
    });
    this.client = client;

    client.once('clientReady', () => {
      this.status = 'online';
      this.botTag = client.user.tag;
      this.botAvatar = client.user.displayAvatarURL({ size: 128 });
      this.addLog('info', `Connected to Discord as ${client.user.tag}`);
      this.emitStatus();
    });

    client.on('error', (err) => {
      this.addLog('error', `Discord client error: ${err.message}`);
    });

    client.on('voiceStateUpdate', (oldState, newState) => {
      this.handleVoiceStateUpdate(oldState, newState);
    });

    client.on('messageCreate', async (msg) => {
      if (!msg.guild) return;

      const isBot = msg.author.bot;
      const authorName = msg.member?.displayName || msg.author.globalName || msg.author.username;
      const contentText = msg.content || (msg.attachments.size > 0 ? '[Attachment]' : '[Message]');

      this.pushChat({
        kind: 'text',
        isBot,
        userId: msg.author.id,
        username: msg.author.username,
        displayName: authorName,
        avatarUrl: msg.author.displayAvatarURL({ size: 64 }),
        guildId: msg.guild.id,
        guildName: msg.guild.name,
        channelId: msg.channel.id,
        channelName: `#${msg.channel.name}`,
        text: contentText,
        triggered: false,
      });

      if (isBot) return;

      const command = msg.content.trim().split(/\s+/, 1)[0];
      if (command === '!join' || command === '!leave') {
        if (!msg.member?.permissions.has(PermissionFlagsBits.ManageGuild)) return;
      }

      if (command === '!join') {
        const args = msg.content.split(' ').slice(1).join(' ').trim();
        let channel;

        if (args) {
          channel = msg.guild.channels.cache.get(args);
          if (!channel) {
            channel = msg.guild.channels.cache.find(
              (ch) => ch.isVoiceBased() && ch.name.toLowerCase() === args.toLowerCase()
            );
          }
          if (!channel || !channel.isVoiceBased()) {
            return msg.reply(`I could not find a voice channel with the ID or name "${args}".`);
          }
        } else {
          channel = msg.member?.voice?.channel;
          if (!channel) {
            return msg.reply('Join a voice channel or use `!join <channel ID or name>`.');
          }
        }

        try {
          await this.connectToVoiceChannel(channel);
          msg.reply(`Connected to ${channel.name} and listening.`);
        } catch (err) {
          this.addLog('error', `Could not connect to channel ${channel.name}: ${err.message}`);
          msg.reply('I could not join the voice channel. Check my channel permissions.');
        }
      }

      if (command === '!leave') {
        this.leaveGuildVoice(msg.guild.id);
        msg.reply('Disconnected.');
      }
    });

    try {
      await client.login(token);
      return this.getStatusSnapshot();
    } catch (err) {
      this.status = 'error';
      this.lastError = err.message;
      this.addLog('error', `Discord login failed: ${err.message}`);
      await this.stopWhisperPool();
      this.emitStatus();
      throw err;
    }
  }

  async stop() {
    this.addLog('info', 'Stopping the bot…');
    for (const guildId of Array.from(this.activeVoice.keys())) {
      this.leaveGuildVoice(guildId);
    }
    for (const key of this.reentrySessions.keys()) {
      this.clearReentrySession(key);
    }
    const queuedJobs = this.whisperQueue.splice(0);
    this.whisperRunGeneration++;
    for (const job of queuedJobs) {
      this.completeWhisperJob(job);
    }

    if (this.client) {
      try {
        await this.client.destroy();
      } catch {
        // Ignore cleanup errors
      }
      this.client = null;
    }

    await this.stopWhisperPool();

    this.status = 'offline';
    this.botTag = null;
    this.emitStatus();
    this.addLog('info', 'Bot disconnected.');
    return this.getStatusSnapshot();
  }

  async stopWhisperPool() {
    if (!this.whisperPool) return;
    const pool = this.whisperPool;
    this.whisperPool = null;
    try {
      await pool.stop();
    } catch (err) {
      this.addLog('error', `Could not stop the Whisper servers: ${err.message}`);
    }
  }

  async startWhisperPool() {
    const candidates = [
      { bin: WHISPER_PATHS.serverBin, backend: WHISPER_PATHS.serverBackend },
      { bin: WHISPER_PATHS.cpuServerBin, backend: 'cpu' },
    ].filter((candidate, index, list) =>
      candidate.bin &&
      fs.existsSync(candidate.bin) &&
      list.findIndex((entry) => path.resolve(entry.bin) === path.resolve(candidate.bin)) === index
    );

    this.whisperPool = null;
    for (const candidate of candidates) {
      const pool = new WhisperServerPool({
        bin: candidate.bin,
        models: {
          en: WHISPER_PATHS.modelEn,
          es: WHISPER_PATHS.modelEs,
        },
        threads: WHISPER_THREADS,
        backend: candidate.backend,
        onLog: (level, message) => this.addLog(level, message),
      });

      try {
        await pool.start();
        this.whisperPool = pool;
        this.applyWhisperProcessPriority();
        this.addLog('info', `Persistent Whisper active (${candidate.backend}): ${candidate.bin}`);
        return;
      } catch (err) {
        this.addLog(
          'warn',
          `Could not start persistent Whisper (${candidate.backend}): ${err.message}`
        );
      }
    }

    this.addLog('warn', 'Persistent Whisper is unavailable. Falling back to whisper-cli.');
  }

  async joinChannelById(guildId, channelId) {
    if (!this.client || !this.client.isReady()) {
      throw new Error('The bot is offline.');
    }
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) throw new Error('Server not found.');
    const channel = guild.channels.cache.get(channelId);
    if (!channel || !channel.isVoiceBased()) {
      throw new Error('Voice channel not found.');
    }
    await this.connectToVoiceChannel(channel);
    return this.getStatusSnapshot();
  }

  async speakText(guildId, input, voice = 'piper-sharvard') {
    if (typeof input !== 'string' || !input.trim()) {
      throw new Error('Enter text to play in the call.');
    }
    const text = input.trim();
    if (text.length > MAX_TTS_CHARACTERS) {
      throw new Error(`Text cannot exceed ${MAX_TTS_CHARACTERS} characters.`);
    }
    const selectedVoice = voice === 'piper' ? 'piper-davefx' : voice;
    const piperVoice = Object.prototype.hasOwnProperty.call(PIPER_VOICES, selectedVoice)
      ? PIPER_VOICES[selectedVoice]
      : null;
    if (!piperVoice && selectedVoice !== 'windows') {
      throw new Error('Invalid text-to-speech voice.');
    }
    if (selectedVoice === 'windows' && process.platform !== 'win32') {
      throw new Error('The system voice requires Windows. Select a Piper voice.');
    }
    if (!this.client || !this.client.isReady()) {
      throw new Error('Connect the bot to Discord first.');
    }
    if (this.ttsBusyGuilds.has(guildId)) {
      throw new Error('The bot is already speaking in this server. Wait for playback to finish.');
    }

    const active = this.activeVoice.get(guildId);
    if (!active) {
      throw new Error('Join a voice channel before playing speech.');
    }
    const connection = getVoiceConnection(guildId);
    if (!connection) {
      throw new Error('No active voice connection was found.');
    }
    const guild = this.client.guilds.cache.get(guildId);
    const channel = guild && guild.channels.cache.get(active.channelId);
    const botMember = guild && guild.members.me;
    if (!channel || !botMember) {
      throw new Error('Could not verify the voice channel or bot membership.');
    }
    const permissions = channel.permissionsFor(botMember);
    if (!permissions || !permissions.has(PermissionFlagsBits.Speak)) {
      throw new Error('The bot needs the Speak permission in this channel.');
    }

    const filename = path.join(
      TMP_DIR,
      `tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`
    );
    this.ttsBusyGuilds.add(guildId);

    try {
      if (piperVoice) {
        await this.synthesizePiperSpanishSpeech(text, filename, piperVoice);
      } else {
        await this.synthesizeSpanishSpeech(text, filename);
      }
      if (this.activeVoice.get(guildId) !== active) {
        throw new Error('The bot left the channel during speech synthesis.');
      }
      await entersState(connection, VoiceConnectionStatus.Ready, 5_000);
      const stats = fs.statSync(filename);
      if (stats.size <= 44) {
        throw new Error('The speech synthesizer produced no playable audio.');
      }
      await this.playSpeechFile(guildId, connection, filename);
      const voiceName = piperVoice ? piperVoice.label : 'Windows speech';
      this.addLog('info', `${voiceName} played in "${active.channelName}".`);
      return { ok: true, channelName: active.channelName, voice: selectedVoice };
    } finally {
      this.ttsBusyGuilds.delete(guildId);
      try {
        fs.unlinkSync(filename);
      } catch (err) {
        if (err.code !== 'ENOENT') {
          this.addLog('warn', `Could not delete the temporary speech audio: ${err.message}`);
        }
      }
    }
  }

  synthesizePiperSpanishSpeech(text, filename, voice) {
    const modelPath = path.join(PIPER_VOICE_DIR, `${voice.model}.onnx`);
    const modelConfigPath = `${modelPath}.json`;
    const pythonExecutable = process.platform === 'win32'
      ? path.join(PIPER_RUNTIME_DIR, 'Scripts', 'python.exe')
      : path.join(PIPER_RUNTIME_DIR, 'bin', 'python');
    if (!fs.existsSync(pythonExecutable) || !fs.existsSync(modelPath) || !fs.existsSync(modelConfigPath)) {
      throw new Error('Select Install Spanish voices under Text to speech and try again.');
    }

    return new Promise((resolve, reject) => {
      const worker = spawn(pythonExecutable, [PIPER_WORKER, modelPath, filename], {
        cwd: ROOT_DIR,
        env: { ...process.env, DISCORD_TOKEN: undefined, PYTHONUTF8: '1' },
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      let stderr = '';
      let settled = false;
      const synthesisTimeout = setTimeout(() => {
        worker.kill();
        finish(new Error('Speech synthesis timed out.'));
      }, TTS_SYNTHESIS_TIMEOUT_MS);

      const finish = (err = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(synthesisTimeout);
        if (err) reject(err);
        else resolve();
      };

      worker.stderr.setEncoding('utf8');
      worker.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-8_000);
      });
      worker.once('error', (err) => {
        finish(new Error(`Could not start Piper: ${err.message}`));
      });
      worker.stdin.once('error', (err) => {
        finish(new Error(`Could not send text to Piper: ${err.message}`));
      });
      worker.once('close', (code) => {
        if (code === 0) finish();
        else finish(new Error(stderr.trim() || `Piper exited with code ${code}.`));
      });
      worker.stdin.end(JSON.stringify({
        text,
        volume: TTS_SYNTHESIS_VOLUME_PERCENT / 100,
        speakerId: voice.speakerId === undefined ? null : voice.speakerId,
      }));
    });
  }

  synthesizeSpanishSpeech(text, filename) {
    const encodedText = Buffer.from(text, 'utf8').toString('base64');
    const encodedPath = Buffer.from(filename, 'utf8').toString('base64');
    const script = [
      "$ErrorActionPreference='Stop'",
      'Add-Type -AssemblyName System.Speech',
      `$text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedText}'))`,
      `$outputPath=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPath}'))`,
      '$synth=New-Object System.Speech.Synthesis.SpeechSynthesizer',
      'try {',
      "$voice=$synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'es-ES' } | Select-Object -First 1",
      "if ($null -eq $voice) { throw 'Install a Spanish (Spain) system voice in Windows.' }",
      '$synth.SelectVoice($voice.VoiceInfo.Name)',
      `$synth.Volume=${TTS_SYNTHESIS_VOLUME_PERCENT}`,
      '$synth.Rate=1',
      '$format=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Stereo)',
      '$synth.SetOutputToWaveFile($outputPath, $format)',
      '$synth.Speak($text)',
      '} finally { $synth.Dispose() }',
    ].join('; ');
    const encodedScript = Buffer.from(script, 'utf16le').toString('base64');

    return new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript],
        {
          timeout: TTS_SYNTHESIS_TIMEOUT_MS,
          windowsHide: true,
          maxBuffer: 1024 * 1024,
        },
        (err, stdout, stderr) => {
          if (err) {
            reject(new Error(String(stderr || '').trim() || err.message));
            return;
          }
          resolve(stdout);
        }
      );
    });
  }

  playSpeechFile(guildId, connection, filename) {
    return fs.promises.readFile(filename).then((audioBuffer) => new Promise((resolve, reject) => {
      const reader = new wav.Reader();
      const encoder = new prism.opus.Encoder({
        rate: 48_000,
        channels: 2,
        frameSize: 960,
      });
      const player = createAudioPlayer({
        behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
      });
      let settled = false;
      let playbackTimeout;
      let cancelSpeech;

      const finish = (err = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(playbackTimeout);
        reader.pause();
        encoder.destroy();
        if (this.ttsCancellations.get(guildId) === cancelSpeech) {
          this.ttsCancellations.delete(guildId);
        }
        if (player.state.status !== AudioPlayerStatus.Idle) player.stop(true);
        if (err) reject(err);
        else resolve();
      };

      cancelSpeech = () => finish(new Error('Playback was canceled because the bot left the channel.'));
      this.ttsCancellations.set(guildId, cancelSpeech);
      reader.once('error', finish);
      encoder.once('error', finish);
      reader.on('data', (chunk) => {
        if (settled) return;
        try {
          const outputChunk = scalePcm16Volume(chunk, TTS_PLAYBACK_GAIN);
          if (!encoder.write(outputChunk)) reader.pause();
        } catch (err) {
          finish(err);
        }
      });
      encoder.on('drain', () => {
        if (!settled) reader.resume();
      });
      reader.once('end', () => {
        if (!settled) encoder.end();
      });
      player.once('error', (err) => {
        finish(new Error(`Discord playback failed: ${err.message}`));
      });
      player.once(AudioPlayerStatus.Idle, () => finish());
      reader.once('format', (format) => {
        if (format.sampleRate !== 48_000 || format.channels !== 2 || format.bitDepth !== 16) {
          finish(new Error('El audio TTS tiene un formato que Discord no puede reproducir.'));
        }
      });

      playbackTimeout = setTimeout(
        () => finish(new Error('Speech playback timed out.')),
        TTS_PLAYBACK_TIMEOUT_MS
      );
      try {
        connection.subscribe(player);
        player.play(createAudioResource(encoder, { inputType: StreamType.Opus }));
        reader.end(audioBuffer);
      } catch (err) {
        finish(err);
      }
    }));
  }

  stopSpeech(guildId) {
    const cancelSpeech = this.ttsCancellations.get(guildId);
    if (cancelSpeech) cancelSpeech();
  }

  async connectToVoiceChannel(channel) {
    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false,
    });

    connection.on('error', (err) => {
      this.addLog('error', `Voice connection error (${channel.name}): ${err.message}`);
    });

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 10_000);
      this.activeVoice.set(channel.guild.id, {
        guildId: channel.guild.id,
        guildName: channel.guild.name,
        channelId: channel.id,
        channelName: channel.name,
      });
      this.setupListening(connection, channel.guild, channel);
      this.addLog('info', `Listening in voice channel "${channel.name}" en "${channel.guild.name}".`);
      this.emitStatus();
    } catch (err) {
      connection.destroy();
      this.activeVoice.delete(channel.guild.id);
      this.emitStatus();
      throw err;
    }
  }

  leaveGuildVoice(guildId) {
    this.stopSpeech(guildId);
    const connection = getVoiceConnection(guildId);
    if (connection) connection.destroy();
    const prev = this.activeVoice.get(guildId);
    this.activeVoice.delete(guildId);
    for (const [key, session] of this.reentrySessions) {
      if (session.guildId === guildId) this.clearReentrySession(key);
    }
    if (prev) {
      this.addLog('info', `Left voice channel "${prev.channelName}".`);
    }
    this.emitStatus();
    return this.getStatusSnapshot();
  }

  getVoiceUserKey(guildId, userId) {
    return `${guildId}:${userId}`;
  }

  handleVoiceStateUpdate(oldState, newState) {
    const userId = newState.id || oldState.id || newState.member?.id || oldState.member?.id;
    const guildId = newState.guild?.id || oldState.guild?.id;
    if (userId && guildId) {
      const key = this.getVoiceUserKey(guildId, userId);
      const oldChannelId = oldState.channelId;
      const newChannelId = newState.channelId;

      if (!oldChannelId && newChannelId && this.rekickEligibleUsers.has(key)) {
        this.clearReentrySession(key);
        this.reentrySessions.set(key, {
          guildId,
          userId,
          channelId: newChannelId,
          joinedAt: Date.now(),
          triggerCount: 0,
          kickPending: false,
          kickTimer: null,
        });
        this.addLog('info', `Voice rejoin detected for ${newState.member?.displayName || userId}. The next rule match will disconnect this member.`);
      } else if (oldChannelId && !newChannelId) {
        this.clearReentrySession(key);
      } else if (newChannelId && oldChannelId !== newChannelId) {
        const session = this.reentrySessions.get(key);
        if (session) session.channelId = newChannelId;
      }
    }

    this.emitStatus();
  }

  clearReentrySession(key) {
    const session = this.reentrySessions.get(key);
    if (session && session.kickTimer) clearTimeout(session.kickTimer);
    this.reentrySessions.delete(key);
  }

  handleMatchedTrigger(transcript, lang, match, memberInfo, guild, channel, detectionCount = 1) {
    const key = this.getVoiceUserKey(guild.id, memberInfo.userId);
    const session = this.reentrySessions.get(key);
    if (!session) {
      this.moderateUser(transcript, lang, match, memberInfo, guild, channel).catch((err) => {
        this.addLog('error', `Could not apply the voice moderation action: ${err.message}`);
      });
      return null;
    }

    session.triggerCount = Math.min(
      REENTRY_KICK_THRESHOLD,
      session.triggerCount + detectionCount
    );
    this.addLog('info', `Match ${session.triggerCount}/${REENTRY_KICK_THRESHOLD} after rejoin by ${memberInfo.displayName}.`);
    if (session.kickPending || session.triggerCount < REENTRY_KICK_THRESHOLD) {
      return {
        reentryCount: session.triggerCount,
        reentryThreshold: REENTRY_KICK_THRESHOLD,
        reentryKickPending: session.kickPending,
      };
    }

    session.kickPending = true;
    const kick = () => {
      if (this.reentrySessions.get(key) !== session) return;
      session.kickTimer = null;
      this.moderateUser(transcript, lang, match, memberInfo, guild, channel).catch((err) => {
        this.addLog('error', `Could not apply the voice moderation action: ${err.message}`);
      });
    };
    kick();
    return {
      reentryCount: session.triggerCount,
      reentryThreshold: REENTRY_KICK_THRESHOLD,
      reentryKickPending: true,
    };
  }

  setupListening(connection, guild, channel) {
    const receiver = connection.receiver;
    const activeUsers = new Set();

    receiver.speaking.on('start', (userId) => {
      this.whisperStats.totalSpeakingStarts++;
      if (activeUsers.has(userId)) return;
      activeUsers.add(userId);

      let opusStream;
      try {
        opusStream = receiver.subscribe(userId, {
          end: { behavior: EndBehaviorType.AfterSilence, duration: 600 },
        });
      } catch (err) {
        activeUsers.delete(userId);
        this.addLog('warn', `Could not subscribe to audio from ${userId}: ${err.message}`);
        return;
      }
      opusStream.once('close', () => activeUsers.delete(userId));

      const decoder = new prism.opus.Decoder({ rate: 16000, channels: 1, frameSize: 960 });

      opusStream.on('error', (err) => {
        this.addLog('warn', `Opus stream error (${userId}): ${err.message}`);
      });
      decoder.on('error', (err) => {
        this.addLog('warn', `Audio decoder error (${userId}): ${err.message}`);
      });

      const pcmStream = opusStream.pipe(decoder);
      this.saveAndTranscribe(pcmStream, userId, guild, channel);
    });
  }

  saveAndTranscribe(pcmStream, userId, guild, channel) {
    fs.mkdirSync(TMP_DIR, { recursive: true });

    let pending = Buffer.alloc(0);
    let segmentFrames = [];
    let silentFrames = 0;
    let finished = false;

    const finalizeSegment = () => {
      if (segmentFrames.length === 0) return;
      const pcm = Buffer.concat(segmentFrames);
      segmentFrames = [];
      silentFrames = 0;
      const filename = path.join(
        TMP_DIR,
        `${userId}_${Date.now()}_${this.audioSegmentSequence++}.wav`
      );

      try {
        fs.writeFileSync(filename, createPcmWav(pcm));
        this.whisperStats.totalAudioSegments++;
        this.enqueueWhisper(filename, userId, guild, channel);
      } catch (err) {
        this.addLog('error', `Could not save an audio segment (${userId}): ${err.message}`);
      }
    };

    const processFrame = (frame) => {
      const speech = pcmFrameHasSpeech(frame);
      if (segmentFrames.length === 0) {
        if (speech) {
          segmentFrames.push(Buffer.from(frame));
        }
        return;
      }

      segmentFrames.push(Buffer.from(frame));
      silentFrames = speech ? 0 : silentFrames + 1;
      if (
        silentFrames >= PHRASE_SILENCE_FRAMES ||
        segmentFrames.length >= MAX_SPEECH_SEGMENT_FRAMES
      ) {
        finalizeSegment();
      }
    };

    const finish = () => {
      if (finished) return;
      finished = true;
      if (pending.length > 0) {
        const finalFrame = Buffer.alloc(PCM_FRAME_BYTES);
        pending.copy(finalFrame);
        processFrame(finalFrame);
        pending = Buffer.alloc(0);
      }
      finalizeSegment();
    };

    pcmStream.on('data', (chunk) => {
      const data = Buffer.concat([pending, chunk]);
      let offset = 0;
      while (offset + PCM_FRAME_BYTES <= data.length) {
        processFrame(data.subarray(offset, offset + PCM_FRAME_BYTES));
        offset += PCM_FRAME_BYTES;
      }
      pending = Buffer.from(data.subarray(offset));
    });
    pcmStream.once('end', finish);
    pcmStream.once('error', (err) => {
      this.addLog('warn', `PCM stream error (${userId}): ${err.message}`);
      finish();
    });
  }

  enqueueWhisper(filename, userId, guild, channel) {
    if (this.alreadyProcessed.has(filename)) return;
    this.alreadyProcessed.add(filename);
    if (this.alreadyProcessed.size > 500) {
      const first = this.alreadyProcessed.values().next().value;
      this.alreadyProcessed.delete(first);
    }

    const speechCheck = analyzeWavSpeech(filename);
    if (!speechCheck.ok) {
      this.whisperStats.totalRejectedAudio++;
      fs.unlink(filename, () => {});
      return;
    }

    const shared = {
      pending: 2,
      moderated: false,
      generation: this.whisperRunGeneration,
      translations: {},
      memberInfo: null,
      moderationMatch: null,
      reentrySession: this.reentrySessions.get(this.getVoiceUserKey(guild.id, userId)) || null,
      reentryMatches: {},
    };
    const jobs = ['en', 'es'].map((lang) => ({
      filename,
      userId,
      guild,
      channel,
      lang,
      model: lang === 'en' ? WHISPER_PATHS.modelEn : WHISPER_PATHS.modelEs,
      shared,
    }));

    this.queueWhisperJobs(jobs);
    this.processQueue();
  }

  queueWhisperJobs(jobs) {
    for (const job of jobs) {
      if (this.whisperQueue.length >= MAX_QUEUE_SIZE) {
        const dropped = this.whisperQueue.shift();
        this.whisperStats.totalDropped++;
        this.completeWhisperJob(dropped);
        this.addLog('warn', `Queue full. Dropping older audio from ${dropped.userId}`);
      }
      this.whisperQueue.push(job);
    }
  }

  completeWhisperJob(job) {
    const { shared } = job;
    if (!shared.translations[job.lang]) {
      shared.translations[job.lang] = { text: '', durationMs: 0 };
    }

    shared.pending--;
    if (shared.pending > 0) return;

    this.applyQueuedReentryModeration(shared, job);

    try {
      const { en, es } = shared.translations;
      const text = [
        en && en.text ? `EN: ${en.text}` : '',
        es && es.text ? `ES: ${es.text}` : '',
      ].filter(Boolean).join('\n');

      if (
        shared.generation === this.whisperRunGeneration &&
        text &&
        shared.memberInfo
      ) {
        const { memberInfo } = shared;
        const moderation = shared.moderationMatch;
        this.pushChat({
          kind: 'voice',
          isBot: false,
          userId: memberInfo.userId,
          username: memberInfo.username,
          displayName: memberInfo.displayName,
          avatarUrl: memberInfo.avatarUrl,
          guildId: job.guild.id,
          guildName: job.guild.name,
          channelId: job.channel.id,
          channelName: job.channel.name,
          text,
          translations: shared.translations,
          triggered: Boolean(moderation),
          matchedWord: moderation ? moderation.match.matchedText : null,
          matchedWords: moderation
            ? (moderation.matches || [moderation.match]).map((match) => match.matchedText)
            : [],
          reentryCount: moderation ? moderation.reentryCount : null,
          reentryThreshold: moderation ? moderation.reentryThreshold : null,
          reentryKickPending: moderation ? moderation.reentryKickPending : false,
          ruleLabel: moderation ? moderation.match.ruleLabel : null,
        });
      }
    } finally {
      fs.unlink(job.filename, () => {});
      this.moderatedClips.delete(job.filename);
    }
  }

  applyQueuedReentryModeration(shared, job) {
    const session = shared.reentrySession;
    if (!session) return;

    const bestResult = Object.values(shared.reentryMatches)
      .filter((result) => result.matches.length > 0)
      .sort((a, b) => b.matches.length - a.matches.length)[0];
    if (!bestResult) return;

    const match = bestResult.matches[0];
    shared.moderated = true;
    shared.moderationMatch = {
      match,
      matches: bestResult.matches,
      text: bestResult.text,
      lang: bestResult.lang,
      reentryCount: session.triggerCount,
      reentryThreshold: REENTRY_KICK_THRESHOLD,
      reentryKickPending: session.kickPending,
    };

    const key = this.getVoiceUserKey(session.guildId, session.userId);
    if (this.reentrySessions.get(key) !== session) return;
    const progress = this.handleMatchedTrigger(
      bestResult.text,
      bestResult.lang,
      match,
      shared.memberInfo,
      job.guild,
      job.channel,
      bestResult.matches.length
    );
    if (progress) Object.assign(shared.moderationMatch, progress);
  }

  processQueue() {
    while (
      this.activeWhisperCount < this.maxConcurrentWhisper &&
      this.whisperQueue.length > 0
    ) {
      const job = this.whisperQueue.shift();
      this.activeWhisperCount++;
      const generation = this.whisperRunGeneration;
      this.processWhisperJob(job, generation)
        .catch((err) => {
          this.addLog('error', `Whisper processing failed (${job.lang}): ${err.message}`);
        })
        .finally(() => {
          this.completeWhisperJob(job);
          this.activeWhisperCount--;
          this.processQueue();
        });
    }
  }

  async processWhisperJob(job, generation) {
    const startedAt = Date.now();
    let text = '';
    let failed = false;
    const pool = this.whisperPool;

    try {
      if (pool) {
        try {
          text = await pool.transcribe(job.lang, job.filename);
        } catch (err) {
          if (generation !== this.whisperRunGeneration) throw err;
          this.addLog(
            'warn',
            `Persistent Whisper failed (${job.lang}). Retrying with whisper-cli: ${err.message}`
          );
          text = await this.transcribeWithCli(job);
        }
      } else {
        text = await this.transcribeWithCli(job);
      }
    } catch (err) {
      failed = true;
      if (generation === this.whisperRunGeneration) {
        this.addLog('error', `Whisper inference failed (${job.lang}): ${err.message}`);
      }
    }

    const durationMs = Date.now() - startedAt;
    this.whisperStats.totalProcessed++;
    this.whisperStats.lastDurationMs = durationMs;
    this.whisperStats.totalDurationMs += durationMs;
    if (generation !== this.whisperRunGeneration) return;

    const detectedLang = job.lang;
    const matches = findMatchedTriggers(text);
    const match = matches[0];
    if (text && !isLikelyHallucination(text, Boolean(match))) {
      job.shared.translations[detectedLang] = { text, durationMs };
      job.shared.memberInfo = await this.resolveMemberInfo(job.guild, job.userId);

      if (match && job.shared.reentrySession) {
        job.shared.reentryMatches[detectedLang] = {
          text,
          lang: detectedLang,
          matches: matches.length > 0 ? matches : [match],
        };
      } else if (match && !job.shared.moderated) {
        job.shared.moderated = true;
        const allMatches = matches.length > 0 ? matches : [match];
        job.shared.moderationMatch = { match, matches: allMatches, text, lang: detectedLang };
        this.handleMatchedTrigger(
          text,
          detectedLang,
          match,
          job.shared.memberInfo,
          job.guild,
          job.channel,
          allMatches.length
        );
      }
    } else if (text) {
      this.addLog('info', `Filtered a possible Whisper hallucination (${detectedLang}): "${text}"`);
    } else if (!failed) {
      this.addLog('warn', `Whisper returned an empty transcript (${job.lang}).`);
    }
  }

  transcribeWithCli(job) {
    const args = [
      '-m', job.model,
      '-f', job.filename,
      '-nt',
      '-t', String(WHISPER_THREADS),
      '--temperature', '0',
      '-bs', '1',
      '-bo', '1',
      '-mc', '0',
      '-nf',
      '-sns',
      '-nth', '0.45',
      '-lpt', '-1.0',
      '-l', job.lang,
    ];
    if (process.env.WHISPER_SERVER_BACKEND === 'cpu') args.push('--no-gpu');
    const { DISCORD_TOKEN, ...env } = process.env;
    const execOpts = { timeout: WHISPER_TIMEOUT_MS, windowsHide: true, env };
    if (process.platform !== 'win32' && path.isAbsolute(WHISPER_PATHS.bin)) {
      const binDir = path.dirname(WHISPER_PATHS.bin);
      execOpts.env = {
        ...env,
        LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH
          ? `${binDir}:${process.env.LD_LIBRARY_PATH}`
          : binDir,
      };
    }

    return new Promise((resolve, reject) => {
      const child = execFile(WHISPER_PATHS.bin, args, execOpts, (err, stdout) => {
        this.cliWhisperProcesses.delete(child);
        if (err) {
          reject(err);
          return;
        }
        resolve(stdout.trim());
      });
      this.cliWhisperProcesses.add(child);
      child.once('close', () => this.cliWhisperProcesses.delete(child));
      if (this.lowResourceMode) this.applyWhisperProcessPriority();
    });
  }

  async moderateUser(transcript, lang, match, memberInfo, guild, channel) {
    if (this.moderationMode !== 'disconnect') return;

    let status = 'not_in_voice';
    let errorMsg = null;

    try {
      const member = await guild.members.fetch(memberInfo.userId);
      if (this.moderationMode !== 'disconnect') return;
      if (member.voice?.channelId === channel.id) {
        await member.voice.disconnect(`Voice disconnect: rule match (${match.matchedText})`);
        status = 'kicked';
        const key = this.getVoiceUserKey(guild.id, memberInfo.userId);
        this.rekickEligibleUsers.add(key);
        this.clearReentrySession(key);
        this.addLog('warn', `Disconnected from "${channel.name}": ${memberInfo.displayName} (@${memberInfo.username}) · Rule: "${match.matchedText}"`);
      } else {
        status = 'not_in_voice';
      }
    } catch (err) {
      status = 'failed';
      errorMsg = err.message;
      this.addLog('error', `Could not disconnect ${memberInfo.displayName}: ${err.message}`);
    }

    const record = addKickRecord({
      userId: memberInfo.userId,
      username: memberInfo.username,
      displayName: memberInfo.displayName,
      avatarUrl: memberInfo.avatarUrl,
      guildId: guild.id,
      guildName: guild.name,
      channelId: channel.id,
      channelName: channel.name,
      lang,
      transcript,
      matchedWord: match.matchedText,
      ruleLabel: match.ruleLabel,
      rulePattern: match.rulePattern,
      status,
      error: errorMsg,
    });

    this.emit('kick', record);
    return record;
  }
}

module.exports = {
  ModBot,
  resolveWhisperPaths,
  WHISPER_PATHS,
  analyzeWavSpeech,
  isLikelyHallucination,
  scalePcm16Volume,
};
