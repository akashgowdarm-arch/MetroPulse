from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

import joblib

from app.ml.features import FEATURE_SCHEMA_VERSION

SUPPORTED_DATA_MODES = ("SIMULATED", "REAL")


class RegistrySecurityError(Exception):
    """Raised when artifact paths, hashes, or real/sim activation constraints are violated."""


def default_registry_root() -> Path:
    return Path(__file__).resolve().parents[2] / "artifacts" / "registry"


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _load_index(root: Path) -> dict:
    idx_path = root / "index.json"
    if not idx_path.exists():
        return {
            "activeRealVersion": None,
            "activeSimulatedVersion": None,
            "versions": {},
        }
    return json.loads(idx_path.read_text(encoding="utf-8"))


def _save_index(root: Path, index: dict) -> None:
    root.mkdir(parents=True, exist_ok=True)
    idx_path = root / "index.json"
    tmp_path = root / "index.json.tmp"
    tmp_path.write_text(json.dumps(index, indent=2), encoding="utf-8")
    tmp_path.replace(idx_path)


def register_model_artifact(
    *,
    bundle: dict,
    manifest: dict,
    registry_root: Path | None = None,
    activate_for_mode: Literal["SIMULATED", "REAL"] | None = None,
) -> dict:
    """Persist a verified model bundle + manifest with SHA-256 integrity checks."""
    root = (registry_root or default_registry_root()).resolve()
    model_version = str(manifest["modelVersion"])
    if "/" in model_version or "\\" in model_version or ".." in model_version:
        raise RegistrySecurityError("Invalid modelVersion identifier.")

    data_mode = str(manifest["dataMode"]).upper()
    if data_mode not in SUPPORTED_DATA_MODES:
        raise RegistrySecurityError(f"Unsupported model dataMode: {data_mode}")

    if activate_for_mode == "REAL" and data_mode != "REAL":
        raise RegistrySecurityError(
            "Forbidden: A SIMULATED model cannot be promoted as an active REAL operational model."
        )

    version_dir = (root / "versions" / model_version).resolve()
    if not str(version_dir).startswith(str(root)):
        raise RegistrySecurityError("Path traversal blocked in artifact registry.")
    version_dir.mkdir(parents=True, exist_ok=True)

    artifact_path = version_dir / "model_bundle.joblib"
    joblib.dump(bundle, artifact_path, compress=3)
    artifact_sha256 = _sha256_file(artifact_path)

    full_manifest = {
        **manifest,
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "artifactFilename": artifact_path.name,
        "artifactSha256": artifact_sha256,
        "registeredAtUtc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    manifest_path = version_dir / "manifest.json"
    manifest_path.write_text(json.dumps(full_manifest, indent=2), encoding="utf-8")

    index = _load_index(root)
    index["versions"][model_version] = {
        "modelVersion": model_version,
        "algorithm": full_manifest["algorithm"],
        "dataMode": data_mode,
        "datasetId": full_manifest["datasetId"],
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "artifactSha256": artifact_sha256,
        "status": full_manifest.get("status", "validated"),
        "registeredAtUtc": full_manifest["registeredAtUtc"],
        "metricsSummary": full_manifest.get("metricsSummary", {}),
    }

    if activate_for_mode == "SIMULATED":
        index["activeSimulatedVersion"] = model_version
        index["versions"][model_version]["status"] = "active"
    elif activate_for_mode == "REAL":
        index["activeRealVersion"] = model_version
        index["versions"][model_version]["status"] = "active"

    _save_index(root, index)
    return full_manifest


def load_active_model_bundle(
    *,
    mode: Literal["SIMULATED", "REAL"],
    registry_root: Path | None = None,
) -> tuple[dict, dict]:
    """
    Safely load an active verified artifact matching the requested mode,
    verifying path confinement, featureSchemaVersion, and SHA-256 digest before joblib.load.
    """
    root = (registry_root or default_registry_root()).resolve()
    index = _load_index(root)
    version = (
        index.get("activeSimulatedVersion")
        if mode == "SIMULATED"
        else index.get("activeRealVersion")
    )
    if not version:
        raise FileNotFoundError(
            f"No active {mode} forecasting model is registered in {root}."
        )

    entry = index.get("versions", {}).get(version)
    if not entry:
        raise RegistrySecurityError(f"Missing registry metadata for version '{version}'.")
    if entry.get("dataMode") != mode:
        raise RegistrySecurityError(
            f"Mode mismatch: version '{version}' has mode {entry.get('dataMode')}, expected {mode}."
        )
    if entry.get("featureSchemaVersion") != FEATURE_SCHEMA_VERSION:
        raise RegistrySecurityError(
            f"Feature schema mismatch for version '{version}'."
        )

    version_dir = (root / "versions" / str(version)).resolve()
    if not str(version_dir).startswith(str(root)):
        raise RegistrySecurityError("Unsafe model version path.")

    artifact_path = version_dir / "model_bundle.joblib"
    manifest_path = version_dir / "manifest.json"
    if not artifact_path.exists() or not manifest_path.exists():
        raise FileNotFoundError(f"Model artifact files missing for version '{version}'.")

    actual_sha = _sha256_file(artifact_path)
    expected_sha = entry.get("artifactSha256")
    if actual_sha != expected_sha:
        raise RegistrySecurityError(
            f"SHA-256 mismatch on '{version}': expected {expected_sha}, got {actual_sha}."
        )

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    bundle = joblib.load(artifact_path)
    return bundle, manifest


def rollback_active_version(
    *,
    mode: Literal["SIMULATED", "REAL"],
    target_version: str,
    registry_root: Path | None = None,
) -> dict:
    root = (registry_root or default_registry_root()).resolve()
    index = _load_index(root)
    entry = index.get("versions", {}).get(target_version)
    if not entry:
        raise FileNotFoundError(f"Version '{target_version}' not found in registry.")
    if entry.get("dataMode") != mode:
        raise RegistrySecurityError(
            f"Cannot activate {entry.get('dataMode')} model as {mode}."
        )
    if entry.get("featureSchemaVersion") != FEATURE_SCHEMA_VERSION:
        raise RegistrySecurityError("Incompatible featureSchemaVersion for rollback.")

    if mode == "SIMULATED":
        index["activeSimulatedVersion"] = target_version
    else:
        index["activeRealVersion"] = target_version
    entry["status"] = "active"
    _save_index(root, index)
    return index
