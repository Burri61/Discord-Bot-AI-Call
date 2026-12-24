# Install on Linux

<img src="https://cdn.simpleicons.org/linux/FCC624" width="32" height="32" alt="Linux">

**Requirements** · Ubuntu 24.04 x64, Bash, Git, curl, tar, [Node.js](https://nodejs.org/en/download) 22.12+ with npm, and a browser. Allow about 1 GB for the two Whisper models, plus space for the project and dependencies.

## 1. Install the bot

Install Node.js before running the commands below. On an existing checkout, keep your current `.env`.

```bash
sudo apt update
sudo apt install git curl
git clone https://github.com/Burri61/Discord-Bot-AI-Call.git
cd Discord-Bot-AI-Call
npm ci
test -e .env || cp .env.example .env
```

To preview the panel, run `npm run panel` and open [127.0.0.1:3847](http://127.0.0.1:3847). Stop the preview with Ctrl+C before starting the bot. To use Discord voice, [create and invite your bot](discord-setup.md) and add its token to `.env`.

## 2. Install Whisper for CPU

Run this from the bot folder. It installs the [official Ubuntu x64 binaries](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) and downloads the English and multilingual Small models. The bot finds them in the default folders.

```bash
curl -fLsS --create-dirs -o whisper/bin/whisper-x64.tar.gz https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz
mkdir -p whisper/bin/Release
tar -xzf whisper/bin/whisper-x64.tar.gz -C whisper/bin/Release --strip-components=1
curl -fLsS --create-dirs -o whisper/models/ggml-small.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin
curl -fLsS -o whisper/models/ggml-small.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin
```

For a different distribution or architecture, use a matching [upstream archive](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) or [build Whisper for CPU](whisper.md#build-whisper-for-cpu).

## 3. Start and test

Run `npm start` and open [the dashboard](http://127.0.0.1:3847). Look for both Whisper workers under **Resources → System log**, then [test a voice channel](discord-setup.md#3-verify-in-a-test-voice-channel).

**Linux shortcut** · Run `bash launch-linux.sh` to start the bot and open the dashboard in a desktop session.

## Optional features

| Feature | Requirements and command |
| --- | --- |
| Vulkan GPU acceleration | Vulkan-capable GPU, working driver, C++ build tools, CMake, and Vulkan development packages. [Build Vulkan on Linux](whisper.md#vulkan-on-linux). |
| Piper text to speech | Python 3.12 with venv and **Speak** permission. On Ubuntu run `sudo apt install python3-venv`, then `npm run setup:tts` in the bot folder. |
