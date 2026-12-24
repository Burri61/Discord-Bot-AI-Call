# Install on Windows

<img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="32" height="32" alt="Windows">

**Requirements** · Windows x64, PowerShell, [Git for Windows](https://git-scm.com/download/win), [Node.js](https://nodejs.org/en/download) 22.12+ with npm, and a browser. Allow about 1 GB for the two Whisper models, plus space for the project and dependencies.

## 1. Install the bot

Open PowerShell and run the following. On an existing checkout, keep your current `.env`.

```powershell
git clone https://github.com/Burri61/Discord-Bot-AI-Call.git
Set-Location Discord-Bot-AI-Call
npm.cmd ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

To preview the panel, run `npm.cmd run panel` and open [127.0.0.1:3847](http://127.0.0.1:3847). Stop the preview with Ctrl+C before starting the bot. To use Discord voice, [create and invite your bot](discord-setup.md) and add its token to `.env`.

## 2. Install Whisper for CPU

Run this from the bot folder. It installs the [official x64 binaries](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) and downloads the English and multilingual Small models. The bot finds them in the default folders.

```powershell
curl.exe -fLsS --create-dirs -o whisper/bin/whisper-x64.zip https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip
Expand-Archive whisper/bin/whisper-x64.zip -DestinationPath whisper/bin
curl.exe -fLsS --create-dirs -o whisper/models/ggml-small.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin
curl.exe -fLsS -o whisper/models/ggml-small.en.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin
```

If Windows reports a missing `MSVCP140.dll` or `VCRUNTIME140.dll`, install the [Microsoft Visual C++ x64 Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist).

## 3. Start and test

Run `npm.cmd start` and open [the dashboard](http://127.0.0.1:3847). Look for both Whisper workers under **Resources → System log**, then [test a voice channel](discord-setup.md#3-verify-in-a-test-voice-channel).

**Windows shortcuts** · Double-click `Start-Dashboard.vbs` for the dashboard or `Start-Console.bat` for the console.

## Optional features

| Feature | Requirements and command |
| --- | --- |
| Vulkan GPU acceleration | Vulkan-capable GPU, vendor driver, Visual Studio 2022 Build Tools with **Desktop development with C++**, CMake, and Vulkan SDK. [Build Vulkan on Windows](whisper.md#vulkan-on-windows). |
| Piper text to speech | Python 3.12 with pip and the `py` launcher, plus **Speak** permission. Run `npm.cmd run setup:tts` in the bot folder. |
| Windows text to speech | A Spanish (Spain) `System.Speech` voice and **Speak** permission. Select the Windows voice in **Text to speech**. |
