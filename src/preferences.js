const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function saveSetting(key, value, file = path.resolve(__dirname, '../.env')) {
  const valid = key === 'DISCORD_TOKEN'
    ? typeof value === 'string' && /^[A-Za-z0-9._-]{30,256}$/.test(value)
    : key === 'VOICE_MODERATION' && ['observe', 'disconnect'].includes(value);
  if (!valid) throw Error('Invalid setting. Check the mode or paste the bot token only.');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const lines = current.split(/\r?\n/).filter(line => !new RegExp('^\\s*(export\\s+)?' + key + '\\s*=').test(line));
  const next = (lines.join('\n').trimEnd() + '\n' + key + '=' + value + '\n').trimStart();
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, next, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
module.exports = { saveSetting };
