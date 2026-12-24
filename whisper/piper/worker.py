import ctypes
import json
import os
import sys
import wave
from pathlib import Path


def limit_windows_resources():
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    process = kernel32.GetCurrentProcess()

    set_priority = kernel32.SetPriorityClass
    set_priority.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    set_priority.restype = ctypes.c_int
    if not set_priority(process, 0x00004000):
        raise ctypes.WinError(ctypes.get_last_error())

    set_affinity = kernel32.SetProcessAffinityMask
    set_affinity.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
    set_affinity.restype = ctypes.c_int
    cpu_count = os.cpu_count() or 1
    cpu_limit = min(cpu_count, 2)
    affinity_mask = (1 << cpu_limit) - 1
    if not set_affinity(process, affinity_mask):
        raise ctypes.WinError(ctypes.get_last_error())


def convert_to_discord_format(source_path: Path, output_path: Path):
    import numpy as np

    with wave.open(str(source_path), "rb") as source:
        source_rate = source.getframerate()
        source_channels = source.getnchannels()
        if source.getsampwidth() != 2 or source_channels != 1 or source_rate <= 0:
            raise ValueError("Piper generated an unsupported WAV format.")
        source_samples = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2")

    if source_samples.size == 0:
        raise ValueError("Piper generated no audio.")

    target_length = round(source_samples.size * 48_000 / source_rate)
    source_positions = np.arange(source_samples.size, dtype=np.float64)
    target_positions = np.arange(target_length, dtype=np.float64) * source_rate / 48_000
    resampled = np.interp(target_positions, source_positions, source_samples)
    stereo = np.column_stack((resampled, resampled))
    pcm = np.rint(np.clip(stereo, -32768, 32767)).astype("<i2")

    with wave.open(str(output_path), "wb") as output:
        output.setnchannels(2)
        output.setsampwidth(2)
        output.setframerate(48_000)
        output.writeframes(pcm.tobytes())


def main():
    model_path = Path(sys.argv[1])
    output_path = Path(sys.argv[2])
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    text = request.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Piper received no text.")

    if sys.platform == "win32":
        limit_windows_resources()
    elif sys.platform == "linux":
        available_cpus = sorted(os.sched_getaffinity(0))
        os.sched_setaffinity(0, available_cpus[:2])
        os.nice(5)
    from piper_tts import PiperVoice, SynthesisConfig

    voice = PiperVoice.load(model_path, use_cuda=False)
    volume = request.get("volume")
    if not isinstance(volume, (int, float)) or not 0 <= volume <= 1:
        raise ValueError("Piper volume must be between 0 and 1.")
    speaker_id = request.get("speakerId")
    synthesis_options = {"volume": volume}
    if speaker_id is not None:
        if isinstance(speaker_id, bool) or not isinstance(speaker_id, int) or speaker_id < 0:
            raise ValueError("Invalid speaker ID.")
        synthesis_options["speaker_id"] = speaker_id

    source_path = output_path.with_name(output_path.name + ".piper.wav")
    try:
        with wave.open(str(source_path), "wb") as output:
            voice.synthesize_wav(text, output, syn_config=SynthesisConfig(**synthesis_options))
        convert_to_discord_format(source_path, output_path)
    finally:
        source_path.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
