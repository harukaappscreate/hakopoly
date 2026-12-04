"""Verify hakopoly JS audio synthesis matches Pyxel 3.0.5 Sound.save() / Music.save()."""
import json
import math
import wave
from pathlib import Path
import numpy as np
import pyxel

TMP_DIR = Path("/tmp/hakopoly_verify")


def read_wav(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        assert w.getnchannels() == 1
        assert w.getframerate() == 22050
        assert w.getsampwidth() == 2
        raw = w.readframes(w.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float64)


def compare(name: str, js_wav: Path, py_wav: Path):
    js = read_wav(js_wav)
    py = read_wav(py_wav)
    n = min(len(js), len(py))
    assert n > 2000, f"{name}: too short {n}"
    js_d = len(js) / 22050.0
    py_d = len(py) / 22050.0
    dur_diff = abs(js_d - py_d)

    a = js[:n]
    b = py[:n]
    rms_a = math.sqrt(float(np.mean(a * a)))
    rms_b = math.sqrt(float(np.mean(b * b)))
    rms_db = 20.0 * math.log10(max(1e-9, rms_a) / max(1e-9, rms_b))

    win = 220
    frames = n // win
    ea = np.sqrt(np.mean(a[: frames * win].reshape(frames, win) ** 2, axis=1))
    eb = np.sqrt(np.mean(b[: frames * win].reshape(frames, win) ** 2, axis=1))
    env_corr = float(np.corrcoef(ea, eb)[0, 1]) if np.std(ea) > 0 and np.std(eb) > 0 else 1.0

    hann = np.hanning(n)
    fa = np.log1p(np.abs(np.fft.rfft(a * hann)))
    fb = np.log1p(np.abs(np.fft.rfft(b * hann)))
    spec_cos = float(np.dot(fa, fb) / (np.linalg.norm(fa) * np.linalg.norm(fb) + 1e-12))

    print(
        f"{name}: pyDur={py_d:.3f}s jsDur={js_d:.3f}s durDiff={dur_diff:.4f}s "
        f"rmsDiff={rms_db:+.4f}dB envCorr={env_corr:.5f} specCos={spec_cos:.5f}"
    )
    assert abs(rms_db) < 0.5, f"{name}: rmsDiff too high ({rms_db:.4f} dB)"
    assert env_corr >= 0.98, f"{name}: envCorr too low ({env_corr:.5f})"
    assert spec_cos >= 0.98, f"{name}: specCos too low ({spec_cos:.5f})"


def main():
    meta = json.loads((TMP_DIR / "audio_meta.json").read_text("utf-8"))
    pyxel.init(64, 64, quit_key=pyxel.KEY_NONE)
    assert pyxel.VERSION == "3.0.5"

    for key in ["star_drift_bgm", "hako_shift_bgm"]:
        for c in pyxel.channels:
            c.gain = 0.125
        channels = meta[key]["bgm"]
        for i, mml in enumerate(channels):
            pyxel.sounds[i].mml(mml)
        pyxel.musics[0].set(*[[i] for i in range(len(channels))])
        js_wav = TMP_DIR / f"{key}.wav"
        dur = round(len(read_wav(js_wav)) / 22050.0, 6)
        out_py = TMP_DIR / f"{key}_py.wav"
        pyxel.musics[0].save(str(out_py), dur)
        compare(key, js_wav, out_py)

    sfx_cases = [
        ("sfx_ring", "T200 @1 Q90 V110 O5 L16 E G B >E4"),
        ("sfx_hit", "T160 @3 Q70 V115 O3 L16 @ENV1{127,8,0} @ENV1 G F D C4"),
    ]
    for name, mml in sfx_cases:
        pyxel.channels[0].gain = 0.125
        pyxel.sounds[0].mml(mml)
        js_wav = TMP_DIR / f"{name}.wav"
        dur = round(len(read_wav(js_wav)) / 22050.0, 6)
        out_py = TMP_DIR / f"{name}_py.wav"
        pyxel.sounds[0].save(str(out_py), dur)
        compare(name, js_wav, out_py)

    print("PYXEL305_AUDIO_PARITY_OK")


if __name__ == "__main__":
    main()
