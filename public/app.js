const state = {
  bot: { status: 'offline', guilds: [], activeVoice: [] },
  chat: [],
  history: { records: [], byUser: [] },
  triggers: [],
  logs: [],
  metrics: null,
  chatFilter: 'all',
  chatSearch: '',
  historyView: 'by-user',
  historySearch: '',
  triggerSearch: '',
};

let joiningVoiceChannelKey = null;
let ttsBusy = false;

const el = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatDateTime(iso) {
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatUptime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function showToast(message, type = 'info') {
  const container = el('toast-container');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  container.appendChild(node);
  setTimeout(() => node.remove(), 3500);
}

async function api(path, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null || method === 'POST') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error HTTP ${res.status}`);
  return data;
}

function renderAvatar(avatarUrl, displayName) {
  if (avatarUrl) {
    return `<div class="avatar"><img src="${escapeHtml(avatarUrl)}" alt="" loading="lazy" /></div>`;
  }
  const initial = escapeHtml((displayName || '?').trim().charAt(0).toUpperCase());
  return `<div class="avatar">${initial}</div>`;
}

function renderOccupiedVoiceChannels() {
  const container = el('occupied-voice-channels');
  const guilds = (state.bot.guilds || [])
    .map((guild) => ({
      ...guild,
      occupiedChannels: (guild.voiceChannels || []).filter((channel) => {
        const normalizedName = channel.name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        return normalizedName !== 'maricon channel' && (channel.members || []).length > 0;
      }),
    }))
    .filter((guild) => guild.occupiedChannels.length > 0);

  if (guilds.length === 0) {
    container.innerHTML = '<p class="hint">No one is in an active voice channel.</p>';
    return;
  }

  container.innerHTML = guilds.map((guild) => `
    <div class="voice-guild">
      <div class="voice-guild-name">${escapeHtml(guild.name)}</div>
      ${guild.occupiedChannels.map((channel) => {
        const isConnected = guild.connectedChannelId === channel.id;
        const isJoining = joiningVoiceChannelKey === `${guild.id}:${channel.id}`;
        const actionLabel = isJoining ? 'Joining…' : isConnected ? 'Connected' : 'Join';
        return `
          <section class="voice-room">
          <button
            type="button"
            class="voice-room-join${isConnected ? ' is-connected' : ''}${isJoining ? ' is-joining' : ''}"
            data-guild-id="${escapeHtml(guild.id)}"
            data-channel-id="${escapeHtml(channel.id)}"
            data-channel-name="${escapeHtml(channel.name)}"
            aria-label="${isConnected ? 'The bot is already connected to' : 'Join the bot to'} ${escapeHtml(channel.name)}"
            ${isConnected || joiningVoiceChannelKey ? 'disabled' : ''}
          >
            <svg class="voice-room-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 9v6h4l5 4V5L7 9H3z"></path>
              <path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11"></path>
            </svg>
            <span class="voice-room-name">${escapeHtml(channel.name)}</span>
            <span class="voice-room-count">${(channel.members || []).length}</span>
            <span class="voice-room-action">${actionLabel}</span>
          </button>
          <div class="voice-room-members">
            ${(channel.members || []).map((member) => `
              <div class="voice-member" title="${escapeHtml(member.username)}">
                ${member.avatarUrl
                  ? `<img class="voice-member-avatar" src="${escapeHtml(member.avatarUrl)}" alt="" loading="lazy" />`
                  : `<span class="voice-member-avatar voice-member-initial">${escapeHtml((member.displayName || '?').trim().charAt(0).toUpperCase())}</span>`}
                <span class="voice-member-name">${escapeHtml(member.displayName)}</span>
              </div>
            `).join('')}
          </div>
        </section>
        `;
      }).join('')}
    </div>
  `).join('');
}

function renderBotStatus() {
  const b = state.bot;
  const pill = el('bot-status-pill');
  const statusText = el('bot-status-text');
  const identity = el('bot-identity');
  const toggleBtn = el('btn-toggle-bot');
  const voicePill = el('active-voice-pill');
  el('moderation-select').value = b.moderationMode;
  el('mode-help').textContent = b.moderationMode === 'disconnect'
    ? 'Active in all monitored channels. Requires Move Members.'
    : 'Test a phrase in Rules first. Nobody will be disconnected.';
  el('token-form').classList.toggle('hidden', ['online', 'connecting'].includes(b.status));
  el('setup').open = !b.hasToken || b.status === 'error' || (b.status === 'online' && !b.guilds.length);
  const invite = el('invite');
  invite.classList.toggle('hidden', !b.applicationId);
  if (b.applicationId) invite.href = 'https://discord.com/oauth2/authorize?scope=bot&permissions=3148800&client_id=' + encodeURIComponent(b.applicationId);
  el('moderation-mode').textContent = b.moderationMode === 'disconnect'
    ? 'Matches can disconnect members from voice.'
    : 'Observation mode · matches are flagged in the live feed.';
  el('low-resource-mode').checked = Boolean(
    b.whisper && b.whisper.lowResourceMode
  );

  pill.className = `status-pill ${b.status}`;
  const labels = {
    offline: 'Offline',
    connecting: 'Connecting…',
    online: 'Online',
    error: 'Error',
  };
  statusText.textContent = labels[b.status] || b.status;

  if (b.status === 'online') {
    identity.textContent = b.botTag || 'Bot connected';
    toggleBtn.textContent = 'Stop bot';
    toggleBtn.className = 'btn btn-danger';
  } else if (b.status === 'connecting') {
    identity.textContent = 'Connecting to Discord…';
    toggleBtn.textContent = 'Connecting…';
    toggleBtn.className = 'btn btn-ghost';
  } else {
    identity.textContent = b.lastError ? `Error: ${b.lastError}` : 'Bot stopped';
    toggleBtn.textContent = 'Connect bot';
    toggleBtn.className = 'btn btn-primary';
  }

  if (b.activeVoice && b.activeVoice.length > 0) {
    const active = b.activeVoice[0];
    voicePill.textContent = `Listening: ${active.channelName} (${active.guildName})`;
    voicePill.classList.remove('hidden');
  } else {
    voicePill.classList.add('hidden');
  }

  renderGuildControls();
  renderOccupiedVoiceChannels();
}

function renderGuildControls() {
  const guildSelect = el('guild-select');
  const channelSelect = el('channel-select');
  const joinBtn = el('btn-join-voice');
  const leaveBtn = el('btn-leave-voice');
  const guilds = state.bot.guilds || [];

  const prevGuild = guildSelect.value;
  guildSelect.innerHTML = '';

  if (guilds.length === 0) {
    guildSelect.innerHTML = '<option value="">No servers available</option>';
    channelSelect.innerHTML = '<option value="">Connect the bot first</option>';
    joinBtn.disabled = true;
    leaveBtn.classList.add('hidden');
    renderTtsControls();
    return;
  }

  for (const g of guilds) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    guildSelect.appendChild(opt);
  }
  if (prevGuild && guilds.some((g) => g.id === prevGuild)) {
    guildSelect.value = prevGuild;
  }

  const selectedGuild = guilds.find((g) => g.id === guildSelect.value) || guilds[0];
  const prevChannel = channelSelect.value;
  channelSelect.innerHTML = '';

  if (!selectedGuild || selectedGuild.voiceChannels.length === 0) {
    channelSelect.innerHTML = '<option value="">No voice channels</option>';
    joinBtn.disabled = true;
  } else {
    for (const ch of selectedGuild.voiceChannels) {
      const opt = document.createElement('option');
      opt.value = ch.id;
      opt.textContent = `${ch.name} (${ch.memberCount} connected)`;
      channelSelect.appendChild(opt);
    }
    if (selectedGuild.connectedChannelId) {
      channelSelect.value = selectedGuild.connectedChannelId;
    } else if (prevChannel && selectedGuild.voiceChannels.some((c) => c.id === prevChannel)) {
      channelSelect.value = prevChannel;
    }
    joinBtn.disabled = false;
  }

  if (selectedGuild && selectedGuild.connectedChannelId) {
    leaveBtn.classList.remove('hidden');
    joinBtn.textContent = 'Switch channel';
  } else {
    leaveBtn.classList.add('hidden');
    joinBtn.textContent = 'Join and listen';
  }
  renderTtsControls();
}

function renderTtsControls() {
  const active = (state.bot.activeVoice || [])
    .find((voice) => voice.guildId === el('guild-select').value);
  const hasText = Boolean(el('tts-text').value.trim());
  const button = el('btn-tts-speak');
  button.disabled = !active || !hasText || ttsBusy;
  el('tts-char-count').textContent = `${el('tts-text').value.length}/500`;
  el('tts-status').textContent = ttsBusy
    ? 'Generating and playing speech…'
    : active
    ? `Playback channel: «${active.channelName}».`
    : 'Join a voice channel to play speech.';
}

function renderChat() {
  const feed = el('chat-feed');
  const query = state.chatSearch.trim().toLowerCase();

  const filtered = state.chat.filter((item) => {
    if (state.chatFilter === 'voice' && item.kind !== 'voice') return false;
    if (state.chatFilter === 'text' && item.kind !== 'text') return false;
    if (state.chatFilter === 'triggered' && !item.triggered) return false;
    if (query) {
      const translations = item.translations
        ? Object.values(item.translations).map((translation) => translation.text || '').join(' ')
        : '';
      const matchedWords = Array.isArray(item.matchedWords) ? item.matchedWords.join(' ') : '';
      const hay = `${item.displayName} ${item.username} ${item.text || ''} ${translations} ${item.channelName} ${item.matchedWord || ''} ${matchedWords}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  el('badge-chat').textContent = state.chat.length;

  if (filtered.length === 0) {
    feed.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">No activity yet</div>
        <div class="empty-desc">Connect the bot to see messages, then join a voice channel to see transcripts.</div>
      </div>`;
    return;
  }

  feed.innerHTML = filtered
    .map((m) => {
      const kindTag = m.kind === 'voice'
        ? `<span class="tag tag-voice">Voz · ${escapeHtml(m.channelName || '')}</span>`
        : `<span class="tag tag-text">Texto · ${escapeHtml(m.channelName || '')}</span>`;
      const botTag = m.isBot ? '<span class="tag tag-bot">BOT</span>' : '';
      const langTag = m.lang && !m.translations
        ? `<span class="tag tag-lang">${escapeHtml(m.lang)}</span>`
        : '';
      const kickTag = m.triggered
        ? Number.isFinite(m.reentryCount)
          ? `<span class="tag tag-kick">${m.reentryKickPending ? 'DISCONNECT PENDING' : 'MATCH'} ${m.reentryCount}/${m.reentryThreshold}</span>`
          : '<span class="tag tag-kick">EXPULSADO</span>'
        : '';
      const duration = m.durationMs && !m.translations ? ` · ${m.durationMs} ms` : '';
      const matchedWords = Array.isArray(m.matchedWords) && m.matchedWords.length > 0
        ? m.matchedWords
        : [m.matchedWord || m.ruleLabel].filter(Boolean);
      const reasonLine = m.triggered
        ? `<div class="chat-reason">Motivo${matchedWords.length === 1 ? '' : 's'} detectado${matchedWords.length === 1 ? '' : 's'}: "${matchedWords.map(escapeHtml).join('", "')}"</div>`
        : '';
      const transcriptContent = m.kind === 'voice' && m.translations
        ? `<div class="chat-translations">${['en', 'es'].map((lang) => {
            const translation = m.translations[lang] || {};
            const translationDuration = translation.durationMs
              ? ` · ${translation.durationMs} ms`
              : '';
            const text = translation.text
              ? escapeHtml(translation.text)
              : '<span class="chat-translation-empty">Sin resultado</span>';
            return `
              <div class="chat-translation">
                <span class="chat-translation-label">${lang.toUpperCase()}${translationDuration}</span>
                <span class="chat-translation-text">${text}</span>
              </div>`;
          }).join('')}</div>`
        : `<div class="chat-text">${escapeHtml(m.text)}</div>`;

      return `
        <div class="chat-msg ${m.triggered ? 'triggered' : ''}">
          ${renderAvatar(m.avatarUrl, m.displayName)}
          <div class="chat-body">
            <div class="chat-meta">
              <span class="chat-author">${escapeHtml(m.displayName || m.username)}</span>
              <span class="chat-handle">@${escapeHtml(m.username || m.userId)}</span>
              ${botTag}${kindTag}${langTag}${kickTag}
              <span class="chat-time">${formatTime(m.timestamp)}${duration}</span>
            </div>
            ${transcriptContent}
            ${reasonLine}
          </div>
        </div>`;
    })
    .join('');

  if (el('chat-autoscroll').checked) {
    feed.scrollTop = feed.scrollHeight;
  }
}

function renderHistory() {
  const container = el('history-container');
  const query = state.historySearch.trim().toLowerCase();
  const { records, byUser } = state.history;

  const kickedTotal = records.filter((r) => r.status === 'kicked').length;
  el('badge-kicks').textContent = records.length;
  el('stat-kicks-total').textContent = kickedTotal;
  el('stat-users-total').textContent = byUser.length;

  if (records.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">No disconnects recorded</div>
        <div class="empty-desc">Voice disconnect attempts and their matching transcripts appear here.</div>
      </div>`;
    return;
  }

  if (state.historyView === 'by-user') {
    const filteredUsers = byUser.filter((u) => {
      if (!query) return true;
      const hay = `${u.displayName} ${u.username} ${u.reasons.join(' ')} ${u.records.map((r) => r.transcript).join(' ')}`.toLowerCase();
      return hay.includes(query);
    });

    if (filteredUsers.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-title">No results</div></div>';
      return;
    }

    container.innerHTML = filteredUsers
      .map((u) => {
        const reasonPills = u.reasons
          .map((r) => `<span class="reason-pill">Rule: ${escapeHtml(r)}</span>`)
          .join('');

        const eventsHtml = u.records
          .map((rec) => {
            const statusLabel =
              rec.status === 'kicked'
                ? 'Disconnected'
                : rec.status === 'not_in_voice'
                ? 'Already left the channel'
                : `Error: ${rec.error || 'insufficient permissions'}`;
            return `
              <div class="kick-event-row">
                <div>
                  <div><strong>Rule:</strong> "${escapeHtml(rec.matchedWord)}" · <span class="tag tag-lang">${escapeHtml(rec.lang || '')}</span></div>
                  <div class="kick-event-quote">Transcript: "${escapeHtml(rec.transcript)}"</div>
                </div>
                <div class="kick-event-meta">
                  <div>${escapeHtml(statusLabel)}</div>
                  <div>${escapeHtml(rec.channelName || '')} · ${formatDateTime(rec.timestamp)}</div>
                </div>
              </div>`;
          })
          .join('');

        return `
          <div class="user-history-card">
            <div class="user-history-head">
              <div class="user-history-id">
                ${renderAvatar(u.avatarUrl, u.displayName)}
                <div>
                  <div class="chat-author">${escapeHtml(u.displayName)}</div>
                  <div class="chat-handle">@${escapeHtml(u.username)} · ID ${escapeHtml(u.userId)}</div>
                </div>
              </div>
              <span class="kick-count-badge">${u.totalKicks} ${u.totalKicks === 1 ? 'disconnect' : 'disconnects'}</span>
            </div>
            <div class="reason-pills">${reasonPills}</div>
            <div class="kick-events-list">${eventsHtml}</div>
          </div>`;
      })
      .join('');
    return;
  }

  // Timeline view
  const filteredRecords = records.filter((rec) => {
    if (!query) return true;
    const hay = `${rec.displayName} ${rec.username} ${rec.matchedWord} ${rec.transcript} ${rec.channelName}`.toLowerCase();
    return hay.includes(query);
  });

  container.innerHTML = filteredRecords
    .map((rec) => {
      const statusText = rec.status === 'kicked' ? 'Disconnected' : rec.status === 'not_in_voice' ? 'Not in the channel' : 'Error';
      return `
        <div class="user-history-card">
          <div class="user-history-head" style="margin-bottom:6px">
            <div class="user-history-id">
              ${renderAvatar(rec.avatarUrl, rec.displayName)}
              <div>
                <div class="chat-author">${escapeHtml(rec.displayName)} <span class="chat-handle">@${escapeHtml(rec.username)}</span></div>
                <div class="chat-handle">${escapeHtml(rec.guildName || '')} · ${escapeHtml(rec.channelName || '')} · ${formatDateTime(rec.timestamp)}</div>
              </div>
            </div>
            <span class="kick-count-badge">${escapeHtml(statusText)}</span>
          </div>
          <div class="kick-event-row">
            <div>
              <div><strong>Matched rule:</strong> "${escapeHtml(rec.matchedWord)}" (${escapeHtml(rec.lang || '')})</div>
              <div class="kick-event-quote">Transcript: "${escapeHtml(rec.transcript)}"</div>
            </div>
          </div>
        </div>`;
    })
    .join('');
}

function renderTriggers() {
  const grid = el('triggers-grid');
  const query = state.triggerSearch.trim().toLowerCase();
  el('badge-triggers').textContent = state.triggers.length;

  const filtered = state.triggers.filter((t) => !query || t.label.toLowerCase().includes(query));
  if (filtered.length === 0) {
    grid.innerHTML = state.triggers.length === 0
      ? '<div class="empty-state"><div class="empty-title">No rules configured</div><div class="empty-desc">Add a word, phrase, or regular expression.</div></div>'
      : '<div class="empty-state"><div class="empty-title">No rules match your search</div></div>';
    return;
  }
  grid.innerHTML = filtered
    .map((t) => {
      const delBtn = t.custom
        ? `<button class="trigger-del" data-id="${escapeHtml(t.id)}" aria-label="Remove rule: ${escapeHtml(t.label)}" title="Remove rule">&times;</button>`
        : '';
      return `
        <div class="trigger-chip ${t.custom ? 'custom' : ''}" title="${escapeHtml(t.pattern)}">
          <span class="trigger-label">${escapeHtml(t.label)}</span>
          ${delBtn}
        </div>`;
    })
    .join('');
}

function renderMetrics() {
  const m = state.metrics;
  if (!m) return;
  const systemVoice = el('tts-voice-select').querySelector('[value="windows"]');
  systemVoice.hidden = systemVoice.disabled = m.platform !== 'win32';

  el('m-bot-cpu').textContent = `${m.botCpuPercent}%`;
  el('bar-bot-cpu').style.width = `${Math.min(100, m.botCpuPercent)}%`;
  const whisperBackend = m.whisper.backend === 'vulkan'
    ? 'GPU Vulkan + CPU'
    : m.whisper.backend === 'cpu'
    ? 'CPU'
    : 'CLI';
  el('m-bot-cpu-sub').textContent = m.whisper.serverRunning
    ? `Node.js CPU · ${m.whisper.serverProcessCount} Whisper servers (${whisperBackend})`
    : m.whisper.activeCount > 0
    ? `Node.js CPU · ${m.whisper.activeCount} Whisper processes active`
    : 'Node.js CPU · Whisper idle';

  el('m-bot-ram').textContent = `${m.totalBotMemMb} MB`;
  el('bar-bot-ram').style.width = `${Math.min(100, Math.max(1, m.botRamSharePercent * 4))}%`;
  el('m-bot-ram-sub').textContent = `Node: ${m.botRssMb} MB · Whisper: ${m.whisperMemMb} MB`;

  el('m-whisper-queue').textContent = `${m.whisper.activeCount} / ${m.whisper.maxConcurrent} active`;
  el('m-whisper-sub').textContent = `Backend: ${whisperBackend} · Queue: ${m.whisper.queueLength}/${m.whisper.maxQueueSize} · Average: ${m.whisper.avgDurationMs} ms · Audio: ${m.whisper.totalAudioSegments} segments / ${m.whisper.totalSpeakingStarts} speaking starts · Filtered: ${m.whisper.totalRejectedAudio}`;

  el('m-sys-cpu').textContent = `${m.sysCpuPercent}%`;
  el('bar-sys-cpu').style.width = `${Math.min(100, m.sysCpuPercent)}%`;

  const gpu = m.gpu || { status: 'unavailable' };
  if (gpu.status === 'available') {
    const whisperGpuPercent = gpu.whisperUtilizationPercent;
    el('m-gpu-usage').textContent = Number.isFinite(whisperGpuPercent)
      ? `${whisperGpuPercent}%`
      : 'N/A';
    el('bar-gpu-usage').style.width = Number.isFinite(whisperGpuPercent)
      ? `${Math.min(100, whisperGpuPercent)}%`
      : '0%';
    el('m-gpu-sub').textContent = Number.isFinite(whisperGpuPercent)
      ? m.whisper.serverProcessCount > 0
        ? [gpu.vendor, whisperBackend, 'Whisper activity'].filter(Boolean).join(' · ')
        : 'Whisper is idle.'
      : 'Whisper GPU measurement pending or unavailable.';

    const system = gpu.systemUtilizationPercent;
    el('m-gpu-system').textContent = Number.isFinite(system) ? `${system}%` : 'N/A';
    el('bar-gpu-system').style.width = (system || 0) + '%';
    el('m-gpu-system-sub').textContent = Number.isFinite(system)
      ? 'GPU activity across all applications.' : 'Driver does not report total GPU use.';
  } else if (gpu.status === 'sampling') {
    el('m-gpu-usage').textContent = '…';
    el('bar-gpu-usage').style.width = '0%';
    el('m-gpu-sub').textContent = 'Reading GPU counters…';
    el('m-gpu-system').textContent = '…';
    el('bar-gpu-system').style.width = '0%';
    el('m-gpu-system-sub').textContent = 'Reading GPU counters…';
  } else {
    el('m-gpu-usage').textContent = 'N/A';
    el('bar-gpu-usage').style.width = '0%';
    el('m-gpu-sub').textContent = 'GPU telemetry is unavailable on this system.';
    el('m-gpu-system').textContent = 'N/A';
    el('bar-gpu-system').style.width = '0%';
    el('m-gpu-system-sub').textContent = 'GPU telemetry is unavailable on this system.';
  }

  const usedGb = (m.usedSysMemMb / 1024).toFixed(1);
  const totalGb = (m.totalSysMemMb / 1024).toFixed(1);
  el('m-sys-ram').textContent = `${usedGb} / ${totalGb} GB`;
  el('bar-sys-ram').style.width = `${Math.min(100, m.sysMemPercent)}%`;

  el('stat-uptime').textContent = formatUptime(m.uptimeSeconds);

  // Resources tab KPIs
  el('kpi-bot-cpu').textContent = `${m.botCpuPercent}%`;
  el('kpi-cores').textContent = `${m.cpuCores} logical CPUs · ${m.platformLabel || m.platform}`;
  el('kpi-bot-ram').textContent = `${m.totalBotMemMb} MB`;
  el('kpi-bot-ram-detail').textContent = `RSS: ${m.botRssMb} MB · Heap: ${m.botHeapMb} MB · Whisper: ${m.whisperMemMb} MB`;
  el('kpi-whisper-total').textContent = m.whisper.totalProcessed;
  el('kpi-whisper-perf').textContent = `Latest: ${m.whisper.lastDurationMs} ms · Average: ${m.whisper.avgDurationMs} ms · Dropped: ${m.whisper.totalDropped} · Filtered audio: ${m.whisper.totalRejectedAudio}`;
  el('kpi-sys-summary').textContent = `${m.sysCpuPercent}% CPU`;
  el('kpi-sys-ram').textContent = `Memory: ${usedGb} / ${totalGb} GB (${m.sysMemPercent}%)`;
}

function renderLogs() {
  const list = el('log-list');
  list.innerHTML = state.logs
    .map((l) => `<div class="log-entry ${escapeHtml(l.level)}">[${formatTime(l.timestamp)}] [${escapeHtml(l.level.toUpperCase())}] ${escapeHtml(l.message)}</div>`)
    .join('');
}

function setupEvents() {
  el('token-form').addEventListener('submit', async e => {
    e.preventDefault();
    const token = el('token').value.trim();
    el('token').value = '';
    e.submitter.disabled = true;
    try {
      state.bot = await api('/api/setup/token', 'POST', { token });
      renderBotStatus();
    } catch (err) { showToast(err.message, 'error'); }
    finally { e.submitter.disabled = false; }
  });
  el('moderation-select').addEventListener('change', async e => {
    const mode = e.target.value;
    if (mode === 'disconnect' && !confirm('Disconnect matching speakers in every monitored voice channel? Grant Move Members first.')) {
      e.target.value = state.bot.moderationMode;
      return;
    }
    e.target.disabled = true;
    try {
      state.bot = await api('/api/bot/moderation', 'POST', { mode });
      renderBotStatus();
    } catch (err) { e.target.value = state.bot.moderationMode; showToast(err.message, 'error'); }
    finally { e.target.disabled = false; }
  });
  el('install-voices').addEventListener('click', async e => {
    const button = e.target;
    button.disabled = true;
    button.textContent = 'Installing voices…';
    try {
      await api('/api/setup/voices', 'POST', {});
      button.textContent = 'Spanish voices installed';
    } catch (err) {
      button.disabled = false;
      button.textContent = 'Retry voice setup';
      showToast(err.message, 'error');
    }
  });
  // Tabs
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => {
        t.classList.remove('active');
        t.setAttribute('aria-pressed', String(t === btn));
      });
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      el(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // Chat filters
  el('chat-filters').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    document.querySelectorAll('#chat-filters .pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.chatFilter = pill.dataset.filter;
    renderChat();
  });

  el('chat-search').addEventListener('input', (e) => {
    state.chatSearch = e.target.value;
    renderChat();
  });

  el('low-resource-mode').addEventListener('change', async (e) => {
    const checkbox = e.currentTarget;
    checkbox.disabled = true;
    try {
      state.bot = await api('/api/bot/performance-mode', 'POST', {
        enabled: checkbox.checked,
      });
      renderBotStatus();
      showToast(
        checkbox.checked ? 'Game mode enabled.' : 'Game mode disabled.',
        'success'
      );
    } catch (err) {
      checkbox.checked = Boolean(state.bot.whisper && state.bot.whisper.lowResourceMode);
      showToast(err.message, 'error');
    } finally {
      checkbox.disabled = false;
    }
  });

  el('btn-clear-chat').addEventListener('click', () => {
    state.chat = [];
    renderChat();
  });

  // History view & search
  el('history-view-mode').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    document.querySelectorAll('#history-view-mode .pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.historyView = pill.dataset.view;
    renderHistory();
  });

  el('history-search').addEventListener('input', (e) => {
    state.historySearch = e.target.value;
    renderHistory();
  });

  el('btn-clear-history').addEventListener('click', async () => {
    if (!confirm('Clear all disconnect history?')) return;
    try {
      state.history = await api('/api/history', 'DELETE');
      renderHistory();
      showToast('History cleared.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Triggers
  el('trigger-search').addEventListener('input', (e) => {
    state.triggerSearch = e.target.value;
    renderTriggers();
  });

  el('add-trigger-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const wordInput = el('new-trigger-word');
    const regexCheck = el('new-trigger-regex');
    try {
      const data = await api('/api/triggers', 'POST', {
        word: wordInput.value,
        isRegex: regexCheck.checked,
      });
      state.triggers = data.triggers;
      wordInput.value = '';
      regexCheck.checked = false;
      renderTriggers();
      showToast('Rule added.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  el('triggers-grid').addEventListener('click', async (e) => {
    const btn = e.target.closest('.trigger-del');
    if (!btn) return;
    try {
      const data = await api(`/api/triggers/${encodeURIComponent(btn.dataset.id)}`, 'DELETE');
      state.triggers = data.triggers;
      renderTriggers();
      showToast('Rule removed.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Bot & Voice controls
  el('guild-select').addEventListener('change', () => {
    renderGuildControls();
  });

  el('tts-text').addEventListener('input', renderTtsControls);
  el('tts-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = el('tts-text').value.trim();
    const guildId = el('guild-select').value;
    if (!text || !guildId || ttsBusy) return;

    ttsBusy = true;
    renderTtsControls();
    try {
      const voice = el('tts-voice-select').value;
      const result = await api('/api/voice/speak', 'POST', { guildId, text, voice });
      showToast(`Speech played in «${result.channelName}».`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      ttsBusy = false;
      renderTtsControls();
    }
  });

  el('btn-toggle-bot').addEventListener('click', async () => {
    if (!state.bot.hasToken) {
      el('setup').open = true;
      el('token').focus();
      return;
    }
    try {
      if (state.bot.status === 'online') {
        state.bot = await api('/api/bot/stop', 'POST');
      } else {
        state.bot = await api('/api/bot/start', 'POST');
      }
      renderBotStatus();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  el('btn-restart-bot').addEventListener('click', async () => {
    try {
      state.bot = await api('/api/bot/restart', 'POST');
      renderBotStatus();
      showToast('Bot restarted.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  el('btn-join-voice').addEventListener('click', async () => {
    const guildId = el('guild-select').value;
    const channelId = el('channel-select').value;
    if (!guildId || !channelId) return;
    try {
      state.bot = await api('/api/voice/join', 'POST', { guildId, channelId });
      renderBotStatus();
      showToast('Bot joined the voice channel.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  el('occupied-voice-channels').addEventListener('click', async (e) => {
    const button = e.target.closest('.voice-room-join');
    if (!button || button.disabled || joiningVoiceChannelKey) return;

    const guildId = button.dataset.guildId;
    const channelId = button.dataset.channelId;
    const channelName = button.dataset.channelName;
    joiningVoiceChannelKey = `${guildId}:${channelId}`;
    renderOccupiedVoiceChannels();

    try {
      state.bot = await api('/api/voice/join', 'POST', { guildId, channelId });
      renderBotStatus();
      showToast(`Bot joined "${channelName}".`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      joiningVoiceChannelKey = null;
      renderOccupiedVoiceChannels();
    }
  });

  el('btn-leave-voice').addEventListener('click', async () => {
    const guildId = el('guild-select').value;
    if (!guildId) return;
    try {
      state.bot = await api('/api/voice/leave', 'POST', { guildId });
      renderBotStatus();
      showToast('Bot left the voice channel.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  el('btn-shutdown-app').addEventListener('click', async () => {
    if (!confirm('Stop the bot and exit?')) return;
    try {
      await api('/api/app/shutdown', 'POST');
      document.body.innerHTML = '<div style="display:grid;place-items:center;height:100vh;font-family:sans-serif;color:#cbd5e1">The app has stopped. You can close this window.</div>';
      window.close();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function connectSSE() {
  const es = new EventSource('/api/events');

  es.addEventListener('status', (e) => {
    state.bot = JSON.parse(e.data);
    renderBotStatus();
  });

  es.addEventListener('chat', (e) => {
    const msg = JSON.parse(e.data);
    state.chat.push(msg);
    if (state.chat.length > 300) state.chat.shift();
    renderChat();
  });

  es.addEventListener('kick', (e) => {
    const payload = JSON.parse(e.data);
    state.history = payload.history;
    renderHistory();
    if (payload.record && payload.record.status === 'kicked') {
      showToast(`Disconnected ${payload.record.displayName}: "${payload.record.matchedWord}"`, 'error');
    }
  });

  es.addEventListener('history', (e) => {
    state.history = JSON.parse(e.data);
    renderHistory();
  });

  es.addEventListener('triggers', (e) => {
    state.triggers = JSON.parse(e.data).triggers;
    renderTriggers();
  });

  es.addEventListener('metrics', (e) => {
    state.metrics = JSON.parse(e.data);
    renderMetrics();
  });

  es.addEventListener('log', (e) => {
    state.logs.unshift(JSON.parse(e.data));
    if (state.logs.length > 200) state.logs.length = 200;
    renderLogs();
  });
}

async function init() {
  setupEvents();
  try {
    const initial = await api('/api/state');
    state.bot = initial.bot;
    state.chat = initial.chat || [];
    state.history = initial.history || { records: [], byUser: [] };
    state.triggers = initial.triggers || [];
    state.logs = initial.logs || [];
    state.metrics = initial.metrics || null;

    renderBotStatus();
    renderChat();
    renderHistory();
    renderTriggers();
    renderMetrics();
    renderLogs();
  } catch (err) {
    showToast(`Could not load the dashboard: ${err.message}`, 'error');
  }
  connectSSE();
}

init();
