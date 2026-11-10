#!/usr/bin/env python3
"""Transcribe a video locally with faster-whisper, entirely offline after the
first model download.

Usage:
    python scripts/transcribir.py --video ruta.mp4 --out salida.txt [--model small]

Writes the transcript with timestamps to --out and prints the plain text to
stdout. Nothing is uploaded anywhere: the audio never leaves the machine.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path


def extraer_audio(video: Path, wav: Path) -> None:
    """ffmpeg decodes the audio track; faster-whisper would also accept the video,
    but a 16 kHz mono wav is smaller and far quicker to read."""
    import subprocess

    orden = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", str(video),
        "-vn", "-ac", "1", "-ar", "16000",
        str(wav),
    ]
    subprocess.run(orden, check=True)


def leer_wav(wav: Path):
    """Devuelve float32 mono normalizado, que es lo que espera faster-whisper."""
    import wave
    import numpy as np

    with wave.open(str(wav), "rb") as w:
        if w.getsampwidth() != 2:
            raise SystemExit("el wav debe ser de 16 bits")
        crudo = w.readframes(w.getnframes())
    return np.frombuffer(crudo, dtype=np.int16).astype(np.float32) / 32768.0


def transcribir(video: Path, modelo: str, idioma: str) -> list[tuple[float, float, str]]:
    from faster_whisper import WhisperModel

    wav = video.with_suffix(".whisper.wav")
    try:
        extraer_audio(video, wav)
        # CPU: int8 es lo que mantiene esto usable sin GPU.
        m = WhisperModel(modelo, device="cpu", compute_type="int8", cpu_threads=os.cpu_count())
        # El decodificador de PyAV de esta máquina está desalineado con
        # faster-whisper; le pasamos las muestras ya leídas del wav.
        segmentos, _info = m.transcribe(
            leer_wav(wav),
            language=idioma,
            beam_size=5,
            vad_filter=True,
        )
        return [(s.start, s.end, s.text.strip()) for s in segmentos]
    finally:
        wav.unlink(missing_ok=True)


def formato_tiempo(segundos: float) -> str:
    m, s = divmod(int(segundos), 60)
    return f"{m:02d}:{s:02d}"


def main() -> int:
    # En Windows la consola sale en cp1252 y revienta con tildes.
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description="Transcribe un vídeo con faster-whisper")
    ap.add_argument("--video", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--model", default="medium", help="tiny, base, small, medium, large-v3")
    ap.add_argument("--language", default="es")
    args = ap.parse_args()

    if not args.video.is_file():
        print(f"no existe el vídeo: {args.video}", file=sys.stderr)
        return 2

    segmentos = transcribir(args.video, args.model, args.language)
    if not segmentos:
        print("la transcripción salió vacía: revisá que el vídeo tenga audio", file=sys.stderr)
        return 3

    args.out.parent.mkdir(parents=True, exist_ok=True)
    lineas = [f"# {args.video.name} · modelo {args.model} · idioma {args.language}", ""]
    for inicio, fin, texto in segmentos:
        lineas.append(f"[{formato_tiempo(inicio)} → {formato_tiempo(fin)}] {texto}")
    args.out.write_text("\n".join(lineas) + "\n", encoding="utf-8")

    print("\n".join(texto for _i, _f, texto in segmentos))
    print(f"\n[{args.out}] {len(segmentos)} segmentos", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
