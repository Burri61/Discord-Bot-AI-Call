# Run from source

Use Node.js 22.12 or newer and npm. Clone this repo and run `npm ci`. Start an offline preview with `npm run panel` or run `npm test` to check the application.

For voice support, copy the `whisper/bin/` directory from the matching [portable release](https://github.com/Burri61/Discord-Bot-AI-Call/releases/latest) or [build whisper.cpp](whisper.md). Run `node scripts/portable.js` to fetch missing Small models, start the app and open the dashboard. Use `npm start` on later runs. For manual paths, copy .env.example to .env and edit the Whisper variables.

To build a portable archive, follow the portable job in [.github/workflows/test.yml](../.github/workflows/test.yml). It builds a static Vulkan server from a pinned revision, checks downloaded archives and starts the packaged dashboard on a temporary port. The Windows and Linux test jobs use Node 22, 24 and 26. A live call and actual GPU inference require separate hardware tests.
