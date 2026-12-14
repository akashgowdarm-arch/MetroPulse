from __future__ import annotations

import argparse
import hashlib
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import PoissonRegressor, Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from app.ml.evaluation import (
    TimeslotBaselineForecaster,
    calibrate_residual_quantiles,
    compute_regression_metrics,
    enforce_horizon_coherence,
    evaluate_interval_coverage,
    evaluate_segmented_metrics,
    split_chronologically_with_purge,
)
from app.ml.features import (
    CATEGORICAL_FEATURES,
    FEATURE_SCHEMA_VERSION,
    HORIZONS_MINUTES,
    NUMERIC_FEATURES,
    build_feature_matrix_from_dataframe,
)
from app.ml.quality import assess_observation_quality
from app.ml.registry import default_registry_root, register_model_artifact
from app.ml.synthetic_generator import generate_synthetic_observations, save_dataset_snapshot

FEATURE_COLS = NUMERIC_FEATURES + CATEGORICAL_FEATURES


def _build_preprocessor(*, scale_numeric: bool) -> ColumnTransformer:
    num_steps = [("imputer", SimpleImputer(strategy="median"))]
    if scale_numeric:
        num_steps.append(("scaler", StandardScaler()))
    return ColumnTransformer(
        transformers=[
            ("num", Pipeline(steps=num_steps), NUMERIC_FEATURES),
            (
                "cat",
                OneHotEncoder(handle_unknown="ignore", sparse_output=False),
                CATEGORICAL_FEATURES,
            ),
        ],
        remainder="drop",
    )


def _fit_candidate_pipeline(
    algorithm: Literal["ridge", "poisson", "hist_gbdt"],
    train_x: pd.DataFrame,
    train_y: np.ndarray,
    seed: int,
) -> Pipeline:
    if algorithm == "ridge":
        pre = _build_preprocessor(scale_numeric=True)
        est = Ridge(alpha=2.0, random_state=seed)
    elif algorithm == "poisson":
        pre = _build_preprocessor(scale_numeric=True)
        est = PoissonRegressor(alpha=0.5, max_iter=200)
    elif algorithm == "hist_gbdt":
        pre = _build_preprocessor(scale_numeric=False)
        est = HistGradientBoostingRegressor(
            loss="squared_error",
            max_iter=90,
            max_depth=6,
            learning_rate=0.08,
            min_samples_leaf=30,
            random_state=seed,
        )
    else:
        raise ValueError(f"Unsupported algorithm: {algorithm}")

    pipe = Pipeline(steps=[("preprocess", pre), ("model", est)])
    pipe.fit(train_x, train_y)
    return pipe


def run_training_pipeline(
    *,
    observations_df: pd.DataFrame,
    dataset_manifest: dict,
    data_mode: Literal["SIMULATED", "REAL"],
    seed: int = 4205,
    registry_root: Path | None = None,
    activate: bool = False,
    model_version: str | None = None,
) -> dict:
    """
    Execute deterministic Phase 5 baseline + ML candidate training, purged chronological
    evaluation, validation-only residual calibration, coherence verification, and artifact registration.
    """
    t0 = time.perf_counter()

    # Enforce strict real vs simulated segregation
    if data_mode == "REAL":
        valid_modes = {"LIVE", "HISTORICAL"}
        if not set(observations_df["dataMode"].unique()).issubset(valid_modes):
            raise ValueError("REAL training dataset cannot contain SIMULATED rows.")
    else:
        observations_df = observations_df.loc[observations_df["dataMode"] == "SIMULATED"].copy()

    quality_report = assess_observation_quality(observations_df)
    if data_mode == "REAL" and not quality_report["sufficientForRealTraining"]:
        raise ValueError(
            "Insufficient real observation data for REAL training: "
            + "; ".join(quality_report["sufficiencyReasons"])
        )

    feat_df = build_feature_matrix_from_dataframe(observations_df)
    splits = split_chronologically_with_purge(feat_df)

    # 1. Fit explainable baseline strictly on training data
    baseline = TimeslotBaselineForecaster().fit(splits.train)

    val_base = {h: baseline.predict_horizon(splits.val, h) for h in HORIZONS_MINUTES}
    test_base = {h: baseline.predict_horizon(splits.test, h) for h in HORIZONS_MINUTES}
    val_base[5], val_base[15], val_base[30] = enforce_horizon_coherence(
        val_base[5], val_base[15], val_base[30]
    )
    test_base[5], test_base[15], test_base[30] = enforce_horizon_coherence(
        test_base[5], test_base[15], test_base[30]
    )

    # 2. Evaluate baseline vs CPU-compatible ML candidates on validation set
    candidate_names: tuple[Literal["ridge", "poisson", "hist_gbdt"], ...] = (
        "ridge",
        "poisson",
        "hist_gbdt",
    )
    candidate_results: dict[str, dict] = {}
    trained_models_by_algo: dict[str, dict[int, Pipeline]] = {}

    for algo in candidate_names:
        algo_start = time.perf_counter()
        models_for_algo: dict[int, Pipeline] = {}
        val_preds_raw: dict[int, np.ndarray] = {}
        test_preds_raw: dict[int, np.ndarray] = {}

        for h in HORIZONS_MINUTES:
            t_col = f"target_{h}m"
            tr_mask = splits.train[t_col].notna()
            pipe = _fit_candidate_pipeline(
                algo,
                splits.train.loc[tr_mask, FEATURE_COLS],
                splits.train.loc[tr_mask, t_col].to_numpy(dtype=float),
                seed,
            )
            models_for_algo[h] = pipe
            val_preds_raw[h] = np.maximum(0.0, pipe.predict(splits.val[FEATURE_COLS]))
            test_preds_raw[h] = np.maximum(0.0, pipe.predict(splits.test[FEATURE_COLS]))

        val_c5, val_c15, val_c30 = enforce_horizon_coherence(
            val_preds_raw[5], val_preds_raw[15], val_preds_raw[30]
        )
        test_c5, test_c15, test_c30 = enforce_horizon_coherence(
            test_preds_raw[5], test_preds_raw[15], test_preds_raw[30]
        )

        val_coh = {5: val_c5, 15: val_c15, 30: val_c30}
        test_coh = {5: test_c5, 15: test_c15, 30: test_c30}

        val_metrics = {
            str(h): compute_regression_metrics(
                splits.val[f"target_{h}m"].to_numpy(dtype=float),
                val_coh[h],
                eligible_total=len(splits.val),
            )
            for h in HORIZONS_MINUTES
        }
        test_metrics_raw = {
            str(h): compute_regression_metrics(
                splits.test[f"target_{h}m"].to_numpy(dtype=float),
                test_preds_raw[h],
                eligible_total=len(splits.test),
            )
            for h in HORIZONS_MINUTES
        }
        test_metrics_reconciled = {
            str(h): evaluate_segmented_metrics(
                splits.test,
                splits.test[f"target_{h}m"].to_numpy(dtype=float),
                test_coh[h],
            )
            for h in HORIZONS_MINUTES
        }

        val_mae_avg = float(
            np.mean([val_metrics[str(h)]["mae"] for h in HORIZONS_MINUTES if val_metrics[str(h)]["mae"] is not None])
        )
        trained_models_by_algo[algo] = models_for_algo
        candidate_results[algo] = {
            "trainRuntimeSeconds": round(time.perf_counter() - algo_start, 3),
            "validationAvgMae": round(val_mae_avg, 4),
            "validationByHorizon": val_metrics,
            "testRawByHorizon": test_metrics_raw,
            "testReconciledByHorizon": test_metrics_reconciled,
            "_valCoherentPreds": val_coh,
            "_testCoherentPreds": test_coh,
        }

    # Baseline validation & test summary
    baseline_val_metrics = {
        str(h): compute_regression_metrics(
            splits.val[f"target_{h}m"].to_numpy(dtype=float),
            val_base[h],
            eligible_total=len(splits.val),
        )
        for h in HORIZONS_MINUTES
    }
    baseline_val_avg_mae = float(
        np.mean([baseline_val_metrics[str(h)]["mae"] for h in HORIZONS_MINUTES])
    )
    baseline_test_segmented = {
        str(h): evaluate_segmented_metrics(
            splits.test,
            splits.test[f"target_{h}m"].to_numpy(dtype=float),
            test_base[h],
        )
        for h in HORIZONS_MINUTES
    }

    # Select best candidate strictly on validation MAE, requiring improvement over baseline
    best_algo = min(
        candidate_names,
        key=lambda a: candidate_results[a]["validationAvgMae"],
    )
    best_val_mae = candidate_results[best_algo]["validationAvgMae"]

    if best_val_mae < baseline_val_avg_mae:
        selected_algorithm = best_algo
        selected_val_preds = candidate_results[best_algo]["_valCoherentPreds"]
        selected_test_preds = candidate_results[best_algo]["_testCoherentPreds"]
        selected_test_segmented = candidate_results[best_algo]["testReconciledByHorizon"]
        selected_models = trained_models_by_algo[best_algo]
        selection_reason = (
            f"Selected {best_algo} (validation avg MAE={best_val_mae:.4f} < "
            f"timeslot_median baseline MAE={baseline_val_avg_mae:.4f})."
        )
    else:
        selected_algorithm = "timeslot_baseline"
        selected_val_preds = val_base
        selected_test_preds = test_base
        selected_test_segmented = baseline_test_segmented
        selected_models = {}
        selection_reason = (
            f"Retained timeslot_baseline (baseline MAE={baseline_val_avg_mae:.4f} <= "
            f"best candidate {best_algo} MAE={best_val_mae:.4f})."
        )

    # 3. Calibrate prediction intervals strictly on validation residuals, evaluate coverage on test
    calibration_by_horizon: dict[str, dict] = {}
    test_interval_eval: dict[str, dict] = {}
    for h in HORIZONS_MINUTES:
        cal = calibrate_residual_quantiles(
            splits.val,
            splits.val[f"target_{h}m"].to_numpy(dtype=float),
            selected_val_preds[h],
        )
        calibration_by_horizon[str(h)] = cal
        test_interval_eval[str(h)] = evaluate_interval_coverage(
            splits.test,
            splits.test[f"target_{h}m"].to_numpy(dtype=float),
            selected_test_preds[h],
            cal,
        )

    # Measure inference batch latency on 16 stations
    inf_t0 = time.perf_counter()
    sample_16 = splits.test[FEATURE_COLS].head(16)
    if selected_models:
        _ = {h: selected_models[h].predict(sample_16) for h in HORIZONS_MINUTES}
    else:
        _ = {h: baseline.predict_horizon(splits.test.head(16), h) for h in HORIZONS_MINUTES}
    inf_batch_ms = round((time.perf_counter() - inf_t0) * 1000.0, 2)

    total_runtime_s = round(time.perf_counter() - t0, 3)

    version_tag = (
        model_version
        or f"mp-{data_mode.lower()}-{selected_algorithm}-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}"
    )
    dataset_id = str(
        dataset_manifest.get("contentSha256")
        or hashlib.sha256(json.dumps(dataset_manifest, sort_keys=True).encode()).hexdigest()[:16]
    )[:16]

    # Strip temporary arrays before saving JSON metadata
    clean_candidates = {}
    for algo, res in candidate_results.items():
        clean_candidates[algo] = {
            k: v for k, v in res.items() if not k.startswith("_")
        }

    metrics_summary = {
        "selectedAlgorithm": selected_algorithm,
        "selectionReason": selection_reason,
        "baselineAvgValidationMae": round(baseline_val_avg_mae, 4),
        "selectedAvgValidationMae": round(
            best_val_mae if selected_algorithm != "timeslot_baseline" else baseline_val_avg_mae, 4
        ),
        "test16StationInferenceLatencyMs": inf_batch_ms,
        "totalTrainingRuntimeSeconds": total_runtime_s,
        "baselineValidation": baseline_val_metrics,
        "baselineTestOverall": {
            h: baseline_test_segmented[h]["overall"] for h in baseline_test_segmented
        },
        "selectedTestByHorizon": {
            h: selected_test_segmented[h]["overall"] for h in selected_test_segmented
        },
        "selectedTestBusyPeak15m": selected_test_segmented["15"]["busyPeakWindows"],
        "selectedTestQuiet15m": selected_test_segmented["15"]["quietOffPeakWindows"],
        "selectedTestSunday15m": selected_test_segmented["15"]["sundayWindows"],
        "worstStation15m": selected_test_segmented["15"]["worstStationSegment"],
        "intervalCoverageByHorizon": test_interval_eval,
        "candidateComparison": clean_candidates,
    }

    manifest = {
        "modelVersion": version_tag,
        "algorithm": selected_algorithm,
        "dataMode": data_mode,
        "datasetId": dataset_id,
        "seed": seed,
        "horizonsMinutes": list(HORIZONS_MINUTES),
        "targetUnit": "expected_new_ride_requests",
        "demandCategoryThresholds": {
            "5": {"lowMax": 2.0, "moderateMax": 5.0, "highMax": 9.0},
            "15": {"lowMax": 5.0, "moderateMax": 13.0, "highMax": 24.0},
            "30": {"lowMax": 9.0, "moderateMax": 24.0, "highMax": 45.0},
        },
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "featureColumns": FEATURE_COLS,
        "splitsSummary": splits.summary,
        "qualityReport": quality_report,
        "calibrationByHorizon": calibration_by_horizon,
        "metricsSummary": metrics_summary,
        "realOperationalEligible": data_mode == "REAL" and quality_report["sufficientForRealTraining"],
        "trainingCommand": dataset_manifest.get("command", "custom-training-run"),
        "status": "active" if activate else "validated",
    }

    bundle = {
        "modelVersion": version_tag,
        "algorithm": selected_algorithm,
        "dataMode": data_mode,
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "featureColumns": FEATURE_COLS,
        "baseline": baseline,
        "modelsByHorizon": selected_models,
        "calibrationByHorizon": calibration_by_horizon,
        "demandCategoryThresholds": manifest["demandCategoryThresholds"],
    }

    saved_manifest = register_model_artifact(
        bundle=bundle,
        manifest=manifest,
        registry_root=registry_root,
        activate_for_mode=data_mode if activate else None,
    )
    return saved_manifest


def main() -> None:
    parser = argparse.ArgumentParser(
        description="MetroPulse Phase 5 deterministic ML demand forecasting trainer."
    )
    parser.add_argument("--mode", choices=["simulated", "real"], default="simulated")
    parser.add_argument("--seed", type=int, default=4205)
    parser.add_argument("--days", type=int, default=70)
    parser.add_argument(
        "--scenario", choices=["standard", "stress_disruption"], default="standard"
    )
    parser.add_argument("--activate", action="store_true")
    parser.add_argument("--observations-csv", type=str, default=None)
    args = parser.parse_args()

    reg_root = default_registry_root()
    if args.mode == "simulated" and not args.observations_csv:
        df, ds_manifest = generate_synthetic_observations(
            seed=args.seed, days=args.days, scenario=args.scenario
        )
        snap_dir = reg_root.parent / "datasets" / f"sim-seed{args.seed}-{args.days}d-{args.scenario}"
        ds_manifest = save_dataset_snapshot(df, ds_manifest, snap_dir)
    else:
        if not args.observations_csv:
            raise SystemExit("--observations-csv is required for real mode training.")
        df = pd.read_csv(args.observations_csv)
        ds_manifest = {
            "schemaVersion": "1.0.0",
            "datasetKind": "real_observations",
            "contentSha256": hashlib.sha256(Path(args.observations_csv).read_bytes()).hexdigest(),
            "command": f"python -m app.ml.train --mode {args.mode} --observations-csv {args.observations_csv}",
        }

    saved = run_training_pipeline(
        observations_df=df,
        dataset_manifest=ds_manifest,
        data_mode="REAL" if args.mode == "real" else "SIMULATED",
        seed=args.seed,
        registry_root=reg_root,
        activate=args.activate,
    )
    print(json.dumps({
        "modelVersion": saved["modelVersion"],
        "algorithm": saved["algorithm"],
        "dataMode": saved["dataMode"],
        "artifactSha256": saved["artifactSha256"],
        "metricsSummary": {
            "selectionReason": saved["metricsSummary"]["selectionReason"],
            "selectedTestByHorizon": saved["metricsSummary"]["selectedTestByHorizon"],
            "baselineTestOverall": saved["metricsSummary"]["baselineTestOverall"],
            "intervalCoverageByHorizon": saved["metricsSummary"]["intervalCoverageByHorizon"],
            "test16StationInferenceLatencyMs": saved["metricsSummary"]["test16StationInferenceLatencyMs"],
            "totalTrainingRuntimeSeconds": saved["metricsSummary"]["totalTrainingRuntimeSeconds"],
        },
    }, indent=2))


if __name__ == "__main__":
    main()
