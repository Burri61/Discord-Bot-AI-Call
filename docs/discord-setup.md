# Connect your Discord bot

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and choose **New Application** or your existing application.
2. In **Bot**, enable **Message Content Intent** and save. Use your existing bot token when available. **Reset Token** invalidates any previous token.
3. Open the local dashboard, paste the token under **Discord setup** and choose **Save and connect**. Never share your token or upload your .env file.
4. Choose **Add bot to your server** and authorize it on a server you manage. If necessary, enable **Guild Install** under **Installation** in the portal.

| Feature | Permissions in the channel |
| --- | --- |
| Listen | View Channel and Connect |
| Optional voice replies | Speak |
| Optional automatic disconnects | Move Members |
| Text commands | View Channel and Send Messages |

Server managers can use `!join`, `!join <channel ID or name>` and `!leave`. Check channel overrides if a permission appears to be missing.

## Verify in a test voice channel

Tell participants first. Start in **Flag in live feed** mode. Add a test phrase in **Rules**, join the channel and say it. Look in **Live feed → Matches**. If transcription works but nobody gets disconnected, check the sidebar mode and **Move Members**. **History** records disconnect attempts.

[Discord permissions](https://docs.discord.com/developers/topics/permissions) · [Gateway intents](https://docs.discord.com/developers/events/gateway#message-content-intent)
