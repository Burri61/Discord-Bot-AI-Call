# Whisper models and backends

Use the [Windows](install-windows.md) or [Linux](install-linux.md) portable release to get the executables and download the starter models automatically. This guide covers how to check your configuration and upgrade the models.

## Download models

By default, the bot looks in `whisper/models/` for [ggml-small.bin](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-small.bin), a multilingual model used by the Spanish worker, and [ggml-small.en.bin](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-small.en.bin), used by the English worker. These files are about 466 MiB each. In GGML filenames, `.en` identifies an English-only model. [Official model catalog](https://github.com/ggml-org/whisper.cpp/blob/master/models/README.md).

| Model | When to try it |
| --- | --- |
| `base` / `base.en` | Lower memory and latency, with a potential accuracy tradeoff. |
| `small` / `small.en` | Balanced starting point for Spanish and English. |
| `medium` or `medium-q5_0` | Compare on the phrases and accents your server commonly uses. |
| `large-v3-turbo` or `large-v3-turbo-q5_0` | Another multilingual option when Small misses too many phrases. Check latency and memory with both workers running. |

Download GGML weights from the [Whisper model files on Hugging Face](https://huggingface.co/ggerganov/whisper.cpp/tree/main). To try another model, point `WHISPER_MODEL_ES` or `WHISPER_MODEL_EN` at its file in `.env`. You can point both settings at the same multilingual file, but the two processes still load their own model instances. Use observation mode to compare missed phrases, false positives, and transcription latency before enabling automatic disconnects.

## Configuration

Set these variables in the bot's `.env`. Relative Whisper paths resolve from the bot checkout. For absolute Windows paths, forward slashes work in `.env`, for example `C:/Tools/whisper/whisper-server.exe`. Restart the Node.js process after editing the file.

| Setting | Purpose |
| --- | --- |
| `WHISPER_SERVER_BACKEND` | `cpu` forces CPU, `vulkan` expects the selected server to confirm Vulkan, and `auto` uses the project's default path detection. |
| `WHISPER_SERVER_BIN` | Optional primary server override. With a custom Vulkan path, also set `WHISPER_SERVER_BACKEND=vulkan`. In a CPU-only setup, omit this override or point it to your CPU server. |
| `WHISPER_CPU_SERVER_BIN` | Optional separate CPU server path. The bot starts this fallback with `--no-gpu`. |
| `WHISPER_BIN` | Optional CLI path used when a persistent worker is unavailable or an inference request fails. |
| `WHISPER_MODEL_ES` / `WHISPER_MODEL_EN` | Explicit GGML files for each language worker. Use a multilingual model for Spanish. |

If you install binaries inside the project, automatic mode checks `whisper/bin/Vulkan/` on Windows and `whisper/bin/vulkan/` on Linux first. It also checks `whisper/bin/Release/` for the CPU build. Windows executables end in `.exe`. Linux binaries need execute permission.

## Vulkan on Windows

Install the GPU vendor driver, [Vulkan SDK](https://vulkan.lunarg.com/sdk/home), and [Visual Studio 2022 Build Tools](https://learn.microsoft.com/en-us/cpp/build/building-on-the-command-line/) with **Desktop development with C++** and CMake. In a new Developer PowerShell, run these commands from the bot folder.

```powershell
vulkaninfo --summary
git clone --branch v1.9.6 --depth 1 https://github.com/ggml-org/whisper.cpp.git ../whisper.cpp
cmake -S ../whisper.cpp -B ../whisper.cpp/build-vulkan -G "Visual Studio 17 2022" -A x64 -DGGML_VULKAN=ON -DWHISPER_BUILD_SERVER=ON
cmake --build ../whisper.cpp/build-vulkan --config Release --target whisper-server --parallel
```

In `.env`, set the GPU server path. Keep the CPU binaries installed so the bot can fall back if Vulkan fails.

```dotenv
WHISPER_SERVER_BACKEND=vulkan
WHISPER_SERVER_BIN=../whisper.cpp/build-vulkan/bin/Release/whisper-server.exe
```

## Vulkan on Linux

Install your GPU's Vulkan driver. On Ubuntu, AMD and Intel systems commonly use `mesa-vulkan-drivers`. From the bot folder, install the build tools and confirm `vulkaninfo` detects your physical GPU.

```bash
sudo apt install build-essential cmake libvulkan-dev glslc spirv-headers vulkan-tools
vulkaninfo --summary
git clone --branch v1.9.6 --depth 1 https://github.com/ggml-org/whisper.cpp.git ../whisper.cpp
cmake -S ../whisper.cpp -B ../whisper.cpp/build-vulkan -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=ON -DWHISPER_BUILD_SERVER=ON
cmake --build ../whisper.cpp/build-vulkan --target whisper-server --parallel
```

In `.env`, set the GPU server path. Keep the CPU binaries installed for fallback.

```dotenv
WHISPER_SERVER_BACKEND=vulkan
WHISPER_SERVER_BIN=../whisper.cpp/build-vulkan/bin/whisper-server
```

## Build Whisper for CPU

Use this Linux option when the prebuilt archive is unavailable for your distribution or architecture. Install a C++ compiler, Make, and CMake. Run the following from the bot folder.

```bash
git clone --branch v1.9.6 --depth 1 https://github.com/ggml-org/whisper.cpp.git ../whisper.cpp
cmake -S ../whisper.cpp -B ../whisper.cpp/build-cpu -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=OFF -DWHISPER_BUILD_SERVER=ON
cmake --build ../whisper.cpp/build-cpu --target whisper-cli whisper-server --parallel
```

Add these settings to `.env`. Keep the build directory so the executables can find their shared libraries. If you have already cloned whisper.cpp, reuse the existing checkout for either build.

```dotenv
WHISPER_SERVER_BACKEND=cpu
WHISPER_CPU_SERVER_BIN=../whisper.cpp/build-cpu/bin/whisper-server
WHISPER_BIN=../whisper.cpp/build-cpu/bin/whisper-cli
```

## Verify the backend

Open **Resources → System log** after starting the bot and check these messages.

- `Whisper en ready` and `Whisper es ready`. Both language workers have started.
- `Persistent Whisper active (vulkan)` or `Persistent Whisper active (cpu)`. This shows which backend the bot is actually running.
- `Falling back to whisper-cli`. The persistent servers failed to start. Check the preceding log messages and the configured model and executable paths.

![Resources view showing the English and Spanish Whisper servers ready and the Vulkan backend active](images/whisper-resources.png)

*The Windows dashboard showing Vulkan worker startup with Discord offline. The workers are idle, so the completed job count is zero.*

When a Vulkan server fails to initialize, the bot tries the configured CPU server. If no server starts, it falls back to the CLI. After a successful startup, an individual failed inference can also be retried through the CLI. On Linux, `vulkaninfo --summary` can confirm that your driver detects the GPU. Use the backend log to verify what Whisper selected.

## GPU activity on Linux

AMD uses the driver's GPU busy percentage and DRM client counters. Intel reports per-process activity where i915 or Xe exposes engine or cycle counters. NVIDIA uses nvidia-smi and its optional pmon samples. A driver may report overall usage without process data, or the reverse. Missing readings show N/A. A short transcription can finish between samples.

The startup log confirms the active engine. To force CPU, set `WHISPER_SERVER_BACKEND=cpu` in .env and restart.
