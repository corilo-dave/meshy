"""Makes meshy/static/alarm.wav, the sound for an alert: python -m tools.make_alarm

Three slow, rising calls, each a little louder than the last, then a pause, so that it can
repeat. Every call swells and fades: that is heard as well as a hard beep, but does not startle.
A phone only plays it later if a tap has played something before. That is silence.wav, a second of
nothing: when it was the start of this file, a slow phone let some of the alarm out.
"""

import math
import struct
import wave
from pathlib import Path

RATE = 22050
QUIET = 0.08  # seconds before the first call
LOUD = (0.35, 0.45, 0.55)  # of what a file can hold, for each call
CALL, GAP, PAUSE = 0.95, 0.3, 0.9  # seconds
LOW, HIGH = 440, 880  # small speakers play nothing much below this
OVERTONES = ((1, 1.0), (2, 0.35), (3, 0.12))  # rounder than one tone, softer than a buzzer


def call(loud: float) -> list[float]:
    samples, turn = [], 0.0
    for i in range(int(RATE * CALL)):
        at = i / (RATE * CALL)
        # It climbs fast at first and then settles on the high tone.
        turn += 2 * math.pi * LOW * (HIGH / LOW) ** math.sin(at * math.pi / 2) / RATE
        swell = min(1, at / 0.25) * min(1, (1 - at) / 0.35)
        swell = (1 - math.cos(math.pi * swell)) / 2
        tone = sum(part * math.sin(n * turn) for n, part in OVERTONES)
        samples.append(loud * swell * tone / sum(part for _, part in OVERTONES))
    return samples


def main() -> None:
    samples = [0.0] * int(RATE * QUIET)
    for loud in LOUD:
        samples += call(loud) + [0.0] * int(RATE * GAP)
    samples += [0.0] * int(RATE * PAUSE)
    path = Path(__file__).parent.parent / "meshy" / "static" / "alarm.wav"
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes(struct.pack(f"<{len(samples)}h", *(int(32767 * s) for s in samples)))
    print(path, path.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
