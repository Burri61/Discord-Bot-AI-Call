# Discord voice moderation bot · English & Spanish

See what people say in a Discord voice channel, flag words or phrases in real time, and optionally disconnect matching speakers. Whisper runs on your PC. No cloud transcription key or subscription required.

[Guía en español](docs/es.md) · [Release notes and checksums](https://github.com/Burri61/Discord-Bot-AI-Call/releases/latest) · [Windows and Linux tests](https://github.com/Burri61/Discord-Bot-AI-Call/actions/workflows/test.yml)

## Quick start

| Download | After extracting the entire folder |
| --- | --- |
| [**Windows x64 · ZIP**](https://github.com/Burri61/Discord-Bot-AI-Call/releases/download/v1.1.0/Discord-Mod-Bot-Windows-x64.zip) | Double-click **Start.cmd** |
| [**Linux x64 · tar.gz**](https://github.com/Burri61/Discord-Bot-AI-Call/releases/download/v1.1.0/Discord-Mod-Bot-Linux-x64.tar.gz) | Run **Start.sh** or open a terminal in the folder and run `sh Start.sh` |

Node.js, Discord voice support and whisper.cpp are included. Keep the console open. First launch downloads two speech models (~932 MiB) and opens the [local dashboard](http://127.0.0.1:3847). Vulkan runs automatically on compatible hardware, with CPU fallback.

1. [Create a Discord bot](docs/discord-setup.md), enable **Message Content Intent** and paste the bot token into **Discord setup → Save and connect**. Use **Add bot to your server** if needed.
2. In **Rules**, add a harmless test phrase like **blue umbrella**. Let everyone know about transcription, select the channel and choose **Join and listen**.
3. Say the phrase and check **Live feed → Matches**. New installs only flag matches. To disconnect speakers, grant **Move Members** and select **Disconnect from voice** in the sidebar. Speech recognition can make mistakes.

![Discord Mod Bot dashboard with the voice channel selector and phrase rules](docs/images/dashboard.png)

## Everyday use

- **Game mode** runs one transcription at a time. **Resources** shows which engine started. [GPU details](docs/whisper.md#verify-the-backend)
- **Text to speech → Install Spanish voices** downloads the optional Piper runtime and two voices.
- **Exit** stops the bot. Closing the browser alone leaves the process running.
- **Updates** · Exit first. Extract the new release into a new folder. Copy your private `.env`, `data/` and `whisper/models/` across before starting. Keep the old folder until you have tested the new one.

Keep the dashboard on localhost. Anyone with local access can change settings. The token is stored in plain text in `.env`. Rules and disconnect records, including matching transcripts, stay in `data/`. Keep both private. Discord still handles the call.

[Windows help](docs/install-windows.md) · [Linux help](docs/install-linux.md) · [Build from source](docs/source.md) · [Report a problem](https://github.com/Burri61/Discord-Bot-AI-Call/issues)
