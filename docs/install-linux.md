# Linux x64

[Download the portable archive](https://github.com/Burri61/Discord-Bot-AI-Call/releases/download/v1.1.0/Discord-Mod-Bot-Linux-x64.tar.gz). Extract it into a writable folder, open that folder and run **Start.sh**. From a terminal, use `sh Start.sh`. Keep the terminal open during the first download (~932 MiB).

[Connect Discord](discord-setup.md) · [Build from source](source.md)

- Built on Ubuntu 24.04 for modern glibc desktops. On CachyOS or Arch use the same archive. No sudo needed to run it.
- If the browser stays closed, open [the dashboard](http://127.0.0.1:3847).
- If you see a permission error, extract on a Linux filesystem that allows executables. If GLIBC is too old, use a newer system or build locally.
- For GPU acceleration use your vendor's Vulkan driver. [Check which engine started](whisper.md#verify-the-backend).
