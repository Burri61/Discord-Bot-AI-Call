# Create and invite the Discord bot

You need a Discord account, permission to manage the test server, and a local checkout prepared using the [Windows](install-windows.md) or [Linux](install-linux.md) guide. You can install the bot in Discord before compiling Whisper.

## 1. Create an application

1. Sign in to the [Discord Developer Portal](https://discord.com/developers/applications), select **New Application**, and give it a name.
2. Open **Bot**. Under **Token**, select **Reset Token** to reveal a token, then save it as `DISCORD_TOKEN` in the local `.env` file. Treat it as a password. If it is exposed, reset it and replace the old value.
3. Under **Privileged Gateway Intents**, turn on **Message Content Intent** and save. This lets the bot display Discord text and handle `!join` and `!leave`. [Discord Gateway docs](https://docs.discord.com/developers/events/gateway#message-content-intent).

## 2. Install it to a server

1. Open **Installation** for the application. Enable **Guild Install**, select **Discord Provided Link**, and add the `bot` scope under the default guild install settings.
2. Select the permissions below and save. Discord channel overrides can further restrict these permissions. [Discord permissions reference](https://docs.discord.com/developers/topics/permissions).
3. Open the installation link, choose **Add to Server**, select a server you manage, and authorize. Use the same link for any additional server.

| Permission | Purpose |
| --- | --- |
| View Channel | Required in the text and voice channels the bot should see. |
| Connect | Required in each voice channel the bot should join. |
| Send Messages | Required in text channels where the bot should reply to `!join` and `!leave`. |
| Speak | Required for optional text-to-speech playback. |
| Move Members | Required for automatic voice disconnects when enabled. |

This project uses the Discord Gateway with prefix commands. The local dashboard does not need an interaction endpoint or public URL. See [Discord's application setup guide](https://docs.discord.com/developers/quick-start/getting-started).

## 3. Verify in a test voice channel

1. Install the Whisper executables and models for [Windows](install-windows.md#2-install-whisper-for-cpu) or [Linux](install-linux.md#2-build-whisper-for-cpu). Leave `VOICE_MODERATION=observe`, then run `npm.cmd start` in Windows PowerShell or `npm start` on Linux.
2. Open [the dashboard](http://127.0.0.1:3847) and confirm the status reads **Online**.
3. Join the test voice channel in Discord. Select the matching server and channel in the dashboard and click **Join and listen**.
4. Speak a short sentence and wait for its transcript in **Live feed**. In **Rules**, add a temporary phrase that appeared in the transcript. Say it again and select **Matches** in **Live feed** to confirm the rule. Observation mode shows matches in the feed, while **History** records disconnect attempts made in disconnect mode.
5. To test disconnects, grant **Move Members** in the test channel, set `VOICE_MODERATION=disconnect`, exit and restart the Node.js process, and repeat the test with a willing participant. Remove the temporary phrase when finished.

Members with **Manage Server** can use `!join` to tell the bot to join their voice channel, `!join <channel ID or name>` to target a different channel, and `!leave` to stop listening. The same voice controls are available on the local dashboard.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The bot remains offline | Confirm the token in `.env`, the Message Content Intent, and the bot installation. Check the **Resources** log. |
| A server or channel is missing | Confirm the bot was installed in that server and its role has **View Channel** and **Connect** in the target channel. |
| The bot joins but produces no transcripts | Check the Whisper binary and model paths. Try a regular voice channel and check whether speech segments are counted under **Resources**. [discord.js voice documentation](https://discord.js.org/docs/packages/voice/0.19.2). |
| Transcripts match but nobody is disconnected | Check `VOICE_MODERATION`, **Move Members**, and the channel's permission overrides. |
| The bot transcribes but cannot speak | Check **Speak** in the target channel and finish `npm run setup:tts` if you selected Piper. |
