# Install on Linux

These instructions use Bash and show package commands for Ubuntu 24.04. Use your distribution's equivalent packages on other releases. Start with CPU transcription and add Vulkan when you want to test GPU acceleration.

## 1. Install the bot

**Requirements** · Git, curl for the model downloads below, [Node.js](https://nodejs.org/en/download) 22.12 or newer with npm, and a browser. Install Node.js 24 or another version that meets the minimum before running `npm ci`. Check the version in the same shell you will use to launch the bot.

```bash
sudo apt update
sudo apt install git curl
node --version
npm --version
git clone https://github.com/Burri61/Discord-Bot-AI-Call.git
cd Discord-Bot-AI-Call
npm ci
cp .env.example .env
```

In an existing installation, keep your current `.env`. Run `npm run panel` to preview the panel at [127.0.0.1:3847](http://127.0.0.1:3847). Follow [Discord setup](discord-setup.md) to create a token and invite the bot.

## 2. Build Whisper for CPU

**Requirements** · A C++ compiler, Make, and CMake. The example uses Ubuntu's `build-essential` and `cmake` packages. Download both [Small models](whisper.md#download-models) inside the bot checkout and build [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6) next to it.

```bash
sudo apt install build-essential cmake
mkdir -p whisper/models
curl --fail --location --output whisper/models/ggml-small.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin
curl --fail --location --output whisper/models/ggml-small.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin
cd ..
git clone --branch v1.9.6 --depth 1 https://github.com/ggml-org/whisper.cpp.git
cd whisper.cpp
cmake -S . -B build-cpu -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=OFF -DWHISPER_BUILD_SERVER=ON
cmake --build build-cpu --target whisper-cli whisper-server --parallel
cd ../Discord-Bot-AI-Call
```

Add these settings to `.env`. The paths are relative to the bot checkout. Keep the build directory intact so executables can load their shared libraries.

```dotenv
WHISPER_SERVER_BACKEND=cpu
WHISPER_CPU_SERVER_BIN=../whisper.cpp/build-cpu/bin/whisper-server
WHISPER_BIN=../whisper.cpp/build-cpu/bin/whisper-cli
```

## 3. Add Vulkan (optional)

**Requirements** · A Vulkan-capable GPU and working Vulkan driver for that device, plus the Vulkan development libraries, shader compiler, and tools below. On Ubuntu, AMD and Intel systems commonly use the `mesa-vulkan-drivers` package. Use your GPU vendor's driver where appropriate. [Upstream Vulkan build dependencies](https://github.com/ggml-org/whisper.cpp/blob/master/.devops/main-vulkan.Dockerfile).

```bash
sudo apt install libvulkan-dev glslc spirv-headers vulkan-tools
vulkaninfo --summary
cd ../whisper.cpp
cmake -S . -B build-vulkan -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=ON -DWHISPER_BUILD_SERVER=ON
cmake --build build-vulkan --target whisper-cli whisper-server --parallel
cd ../Discord-Bot-AI-Call
```

Check that `vulkaninfo` lists your physical GPU before using the build. Change the backend and add the Vulkan server path in `.env`. Keep the CPU settings from step 2 for fallback.

```dotenv
WHISPER_SERVER_BACKEND=vulkan
WHISPER_SERVER_BIN=../whisper.cpp/build-vulkan/bin/whisper-server
```

## 4. Start and verify

Run `npm start`, then open [the dashboard](http://127.0.0.1:3847) from the same machine. Check **Resources → System log** for both language workers. The log shows whether Vulkan was selected. Linux does not display the Windows GPU performance counters. Follow the [test-call checklist](discord-setup.md#3-verify-in-a-test-voice-channel).

For a desktop session, `bash launch-linux.sh` starts the bot and opens the dashboard. For a terminal-only session, keep `npm start` running in the foreground. Stop it with Ctrl+C and restart after changing `.env`.

## 5. Set up text to speech (optional)

**Requirements** · Python 3.12 is the reference version, with pip and venv support. The bot also needs **Speak** in the target channel. On Ubuntu 24.04, install venv support and run the setup from the bot directory.

```bash
sudo apt install python3 python3-venv
python3 --version
npm run setup:tts
```

Use `PIPER_PYTHON=/path/to/python3.12 npm run setup:tts` if you want to use a specific compatible interpreter. Setup downloads the Sharvard and DaveFX models, and synthesis runs locally on CPU. [Piper voice licensing](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md).
