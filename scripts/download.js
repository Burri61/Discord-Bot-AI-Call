const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { dirname } = require('node:path');

async function download(url, dest, digest) {
  fs.mkdirSync(dirname(dest), { recursive: true });
  const temp = dest + '.' + randomUUID() + '.part';
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1800000) });
    if (!response.ok) throw Error('Download failed: HTTP ' + response.status);
    const hash = createHash('sha256');
    let bytes = 0, last = 0;
    await pipeline(response.body, async function* (stream) {
      for await (const chunk of stream) {
        bytes += chunk.length;
        if (bytes - last >= 50 * 1024 ** 2) {
          console.log(Math.floor(bytes / 1024 ** 2) + ' MiB received');
          last = bytes;
        }
        hash.update(chunk);
        yield chunk;
      }
    }, fs.createWriteStream(temp, { flags: 'wx' }));
    if (hash.digest('hex') !== digest) throw Error('Checksum mismatch for ' + dest);
    fs.renameSync(temp, dest);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
module.exports = { download };
