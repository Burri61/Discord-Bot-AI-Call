const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(process.env.BOT_DATA_DIR || path.join(__dirname, '..', 'data'));
const HISTORY_FILE = path.join(DATA_DIR, 'kick-history.json');

function loadHistory() {
  try {
    if (!fs.existsSync(HISTORY_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(records) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(records, null, 2), 'utf8');
}

function addKickRecord(entry) {
  const records = loadHistory();
  const record = {
    id: `kick-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  records.unshift(record);
  if (records.length > 1000) records.length = 1000;
  saveHistory(records);
  return record;
}

function clearHistory() {
  saveHistory([]);
  return [];
}

function getHistorySummary() {
  const records = loadHistory();
  const byUserMap = new Map();

  for (const rec of records) {
    const key = rec.userId;
    if (!byUserMap.has(key)) {
      byUserMap.set(key, {
        userId: rec.userId,
        username: rec.username || rec.userId,
        displayName: rec.displayName || rec.username || rec.userId,
        avatarUrl: rec.avatarUrl || null,
        totalKicks: 0,
        lastKickAt: rec.timestamp,
        reasons: [],
        records: [],
      });
    }
    const group = byUserMap.get(key);
    if (rec.status === 'kicked') group.totalKicks++;
    if (rec.displayName && group.displayName === group.userId) group.displayName = rec.displayName;
    if (rec.avatarUrl && !group.avatarUrl) group.avatarUrl = rec.avatarUrl;
    if (rec.matchedWord && !group.reasons.includes(rec.matchedWord)) {
      group.reasons.push(rec.matchedWord);
    }
    group.records.push(rec);
  }

  return {
    records,
    byUser: Array.from(byUserMap.values()).sort((a, b) => b.totalKicks - a.totalKicks || b.lastKickAt.localeCompare(a.lastKickAt)),
  };
}

module.exports = {
  addKickRecord,
  clearHistory,
  getHistorySummary,
};
