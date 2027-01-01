require('dotenv').config({ path: require('path').join(__dirname, '.env'), quiet: true });

const { ModBot } = require('./src/bot');
const { createDashboardServer } = require('./src/server');

const noAutostart = process.argv.includes('--no-autostart');

async function main() {
  const bot = new ModBot();
  const dashboard = createDashboardServer(bot);

  const { url } = await dashboard.listen();
  console.log(`Dashboard available at ${url}`);
  bot.addLog('info', `Dashboard listening at ${url}`);

  if (!noAutostart && process.env.DISCORD_TOKEN) {
    bot.start().catch((err) => {
      console.error('Could not connect the bot:', err.message);
    });
  }

  const shutdown = async () => {
    await bot.stop();
    await dashboard.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Startup failed:', err);
  process.exit(1);
});
