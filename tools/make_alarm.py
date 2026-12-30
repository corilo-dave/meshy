"""Makes meshy/static/alarm.wav, the sound for a call for help: python -m tools.make_alarm

Three rising pairs of tones, then a pause, so that it can repeat. It starts with a moment of
silence: a phone only plays it later if a tap has played a little of it before.
"""

import math
import struct
import wave
from pathlib import Path

RATE = 11025
PARTS = [(0, 0.08), *[(740, 0.16), (988, 0.22), (0, 0.08)] * 3, (0, 0.75)]


def main() -> None:
    samples = []
    for tone, seconds in PARTS:
        count = int(RATE * seconds)
        for i in range(count):
            edge = min(1, i / 60, (count - i) / 60)  # no clicks
            wave_ = math.sin(2 * math.pi * tone * i / RATE)
            samples.append(int(30000 * edge * max(-1, min(1, 1.6 * wave_))))
    path = Path(__file__).parent.parent / "meshy" / "static" / "alarm.wav"
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes(struct.pack(f"<{len(samples)}h", *samples))
    print(path, path.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
