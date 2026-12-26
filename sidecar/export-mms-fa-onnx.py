"""One-time export script: torchaudio MMS_FA -> quantized ONNX + vocab JSON.

Usage (dev/build machine only, not bundled in the app):
    python sidecar/export-mms-fa-onnx.py --out-dir "%APPDATA%\\YoYoMusic\\models"
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

import torch
import torchaudio
from onnxruntime.quantization import QuantType, quantize_dynamic


class MmsFaLogProbWrapper(torch.nn.Module):
    def __init__(self, wrapper_model: torch.nn.Module) -> None:
        super().__init__()
        # Unwrap _Wav2Vec2Model so we can replace layer_norm(wav, wav.shape)
        # which uses a dynamic normalized_shape that TorchScript ONNX cannot export.
        self.model = wrapper_model.model
        self.normalize_waveform = bool(getattr(wrapper_model, "normalize_waveform", True))

    def forward(self, wav: torch.Tensor) -> torch.Tensor:
        if self.normalize_waveform:
            mean = wav.mean(dim=-1, keepdim=True)
            var = wav.var(dim=-1, unbiased=False, keepdim=True)
            wav = (wav - mean) / torch.sqrt(var + 1e-5)
        emission, _ = self.model(wav)
        return torch.log_softmax(emission, dim=-1)


def default_out_dir() -> Path:
    if os.name == "nt":
        appdata = os.environ.get("APPDATA")
        if appdata:
            return Path(appdata) / "YoYoMusic" / "models"
    return Path.home() / ".config" / "YoYoMusic" / "models"


def main() -> None:
    parser = argparse.ArgumentParser(description="Export torchaudio MMS_FA to INT8 ONNX")
    parser.add_argument("--out-dir", type=Path, default=default_out_dir())
    parser.add_argument("--keep-fp32", action="store_true", help="Keep intermediate FP32 ONNX file")
    args = parser.parse_args()

    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    fp32_path = out_dir / "mms_fa_fp32.onnx"
    int8_path = out_dir / "mms_fa_int8.onnx"
    vocab_path = out_dir / "mms_fa_vocab.json"

    print("Loading torchaudio.pipelines.MMS_FA (with_star=False)...")
    bundle = torchaudio.pipelines.MMS_FA
    model = bundle.get_model(with_star=False).eval()
    wrapper = MmsFaLogProbWrapper(model).eval()
    labels = list(bundle.get_labels(star=None)) if hasattr(bundle, "get_labels") else []
    if labels and labels[-1] == "*":
        labels = labels[:-1]

    dummy = torch.randn(1, bundle.sample_rate * 2, dtype=torch.float32)
    print(f"Exporting FP32 ONNX -> {fp32_path}")
    torch.onnx.export(
        wrapper,
        dummy,
        str(fp32_path),
        input_names=["waveform"],
        output_names=["log_probs"],
        dynamic_axes={
            "waveform": {0: "batch", 1: "samples"},
            "log_probs": {0: "batch", 1: "frames"},
        },
        opset_version=17,
    )

    print(f"Quantizing to INT8 -> {int8_path}")
    quantize_dynamic(
        model_input=str(fp32_path),
        model_output=str(int8_path),
        weight_type=QuantType.QInt8,
    )

    vocab_data = {
        "sample_rate": bundle.sample_rate,
        "labels": labels,
        "blank_id": 0,
    }
    vocab_path.write_text(json.dumps(vocab_data, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote vocab -> {vocab_path} ({len(labels)} labels)")

    if not args.keep_fp32 and fp32_path.exists():
        fp32_path.unlink()

    size_mb = int8_path.stat().st_size / (1024 * 1024)
    print(f"Done: {int8_path} ({size_mb:.1f} MB)")


if __name__ == "__main__":
    main()
