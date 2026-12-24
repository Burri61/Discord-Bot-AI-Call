# Set up whisper.cpp

The bot prefers a Vulkan-enabled `whisper-server` and loads separate Spanish and English model instances. A CPU server is tried next. The CLI is the fallback when the persistent server is unavailable or an inference fails. Inspect the **Resources** log for the backend and startup status of each process.

## Download models

Create `whisper/models/` in this repository. Download [ggml-small.bin](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-small.bin) for Spanish and [ggml-small.en.bin](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-small.en.bin) for English into that directory. These files are about 466 MiB each. Model names ending in `.en` only support English. [Official model catalog](https://github.com/ggml-org/whisper.cpp/blob/master/models/README.md).

| Model | When to try it |
| --- | --- |
| `base` / `base.en` | Lower memory and latency, with a potential accuracy tradeoff. |
| `small` / `small.en` | Balanced starting point for Spanish and English. |
| `medium` or `medium-q5_0` | Compare on the phrases and accents your server commonly uses. |
| `large-v3-turbo` or `large-v3-turbo-q5_0` | Another multilingual option when Small misses too many phrases. Check latency and memory with both workers running. |

Download GGML weights from the [Whisper model files on Hugging Face](https://huggingface.co/ggerganov/whisper.cpp/tree/main). To try another model, point `WHISPER_MODEL_ES` or `WHISPER_MODEL_EN` at its file in `.env`. You can point both settings at the same multilingual file. Each worker loads its own copy into memory. Compare missed phrases and false positives in observation mode before enabling automatic disconnects.

## Build the binaries

Install Git, CMake, and a C++ compiler. On Windows, use Visual Studio Build Tools with **Desktop development with C++**. On Linux, install your distribution's build tools. Vulkan builds also need a Vulkan-capable graphics driver and development tools. On Windows, install the Vulkan SDK. On Linux, install the Vulkan headers, loader development files, and shader tools such as `glslc` if required by the build. [whisper.cpp Vulkan build guide](https://github.com/ggml-org/whisper.cpp#vulkan-support).

Clone whisper.cpp into a **separate directory** from the bot and run these commands from the whisper.cpp checkout. Version 1.9.6 is a starting point for a fresh build. [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6).

```sh
git clone --branch v1.9.6 --depth 1 https://github.com/ggml-org/whisper.cpp.git
cd whisper.cpp
cmake -S . -B build-cpu -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=OFF -DWHISPER_BUILD_SERVER=ON
cmake --build build-cpu --config Release --target whisper-cli whisper-server --parallel
```

For Vulkan, build a second copy.

```sh
cmake -S . -B build-vulkan -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=ON -DWHISPER_BUILD_SERVER=ON
cmake --build build-vulkan --config Release --target whisper-cli whisper-server --parallel
```

Executables are normally in `build-*/bin/Release/` on Windows with a Visual Studio generator and `build-*/bin/` on Linux. For Windows builds, keep runtime DLLs alongside the executables. You can also use official artifacts that include the server and CLI. [whisper.cpp releases](https://github.com/ggml-org/whisper.cpp/releases).

## Point the bot to your build

Paths in the table are relative to the bot checkout. You can keep builds in place by setting paths explicitly instead.

| Runtime | Windows folder | Linux folder |
| --- | --- | --- |
| CPU | `whisper/bin/Release/` | `whisper/bin/Release/` |
| Vulkan | `whisper/bin/Vulkan/` | `whisper/bin/vulkan/` |

For Vulkan and CPU builds kept outside the project, set the executable paths in `.env`.

- `WHISPER_SERVER_BIN` points to the Vulkan server. Set `WHISPER_SERVER_BACKEND=vulkan` for a custom Vulkan path.
- `WHISPER_CPU_SERVER_BIN` points to the CPU server. The bot starts this server with `--no-gpu`.
- `WHISPER_BIN` points to the CLI executable, usually the CPU build.

Windows executables end in `.exe`. Linux binaries need execute permission. To force the CPU backend with a CPU-only install, set `WHISPER_SERVER_BACKEND=cpu` and leave `WHISPER_SERVER_BIN` unset or point it to your CPU server. The bot reads these settings at process startup.

Check the **Resources** log for a line confirming the Vulkan backend or reporting a CPU fallback. On Linux, `vulkaninfo --summary` can verify driver detection. GPU utilization in the dashboard uses Windows counters. On Linux, confirm Vulkan in the log.
