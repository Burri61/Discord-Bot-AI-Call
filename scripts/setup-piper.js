const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'whisper');
const runtime = path.join(root, 'piper-runtime');
const voices = path.join(root, 'voices');
const windows = process.platform === 'win32';
const python = windows ? path.join(runtime, 'Scripts', 'python.exe') : path.join(runtime, 'bin', 'python');
const voiceCatalog = {
  'es_ES-davefx-medium': 'es/es_ES/davefx/medium',
  'es_ES-sharvard-medium': 'es/es_ES/sharvard/medium',
};

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with code ${result.status}.`);
}

async function managedSetup() {
  const { download } = require('./download');
  const bin = path.join(root, 'bin', 'uv');
  const target = windows ? 'x86_64-pc-windows-msvc' : 'x86_64-unknown-linux-gnu';
  const file = 'uv-' + target + (windows ? '.zip' : '.tar.gz');
  const digest = windows ? '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f'
    : '5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9';
  const uv = windows ? path.join(bin, 'uv.exe') : path.join(bin, 'uv-' + target, 'uv');
  if (!existsSync(uv)) {
    await download('https://github.com/astral-sh/uv/releases/download/0.14.0/' + file, path.join(bin, file), digest);
    run(windows ? 'tar.exe' : 'tar', ['-xf', path.join(bin, file), '-C', bin]);
  }
  if (!existsSync(python)) run(uv, ['venv', '--python', '3.12', runtime]);
  run(uv, ['pip', 'install', '--python', python, '-r', path.join(root, 'piper', 'requirements.txt')]);
}

async function setup() {
  if (process.argv.includes('--managed')) await managedSetup();
  else {
    if (!existsSync(python)) {
      const launcher = process.env.PIPER_PYTHON
        ? [process.env.PIPER_PYTHON]
        : (windows ? ['py', '-3.12'] : ['python3']);
      run(launcher[0], [...launcher.slice(1), '-m', 'venv', runtime]);
    }
    run(python, ['-m', 'pip', 'install', '-r', path.join(root, 'piper', 'requirements.txt')]);
  }
  mkdirSync(voices, { recursive: true });

  for (const [id, catalogPath] of Object.entries(voiceCatalog)) {
    run(python, ['-m', 'piper_tts.download_voices', id, '--data-dir', voices]);
    const model = path.join(voices, `${id}.onnx`);
    if (!existsSync(model) || !existsSync(`${model}.json`)) {
      throw new Error(`The download for ${id} is incomplete.`);
    }

    const modelCard = path.join(voices, `${id}.MODEL_CARD`);
    if (!existsSync(modelCard)) {
      const url = `https://huggingface.co/rhasspy/piper-voices/raw/main/${catalogPath}/MODEL_CARD`;
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`Could not download the model card for ${id} (HTTP ${response.status}).`);
      writeFileSync(modelCard, await response.text());
    }
  }
  console.log('Piper voices installed.');
}

setup().catch((error) => {
  console.error(`Piper setup: ${error.message}`);
  process.exitCode = 1;
});
