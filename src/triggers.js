const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(process.env.BOT_DATA_DIR || path.join(__dirname, '..', 'data'));
const CUSTOM_TRIGGERS_FILE = path.join(DATA_DIR, 'custom-triggers.json');

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function loadCustomTriggers() {
  try {
    if (!fs.existsSync(CUSTOM_TRIGGERS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(CUSTOM_TRIGGERS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomTriggers(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CUSTOM_TRIGGERS_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function compileRules() {
  const customRaw = loadCustomTriggers();
  const custom = [];
  for (const item of customRaw) {
    if (typeof item?.word !== 'string' || !item.word.trim()) continue;
    try {
      // Preserve exact legacy expressions when importing a local Windows rules file.
      const legacy = typeof item.windowsPattern === 'string'
        ? item.windowsPattern.match(/^\/(.*)\/(i?)$/) : null;
      const regex = legacy ? new RegExp(legacy[1], legacy[2]) : item.isRegex
        ? new RegExp(item.word, 'i')
        : new RegExp('(?<![\\p{L}\\p{N}\\p{M}_])' + escapeRegex(item.word.trim()) + '(?![\\p{L}\\p{N}\\p{M}_])', 'iu');
      custom.push({
        id: item.id,
        label: item.word,
        pattern: regex.toString(),
        isRegex: Boolean(item.isRegex),
        custom: true,
        regex,
      });
    } catch {
      // Ignore malformed custom regex entries
    }
  }

  return custom;
}

let activeRules = compileRules();

function reloadRules() {
  activeRules = compileRules();
  return getRulesSummary();
}

function getRulesSummary() {
  return activeRules.map(({ id, label, pattern, custom, isRegex }) => ({
    id,
    label,
    pattern,
    custom,
    isRegex: Boolean(isRegex),
  }));
}

function addCustomTrigger(word, isRegex = false) {
  const clean = String(word || '').trim();
  if (!clean) throw new Error('Enter a word or pattern.');

  if (isRegex) {
    new RegExp(clean, 'i');
  }

  const list = loadCustomTriggers();
  const duplicate = list.some((item) => typeof item?.word === "string" && item.word.toLowerCase() === clean.toLowerCase() && Boolean(item.isRegex) === Boolean(isRegex));
  if (duplicate) throw new Error('This rule already exists.');

  list.push({
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    word: clean,
    isRegex: Boolean(isRegex),
    createdAt: new Date().toISOString(),
  });

  saveCustomTriggers(list);
  return reloadRules();
}

function removeCustomTrigger(id) {
  const list = loadCustomTriggers();
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) {
    throw new Error('Rule not found.');
  }
  saveCustomTriggers(next);
  return reloadRules();
}

function findMatchedTrigger(text) {
  if (!text) return null;
  for (const rule of activeRules) {
    const match = text.match(rule.regex);
    if (match?.[0]) {
      return {
        matchedText: match[0],
        ruleLabel: rule.label,
        rulePattern: rule.pattern,
      };
    }
  }
  return null;
}

function findMatchedTriggers(text) {
  if (!text) return [];

  const candidates = [];
  for (const rule of activeRules) {
    const flags = rule.regex.flags.includes('g') ? rule.regex.flags : `${rule.regex.flags}g`;
    const regex = new RegExp(rule.regex.source, flags);
    for (const match of text.matchAll(regex)) {
      if (!match[0]) continue;
      candidates.push({
        start: match.index,
        end: match.index + match[0].length,
        matchedText: match[0],
        ruleLabel: rule.label,
        rulePattern: rule.pattern,
      });
    }
  }

  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const matches = [];
  for (const candidate of candidates) {
    const overlaps = matches.some(
      (match) => candidate.start < match.end && match.start < candidate.end
    );
    if (!overlaps) matches.push(candidate);
  }

  return matches.map(({ start, end, ...match }) => match);
}

module.exports = {
  getRulesSummary,
  addCustomTrigger,
  removeCustomTrigger,
  reloadRules,
  findMatchedTrigger,
  findMatchedTriggers,
};
