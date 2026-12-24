# Discord Mod Bot

A self-hosted Discord bot that transcribes voice channels locally and flags words or phrases you configure. Its browser dashboard shows live transcripts, accessible Discord text messages, moderation history, and resource usage.

![Discord Mod Bot dashboard with an empty rules list](docs/images/dashboard.png)

## Get started

1. Install [Node.js](https://nodejs.org/) 22.12 or newer and clone the repository.

   ```sh
   git clone https://github.com/Burri61/Discord-Bot-AI-Call.git
   cd Discord-Bot-AI-Call
   ```
2. Run `npm ci`.
3. Copy `.env.example` to `.env` with `Copy-Item .env.example .env` in PowerShell or `cp .env.example .env` in Bash.
4. [Create a Discord application, set its token, and invite the bot](docs/discord-setup.md).
5. [Install whisper.cpp and download the speech models](docs/whisper.md).
6. Run `npm start` and open [the local dashboard](http://127.0.0.1:3847). Select your server and voice channel, then click **Join and listen**.

Run `npm run panel` to explore the dashboard without connecting to Discord. End the process with Ctrl+C or **Exit** in the dashboard. Windows users can also double-click `Start-Dashboard.vbs`. On Linux, run `bash launch-linux.sh` to start the bot and open the dashboard in your browser.

## Moderation

Open **Rules** to add case-insensitive words or phrases. Use **Regex** for JavaScript regular expressions and keep patterns simple. The project ships with an empty rules list.

The sample configuration uses `VOICE_MODERATION=observe`. Matching transcripts are marked in **Live feed** for review. Set `VOICE_MODERATION=disconnect` in `.env` and restart the process to enable automatic voice disconnects. The bot needs **Move Members** in the voice channel. A disconnect removes a member from the call. Text messages shown in the feed are for reference.

## How it works

Discord voice is decoded to 16 kHz mono PCM, split into speech segments by pauses and duration, and queued for Spanish and English transcription. Each language normally has a persistent whisper.cpp process. The bot checks the returned text against your rules and groups both transcriptions in one feed entry. It prefers Vulkan when configured and available, then falls back to CPU or the CLI. **Game mode** runs one inference at a time and lowers CPU priority.

| Feature | Windows | Linux |
| --- | --- | --- |
| Dashboard and Discord bot | Available | Available |
| Whisper transcription | Vulkan or CPU | Vulkan or CPU |
| Spanish text to speech | Piper or Windows system voice | Piper |
| GPU utilization in the dashboard | Windows performance counters | Displays N/A |

### Optional text to speech

With Python 3.12 and pip installed, run `npm run setup:tts` to install Piper and the included voice presets into a local Python environment. On Linux, install your distribution's `python3-venv` package if venv creation fails. Set `PIPER_PYTHON` to a Python executable if your preferred installation is outside the default launcher. The bot generates speech locally and sends the resulting audio to the selected Discord channel. It needs **Speak** permission there. Review each voice's model card before reuse or redistribution. [Piper voice catalog](https://huggingface.co/rhasspy/piper-voices/tree/main), [Piper licensing notes](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md).

### Local data

Tell channel members the bot transcribes voice before enabling it. The dashboard listens on `127.0.0.1` for local operation. It displays message contents from Discord channels the bot can access. The feed and system log are held in memory. Temporary audio goes in `tmp_audio/` while it is processed. Rules and the latest 1,000 moderation records are stored in `data/`. Records may include names, account IDs, and transcripts. Use **Clear history** to delete saved records.

### Development

Run `npm test` to check rule matching, voice segmentation, the dashboard API, and Whisper HTTP integration. The test suite uses local fixtures and runs without a Discord token, Whisper weights, or a GPU. GitHub Actions covers Node.js 22 and 24 on Windows and Ubuntu.
