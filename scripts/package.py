"""Build a clean x64 release from tracked application files and pinned runtimes."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess as sp
import sys
import tarfile
import zipfile

WIN = sys.platform == 'win32'
OS = 'Windows' if WIN else 'Linux'
EXE = '.exe' if WIN else ''
root = Path.cwd()
dist = root / 'dist'
app = dist / 'Discord-Mod-Bot'
cache = dist / 'cache'
cache.mkdir(parents=True, exist_ok=True)
app.mkdir()  # Never overwrite an existing portable install.
runtime = app / 'runtime'
runtime.mkdir()
release = app / 'whisper/bin/Release'
release.mkdir(parents=True)
gpu = release.parent / ('Vulkan' if WIN else 'vulkan')
gpu.mkdir()
node = runtime / ('node' + EXE)
cpu_hash = ('ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' if WIN else
            'a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd')
node_hash = ('d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e' if WIN else
             '382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae')

def download(url, digest):
    local = cache / url.split('/')[-1]
    if not local.exists():
        sp.run(['curl.exe' if WIN else 'curl', '-fsSL', '--retry', '3', url, '-o', local], check=True)
    if hashlib.sha256(local.read_bytes()).hexdigest() != digest:
        raise ValueError(f'Checksum failed for {local}')
    return local

def unpack(archive, target):
    if archive.suffix == '.zip':
        with zipfile.ZipFile(archive) as z:
            z.extractall(target)
    else:
        with tarfile.open(archive) as t:
            t.extractall(target, filter='data')

def copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest)

# Explicit allowlist. No local models, runtime data, .env or test fixtures.
for rel in sp.check_output(['git', 'ls-files', 'src', 'public', 'whisper/piper'], text=True).splitlines():
    copy(root / rel, app / rel)
for rel in ['index.js', 'package.json', 'package-lock.json', '.env.example', 'scripts/setup-piper.js',
            'scripts/portable.js', 'scripts/download.js', 'Start.cmd' if WIN else 'Start.sh', 'docs/discord-setup.md', 'docs/es.md']:
    copy(root / rel, app / rel)
if not WIN:
    (app / 'Start.sh').chmod(0o755)
sp.run(['npm.cmd' if WIN else 'npm', 'ci', '--ignore-scripts', '--omit=dev', '--no-bin-links',
        '--no-fund', '--no-audit'], cwd=app, check=True)
node_id = 'node-v26.15.1-' + ('win-x64' if WIN else 'linux-x64')
node_url = 'https://nodejs.org/dist/v26.15.1/' + node_id + ('.zip' if WIN else '.tar.xz')
unpack(download(node_url, node_hash), cache / 'node')
home = cache / 'node' / node_id
copy(home / ('node.exe' if WIN else 'bin/node'), node)
copy(home / 'LICENSE', runtime / 'NODE-LICENSE.txt')
cpu = 'whisper-bin-x64.zip' if WIN else 'whisper-bin-ubuntu-x64.tar.gz'
unpack(download('https://github.com/ggml-org/whisper.cpp/releases/download/b5907/' + cpu, cpu_hash), cache / 'cpu')
for file in (cache / 'cpu' / ('Release' if WIN else 'whisper-bin-ubuntu-x64')).iterdir():
    if file.name in ('whisper-cli' + EXE, 'whisper-server' + EXE) or (
            file.name.startswith(('ggml', 'libggml', 'whisper', 'libwhisper')) and
            (file.suffix == '.dll' or '.so' in file.name)):
        copy(file, release / file.name)
copy(Path(sys.argv[1]), gpu / ('whisper-server' + EXE))
copy(Path(sys.argv[2]) / 'LICENSE', runtime / 'WHISPER-LICENSE.txt')
sp.run([node, 'scripts/portable.js', '--check'], cwd=app, check=True)
name = f'Discord-Mod-Bot-{OS}-x64'
archive = shutil.make_archive(str(dist / name), 'zip' if WIN else 'gztar', dist, app.name)
print(Path(archive).name, hashlib.sha256(Path(archive).read_bytes()).hexdigest())
