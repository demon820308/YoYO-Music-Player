"""MMS_FA forced lyrics alignment sidecar for YoYO Music."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch
import torchaudio
from pypinyin import Style, lazy_pinyin

CHUNK_SECONDS = 30
MIN_CUDA_FREE_BYTES = int(1.8 * 1024**3)
LRC_META_RE = re.compile(r"^\[(ti|ar|al|by|au|re|ve|length):[^\]]*\]$", re.IGNORECASE)
LRC_OFFSET_RE = re.compile(r"^\[offset:[^\]]*\]$", re.IGNORECASE)
TAG_LINE_RE = re.compile(r"^\[[^\]]+\]$")
LRC_TIME_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]")
LRC_PREFIX_RE = re.compile(r"^(?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*)+")
INLINE_WORD_TIME_RE = re.compile(r"<\d{1,2}:\d{2}(?:\.\d{1,3})?>")


def _pick_device(device_mode: str = "auto") -> torch.device:
    mode = str(device_mode or "auto").lower()
    if mode == "cpu" or not torch.cuda.is_available():
        return torch.device("cpu")
    if mode == "cuda":
        return torch.device("cuda")
    try:
        free_bytes, _ = torch.cuda.mem_get_info()
        if free_bytes >= MIN_CUDA_FREE_BYTES:
            return torch.device("cuda")
    except Exception:
        pass
    return torch.device("cpu")


def _load_audio_mono(audio_path: Path, target_sr: int) -> torch.Tensor:
    try:
        data, sr = sf.read(str(audio_path), dtype="float32")
        mono = data.mean(axis=1) if data.ndim == 2 else data
        wav = torch.from_numpy(np.ascontiguousarray(mono)).unsqueeze(0)
        if sr != target_sr:
            wav = torchaudio.functional.resample(wav, sr, target_sr)
    except Exception as sf_err:
        # Fallback to ffmpeg for formats libsndfile cannot decode (e.g. m4a/aac/wma).
        try:
            proc = subprocess.run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-i",
                    str(audio_path),
                    "-f",
                    "f32le",
                    "-ac",
                    "1",
                    "-ar",
                    str(target_sr),
                    "pipe:1",
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=True,
            )
            mono = np.frombuffer(proc.stdout, dtype=np.float32).copy()
            if mono.size == 0:
                raise RuntimeError("ffmpeg decoded empty audio")
            wav = torch.from_numpy(mono).unsqueeze(0)
        except Exception as ff_err:
            raise RuntimeError(f"无法解码音频文件: {sf_err} / {ff_err}") from ff_err

    # High-pass >150Hz to attenuate kick/sub-bass while preserving vocal fundamentals.
    wav = torchaudio.functional.highpass_biquad(wav, target_sr, cutoff_freq=150.0)
    peak = wav.abs().max()
    if peak > 0:
        wav = wav / peak
    return wav


def _infer_emission(model: torch.nn.Module, wav: torch.Tensor, sample_rate: int, device: torch.device) -> torch.Tensor:
    chunk_len = CHUNK_SECONDS * sample_rate
    ems: list[torch.Tensor] = []
    model.to(device)
    try:
        with torch.inference_mode():
            for start in range(0, wav.shape[1], chunk_len):
                end = min(wav.shape[1], start + chunk_len)
                em, _ = model(wav[:, start:end].to(device))
                ems.append(torch.log_softmax(em, dim=-1).cpu())
        return torch.cat(ems, dim=1)
    finally:
        if device.type == "cuda":
            model.to("cpu")
            torch.cuda.empty_cache()


def _text_to_mms_tokens(line: str, valid_labels: set[str]) -> list[str]:
    clean = INLINE_WORD_TIME_RE.sub("", LRC_PREFIX_RE.sub("", line)).strip()
    parts = re.findall(r"[\u4e00-\u9fff]+|[A-Za-z0-9']+", clean)
    words: list[str] = []
    for part in parts:
        if re.match(r"^[A-Za-z0-9']+$", part):
            w = "".join(ch for ch in part.lower() if ch in valid_labels)
            if w:
                words.append(w)
        else:
            for py in lazy_pinyin(part, style=Style.NORMAL):
                w = "".join(ch for ch in py.lower() if ch in valid_labels)
                if w:
                    words.append(w)
    return words


def _fmt_lrc_time(sec: float) -> str:
    sec = max(0.0, sec)
    m = int(sec // 60)
    s = sec - m * 60
    return f"[{m:02d}:{s:05.2f}]"


def _parse_input_lines(raw_lyrics: str) -> tuple[list[str], list[str]]:
    meta_lines: list[str] = []
    timed_entries: list[tuple[float, int, str]] = []
    plain_entries: list[tuple[int, str]] = []

    for idx, raw in enumerate(str(raw_lyrics).splitlines()):
        ln = raw.strip()
        if not ln:
            continue
        if LRC_OFFSET_RE.match(ln):
            continue
        if LRC_META_RE.match(ln):
            meta_lines.append(ln)
            continue
        prefix = LRC_PREFIX_RE.match(ln)
        if prefix:
            text = INLINE_WORD_TIME_RE.sub("", ln[prefix.end():]).strip()
            if not text:
                continue
            stamps = LRC_TIME_RE.findall(prefix.group(0))
            for mm, ss, frac in stamps:
                ms = float(f"0.{frac}") if frac else 0.0
                timed_entries.append((int(mm) * 60 + int(ss) + ms, idx, text))
        else:
            text = INLINE_WORD_TIME_RE.sub("", ln).strip()
            if text:
                plain_entries.append((idx, text))

    if timed_entries and not plain_entries:
        timed_entries.sort(key=lambda x: (x[0], x[1]))
        return meta_lines, [t[2] for t in timed_entries]

    merged: list[tuple[int, str]] = [(idx, txt) for _, idx, txt in timed_entries] + plain_entries
    merged.sort(key=lambda x: x[0])
    return meta_lines, [m[1] for m in merged]


def align_lyrics_for_audio(audio_path: Path, raw_lyrics: str, device_mode: str = "auto") -> str:
    meta_lines, clean_lines = _parse_input_lines(raw_lyrics)
    if not clean_lines:
        raise ValueError("歌词为空，无法对齐")

    bundle = torchaudio.pipelines.MMS_FA
    model = bundle.get_model(with_star=False).eval()
    tokenizer = bundle.get_tokenizer()
    aligner = bundle.get_aligner()
    valid_labels = set(bundle.get_labels())

    wav = _load_audio_mono(audio_path, target_sr=bundle.sample_rate)
    duration_sec = wav.shape[1] / bundle.sample_rate
    if duration_sec <= 0:
        raise ValueError("音频时长无效")

    device = _pick_device(device_mode)
    try:
        emission = _infer_emission(model, wav, bundle.sample_rate, device)
    except RuntimeError as exc:
        if device.type == "cuda" and "out of memory" in str(exc).lower():
            emission = _infer_emission(model, wav, bundle.sample_rate, torch.device("cpu"))
        else:
            raise

    num_frames = emission.shape[1]
    frame_dur = duration_sec / num_frames

    transcript_words: list[str] = []
    line_word_ranges: list[tuple[int, int] | None] = []
    for text in clean_lines:
        if TAG_LINE_RE.match(text):
            line_word_ranges.append(None)
            continue
        words = _text_to_mms_tokens(text, valid_labels)
        if not words:
            line_word_ranges.append(None)
            continue
        start_idx = len(transcript_words)
        transcript_words.extend(words)
        line_word_ranges.append((start_idx, len(transcript_words)))

    if not transcript_words:
        raise ValueError("未找到可对齐的中英文歌词内容")

    tokens = tokenizer(transcript_words)
    word_spans = aligner(emission[0].cpu(), tokens)

    line_times: list[float | None] = []
    for rng in line_word_ranges:
        if rng is None:
            line_times.append(None)
            continue
        line_times.append(word_spans[rng[0]][0].start * frame_dur)

    last_t = 0.0
    for i in range(len(line_times)):
        if line_times[i] is None:
            nxt = next((line_times[j] for j in range(i + 1, len(line_times)) if line_times[j] is not None), None)
            line_times[i] = max(0.0, nxt - 0.1) if nxt is not None else last_t
        last_t = line_times[i] or last_t

    out_lines = list(meta_lines) + [f"{_fmt_lrc_time(t or 0.0)}{text}" for t, text in zip(line_times, clean_lines)]
    return "\n".join(out_lines) + "\n"


def main() -> None:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="MMS_FA forced lyrics alignment")
    parser.add_argument("--audio", required=True, help="Audio file path")
    parser.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto")
    parser.add_argument("--json", action="store_true", help="Read raw_lyrics JSON from stdin and emit JSON LRC")
    args = parser.parse_args()

    audio_path = Path(args.audio)
    if not audio_path.is_file():
        raise FileNotFoundError(f"音频文件不存在: {audio_path}")

    payload: dict[str, Any] = json.loads(sys.stdin.read() or "{}") if args.json else {}
    lrc = align_lyrics_for_audio(audio_path, raw_lyrics=payload.get("raw_lyrics") or "", device_mode=args.device)
    if args.json:
        print(json.dumps({"lrc": lrc}, ensure_ascii=False))
    else:
        print(lrc)


if __name__ == "__main__":
    main()
