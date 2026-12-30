"""
Load MONAI Model Zoo bundles (config + weights) once per process.

Each bundle's own config file defines the network and preprocessing, so the
service runs the models exactly as published.  Weights are loaded on CPU
unless settings.device says otherwise.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import structlog
import torch

from app.core.config import settings

log = structlog.get_logger()

_cache: dict[str, LoadedBundle] = {}
_lock = threading.Lock()


class BundleMissingError(RuntimeError):
    """Bundle files are not in the image — run scripts/download_bundle.py and rebuild."""


@dataclass
class LoadedBundle:
    name: str
    version: str
    root: Path
    parser: Any  # monai.bundle.ConfigParser
    network: torch.nn.Module

    @property
    def provenance(self) -> dict[str, str]:
        return {"model": self.name, "model_version": self.version}


def bundle_root(name: str) -> Path:
    return settings.bundle_dir / name


def _config_file(root: Path) -> Path:
    for fname in ("inference.json", "inference.yaml"):
        p = root / "configs" / fname
        if p.exists():
            return p
    raise BundleMissingError(f"{root.name}: configs/inference.json|yaml not found")


def _weights_file(name: str, root: Path) -> Path:
    candidates = ["model.pt"]
    if name == "wholeBody_ct_segmentation" and not settings.wholebody_highres:
        candidates = ["model_lowres.pt", "model.pt"]
    for c in candidates:
        if (root / "models" / c).exists():
            return root / "models" / c
    raise BundleMissingError(
        f"{name}: weights not found in {root / 'models'} — run scripts/download_bundle.py"
    )


def _state_dict(raw: Any) -> dict:
    if isinstance(raw, dict):
        for key in ("model", "network_weights", "state_dict"):
            if key in raw and isinstance(raw[key], dict):
                return raw[key]
    return raw


def _force_device(cfg: object) -> None:
    """
    Point every hard-coded CUDA device in a bundle config at the service device.

    Released bundles are written for GPUs — e.g. pancreas_ct_dints_segmentation
    0.5.2 sets ``dints_space.device: "$torch.device('cuda')"`` — which crashes on a
    CPU-only server ("Found no NVIDIA driver").  Network weights are device-agnostic,
    so the model itself is unchanged.
    """
    items = (
        cfg.items() if isinstance(cfg, dict) else enumerate(cfg) if isinstance(cfg, list) else []
    )
    for key, value in list(items):
        if isinstance(value, (dict, list)):
            _force_device(value)
        elif (
            isinstance(value, str)
            and "cuda" in value
            and (key == "device" or "torch.device(" in value)
            and value.lstrip("$").strip().startswith("torch.device(")
        ):
            cfg[key] = "@device"


def load(name: str) -> LoadedBundle:
    """Parse the bundle config, build the network and load its weights (cached)."""
    with _lock:
        if name in _cache:
            return _cache[name]

        from monai.bundle import ConfigParser

        root = bundle_root(name)
        if not root.exists():
            raise BundleMissingError(f"{name}: bundle folder {root} is missing")

        parser = ConfigParser()
        parser.read_config(str(_config_file(root)))
        meta_path = root / "configs" / "metadata.json"
        version = "unknown"
        if meta_path.exists():
            parser.read_meta(str(meta_path))
            version = json.loads(meta_path.read_text()).get("version", "unknown")

        parser["bundle_root"] = str(root)
        parser["device"] = f"$torch.device('{settings.device}')"
        if "arch_ckpt" in parser.config:  # pancreas DiNTS search code
            # PyTorch ≥ 2.6 defaults to weights_only=True, which rejects this
            # file's numpy arrays; it ships inside the trusted bundle.
            parser["arch_ckpt"] = (
                "$torch.load(@arch_ckpt_path, map_location='cpu', weights_only=False)"
            )
        _force_device(parser.config)  # released configs hard-code CUDA
        if "displayable_configs" in parser.config:  # wholeBody: 3 mm vs 1.5 mm
            parser["displayable_configs"]["highres"] = settings.wholebody_highres

        weights = _weights_file(name, root)
        if name == "wholeBody_ct_segmentation" and weights.name == "model.pt":
            parser["displayable_configs"]["highres"] = True  # only the 1.5 mm file exists

        network = parser.get_parsed_content("network_def", instantiate=True)
        state = _state_dict(torch.load(weights, map_location="cpu", weights_only=False))
        missing, unexpected = network.load_state_dict(state, strict=False)
        if missing:
            log.warning(
                "bundle_weights_partial",
                bundle=name,
                missing=len(missing),
                unexpected=len(unexpected),
            )
        network.to(torch.device(settings.device)).eval()

        loaded = LoadedBundle(name=name, version=version, root=root, parser=parser, network=network)
        _cache[name] = loaded
        log.info("bundle_loaded", bundle=name, version=version, weights=weights.name)
        return loaded


def available(name: str) -> bool:
    root = bundle_root(name)
    try:
        _config_file(root)
        _weights_file(name, root)
        return True
    except BundleMissingError:
        return False
