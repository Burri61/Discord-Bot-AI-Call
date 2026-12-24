# Install on Windows

These instructions use PowerShell on 64-bit Windows. Start with the dashboard or build the CPU backend for a first voice test. Vulkan and text to speech can be added afterward.

## 1. Install the bot

**Requirements** · [Git for Windows](https://git-scm.com/download/win), [Node.js](https://nodejs.org/en/download) 22.12 or newer with npm, and a web browser. Node.js 24 is covered by the project's automated tests.

```powershell
node --version
npm.cmd --version
git clone https://github.com/Burri61/Discord-Bot-AI-Call.git
Set-Location Discord-Bot-AI-Call
npm.cmd ci
Copy-Item .env.example .env
```

In an existing installation, keep your current `.env`. These commands use `npm.cmd` so they also work when PowerShell blocks the `npm.ps1` wrapper.

To preview the panel, run `npm.cmd run panel` and open [127.0.0.1:3847](http://127.0.0.1:3847). To connect to a server, follow [Discord setup](discord-setup.md) and put the bot token in `.env`.

## 2. Install Whisper for CPU

**Requirements** · [Visual Studio 2022 Build Tools](https://visualstudio.microsoft.com/downloads/#build-tools-for-visual-studio-2022) with **Desktop development with C++**, the x64 MSVC toolset, a Windows SDK, and CMake. The Build Tools workload can install CMake. Use a Developer PowerShell for VS 2022 if the tools are missing from your terminal. [Microsoft build environment guide](https://learn.microsoft.com/en-us/cpp/build/building-on-the-command-line/).

From the bot directory, download the two [Small model files](whisper.md#download-models).

```powershell
New-Item -ItemType Directory -Force whisper/models | Out-Null
curl.exe --fail --location --output whisper/models/ggml-small.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin
curl.exe --fail --location --output whisper/models/ggml-small.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin
```

Build whisper.cpp in a sibling directory so the C++ build and DLLs stay together. The release tag in this example is [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6).

```powershell
Set-Location ..
git clone --branch v1.9.6 --depth 1 https://github.com/ggml-org/whisper.cpp.git
Set-Location whisper.cpp
cmake -S . -B build-cpu -G "Visual Studio 17 2022" -A x64 -DGGML_VULKAN=OFF -DWHISPER_BUILD_SERVER=ON
cmake --build build-cpu --config Release --target whisper-cli whisper-server --parallel
Set-Location ../Discord-Bot-AI-Call
```

Add these settings to `.env` in the bot directory.

```dotenv
WHISPER_SERVER_BACKEND=cpu
WHISPER_CPU_SERVER_BIN=../whisper.cpp/build-cpu/bin/Release/whisper-server.exe
WHISPER_BIN=../whisper.cpp/build-cpu/bin/Release/whisper-cli.exe
```

The paths above match the Visual Studio build. If you use an [official prebuilt release](https://github.com/ggml-org/whisper.cpp/releases), choose an archive with both tools and point the settings at the extracted executables. Keep their runtime DLLs alongside them.

## 3. Add Vulkan (optional)

**Requirements** · A Vulkan-capable GPU, its vendor driver, and the [LunarG Vulkan SDK](https://vulkan.lunarg.com/sdk/home) to compile the Vulkan backend. Open a new terminal after installing the SDK. Use `vulkaninfo --summary` to check that the driver detects your GPU.

```powershell
Set-Location ../whisper.cpp
cmake -S . -B build-vulkan -G "Visual Studio 17 2022" -A x64 -DGGML_VULKAN=ON -DWHISPER_BUILD_SERVER=ON
cmake --build build-vulkan --config Release --target whisper-cli whisper-server --parallel
Set-Location ../Discord-Bot-AI-Call
```

Change the backend and add the Vulkan server path in `.env`. Keep the CPU server and CLI paths from step 2 for fallback.

```dotenv
WHISPER_SERVER_BACKEND=vulkan
WHISPER_SERVER_BIN=../whisper.cpp/build-vulkan/bin/Release/whisper-server.exe
```

## 4. Start and verify

Run `npm.cmd start` from the bot directory. Open [the dashboard](http://127.0.0.1:3847) and check **Resources → System log** for both language workers. Then follow the [test-call checklist](discord-setup.md#3-verify-in-a-test-voice-channel). For daily use, `Start-Dashboard.vbs` starts the bot and opens the dashboard, and `Start-Console.bat` keeps the startup output visible.

If you change `UI_PORT`, use the new port in your browser. If you change backend or moderation settings, exit and restart the whole Node.js process so it reloads `.env`.

## 5. Set up text to speech (optional)

**Requirements** · The bot needs **Speak** in the voice channel. For Piper, install Python 3.12 with pip and the `py` launcher. Then run the following from the bot directory.

```powershell
py -3.12 --version
npm.cmd run setup:tts
```

The script installs a local Python environment and downloads the Sharvard and DaveFX Spanish voices. If you use a custom Python executable, set `$env:PIPER_PYTHON` to its full path before running setup. To use the built-in Windows option, install a Spanish (Spain) system voice that Windows exposes to `System.Speech`, then select it under **Text to speech**. [Piper voice licensing](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md).
