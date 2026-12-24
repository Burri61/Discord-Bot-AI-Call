# Discord Mod Bot

A self-hosted Discord voice moderation bot for Windows and Linux. It transcribes the voice channels it joins in Spanish and English using local whisper.cpp workers, on CPU or a Vulkan-capable GPU. The dashboard shows live transcripts and rule matches. You can review matches or explicitly enable automatic voice disconnects.

![Discord Mod Bot dashboard with an empty rules list](docs/images/dashboard.png)

## Installation

- **[Windows setup](docs/install-windows.md)** covers PowerShell, Visual Studio Build Tools, and the optional Vulkan SDK and system voice.
- **[Linux setup](docs/install-linux.md)** covers Bash, Ubuntu build packages, and the optional Vulkan driver and tools.
- **[Discord setup](docs/discord-setup.md)** walks through creating an application, inviting it with the required permissions, and testing your first voice rule.
- **[Whisper models and configuration](docs/whisper.md)** compares weights and explains how to select a backend and read the startup logs.

| What you want to run | Requirements |
| --- | --- |
| Explore the dashboard | Git to clone the project, Node.js 22.12+, npm, and a browser. After installing dependencies, run `npm run panel` and open [127.0.0.1:3847](http://127.0.0.1:3847). |
| Connect to Discord | A Discord application and token, an internet connection, and permission to install the bot in a server. |
| Transcribe voice on CPU | The whisper.cpp CLI and server for your operating system, plus compatible GGML model files. The two Small weights use about 932 MiB of download space combined. |
| Transcribe voice on GPU | A working Vulkan driver and a Vulkan-enabled whisper.cpp build. Both language workers use memory. Actual VRAM use depends on the model and build. |
| Play text to speech | **Speak** permission and either Piper with Python and its voice weights or a Spanish (Spain) Windows system voice. |

## Moderation

Open **Rules** to add case-insensitive words or phrases. Use **Regex** for JavaScript regular expressions and keep patterns simple. The project ships with an empty rules list.

The default `VOICE_MODERATION=observe` marks matching transcripts in **Live feed**. Set `VOICE_MODERATION=disconnect` in `.env` and restart the Node.js process to enable automatic voice disconnects. The bot needs **Move Members** in the voice channel. It disconnects members from the call while leaving their server membership intact. Server text messages appear in the feed for reference. Rules are applied to voice transcripts.

## How it works

Discord voice is decoded to 16 kHz mono PCM, split into speech segments by pauses and duration, and sent to two local whisper.cpp workers. Each pass uses a fixed language, one Spanish and one English. The dashboard groups the outputs into one feed entry. **Game mode** reduces concurrency from two inferences to one and attempts to lower Whisper's CPU scheduling priority. Vulkan and CPU fallback behavior is documented in the [Whisper guide](docs/whisper.md#verify-the-backend).

| Feature | Windows | Linux |
| --- | --- | --- |
| Whisper transcription | Vulkan or CPU | Vulkan or CPU |
| Spanish text to speech | Piper or Windows system voice | Piper |
| GPU utilization in the dashboard | Windows performance counters when available | Check the Whisper backend in the log |

### Local data

Tell channel members the bot transcribes voice before enabling it. The dashboard binds to `127.0.0.1` and has no dashboard login. Keep it local. It displays permitted server text messages and holds the feed and system log in memory. Temporary audio is written to `tmp_audio/` during processing. Rules and up to 1,000 disconnect-mode records are saved under `data/` by default. Records may include names, account IDs, and transcripts. Use **History → Clear history** to clear saved records.

### Development

Run `npm test` to check rule matching, voice segmentation, the dashboard API, and the Whisper HTTP client. GitHub Actions runs these tests on Windows and Ubuntu with Node.js 22 and 24. A live Discord call and GPU inference require a separate check on the target machine.
