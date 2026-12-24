# Discord Mod Bot — Self-hosted voice moderation with Whisper

A self-hosted Discord bot that transcribes live voice chat in English and Spanish and flags words you choose. It runs locally on Windows or Linux with whisper.cpp, using CPU or optional Vulkan GPU acceleration.

[![Windows and Linux tests](https://github.com/Burri61/Discord-Bot-AI-Call/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/Burri61/Discord-Bot-AI-Call/actions/workflows/test.yml)

## Install the Discord bot

| Platform | Setup guide | Start the bot |
| --- | --- | --- |
| <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/windows11/windows11-original.svg" width="20" height="20" alt=""> **Windows x64** | [PowerShell setup](docs/install-windows.md) | `npm.cmd start` or `Start-Dashboard.vbs` |
| <img src="https://cdn.simpleicons.org/linux/FCC624" width="20" height="20" alt=""> **Linux x64** | [Ubuntu setup in Bash](docs/install-linux.md) | `npm start` or `bash launch-linux.sh` |

**Requirements** · <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/git/git-original.svg" width="16" height="16" alt=""> [Git](https://git-scm.com/downloads), <img src="https://cdn.jsdelivr.net/gh/devicons/devicon@v2.17.0/icons/nodejs/nodejs-original.svg" width="16" height="16" alt=""> [Node.js](https://nodejs.org/en/download) 22.12+ with npm, and a browser. To listen in voice, [create and invite your own Discord bot](docs/discord-setup.md) and follow your platform's Whisper download steps.

The basic setup uses prebuilt Whisper binaries on CPU. [Vulkan setup and other Whisper models](docs/whisper.md) are optional.

![Discord voice moderation dashboard showing the empty Rules view and voice channel controls](docs/images/dashboard.png)

## Voice moderation and keyword detection

Open **Rules** to add case-insensitive words or phrases. Use **Regex** for JavaScript regular expressions and keep patterns simple. The project ships with an empty rules list.

The default `VOICE_MODERATION=observe` marks matching transcripts in **Live feed**. Set `VOICE_MODERATION=disconnect` in `.env` and restart the Node.js process to enable automatic voice disconnects. The bot needs **Move Members** in the voice channel. It disconnects members from the call while leaving their server membership intact. Server text messages appear in the feed for reference. Rules are applied to voice transcripts.

## How Discord voice transcription works

Discord voice is decoded to 16 kHz mono PCM, split into speech segments by pauses and duration, and sent to two local whisper.cpp workers. Each pass uses a fixed language, one Spanish and one English. The dashboard groups the outputs into one feed entry. **Game mode** reduces concurrency from two inferences to one and attempts to lower Whisper's CPU scheduling priority. Vulkan and CPU fallback behavior is documented in the [Whisper guide](docs/whisper.md#verify-the-backend).

| Feature | Windows | Linux |
| --- | --- | --- |
| Whisper transcription | Vulkan or CPU | Vulkan or CPU |
| Spanish text to speech | Piper or Windows system voice | Piper |
| GPU utilization in the dashboard | Windows performance counters when available | Check the Whisper backend in the log |

## Local data

Tell channel members the bot transcribes voice before enabling it. The dashboard binds to `127.0.0.1` and has no dashboard login. Keep it local. It displays permitted server text messages and holds the feed and system log in memory. Temporary audio is written to `tmp_audio/` during processing. Rules and up to 1,000 disconnect-mode records are saved under `data/` by default. Records may include names, account IDs, and transcripts. Use **History → Clear history** to clear saved records.

## Frequently asked questions

### Can I filter profanity in Discord voice chat?

Yes. Add the words, phrases, or regular expressions your server wants to flag under **Rules**. Whisper can mishear speech, especially with background noise or overlapping speakers. Test your rules in observation mode before enabling automatic disconnects.

### Does this transcribe voice messages or live calls?

It transcribes live audio from a Discord voice channel the bot has joined. The resulting transcripts appear in the local web dashboard. Recorded voice messages attached to text channels are outside that workflow.

### Do I need an OpenAI API key or a dedicated GPU?

The bot runs Whisper locally using downloaded model files. Discord still needs an internet connection and a Discord bot token. A CPU build can run without a dedicated GPU. A compatible Vulkan GPU can accelerate transcription. [Whisper models and backend selection](docs/whisper.md).

## Development

Run `npm test` to check rule matching, voice segmentation, the dashboard API, and the Whisper HTTP client. GitHub Actions runs these tests on Windows and Ubuntu with Node.js 22 and 24. A live Discord call and GPU inference require a separate check on the target machine.
