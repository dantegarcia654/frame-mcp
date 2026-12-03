"""Rebuild FRAME's original generic mouse-click sound; no recordings or downloads.
Optional developer tool; the runtime uses the packaged WAV. 48 kHz mono PCM.
"""
import math
import random
import wave
from pathlib import Path

sample_rate = 48000
duration = 0.08
rng = random.Random(1203)
values = []
filtered = 0.0
for i in range(round(sample_rate * duration)):
    t = i / sample_rate
    filtered += 0.6 * (rng.uniform(-1, 1) - filtered)
    attack = min(1, t / 0.0004)
    press = attack * math.exp(-t / 0.0035)
    release_t = t - 0.011
    release = min(1, max(0, release_t) / 0.0004) * math.exp(-max(0, release_t) / 0.005) if release_t >= 0 else 0
    shell = math.sin(2 * math.pi * 1900 * t) * math.exp(-t / 0.008)
    values.append(filtered * (press + 0.55 * release) + 0.13 * shell * attack)
mean = sum(values) / len(values)
values = [v - mean for v in values]
peak = max(abs(v) for v in values)
values = [v / peak * 10 ** (-12 / 20) * min(1, i / 24, (len(values) - 1 - i) / 144) for i, v in enumerate(values)]
file = Path(__file__).resolve().parents[1] / 'skills/click-on-cuts/assets/mouse-click.wav'
file.parent.mkdir(parents=True, exist_ok=True)
with wave.open(str(file), 'wb') as out:
    out.setnchannels(1)
    out.setsampwidth(2)
    out.setframerate(sample_rate)
    out.writeframes(b''.join(round(v * 32767).to_bytes(2, 'little', signed=True) for v in values))
print(file)
