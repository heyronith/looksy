import { buildAccuracyReport } from "./evaluateCalibration";
import type { FeatureSubset } from "./featureMasks";
import { FIT_LAMBDA_CHOICES, type CalibrationFitConfig } from "./fitConfig";
import { fitCalibrationModel } from "./fitCalibration";
import {
  isCvEligible,
  targetGroupedCrossValidate,
} from "./targetGroupedCv";
import type {
  BasisKind,
  CollectedSample,
  ModelCompareRow,
  PlaneBounds,
  SelectedCandidate,
} from "./types";

export type CandidateSpec = {
  id: string;
  basisKind: BasisKind;
  ridgeLambda: number;
  featureSubset: FeatureSubset;
  note: string;
};

export function defaultCandidateGrid(
  lambdas: readonly number[] = FIT_LAMBDA_CHOICES,
): CandidateSpec[] {
  const out: CandidateSpec[] = [];
  for (const subset of ["combined", "iris", "head"] as const) {
    out.push({
      id: `affine-λ0.08-${subset}`,
      basisKind: "affine",
      ridgeLambda: 0.08,
      featureSubset: subset,
      note: `Affine · ${subset} (CV selection).`,
    });
    for (const lambda of lambdas) {
      out.push({
        id: `poly-λ${lambda}-${subset}`,
        basisKind: "polynomial",
        ridgeLambda: lambda,
        featureSubset: subset,
        note:
          lambda === 0.08 && subset === "combined"
            ? "Default polynomial · combined (CV selection)."
            : `Polynomial λ=${lambda} · ${subset} (CV selection).`,
      });
    }
  }
  return out;
}

/**
 * Rank candidates by leave-one-fit-target-out CV only.
 * Final validation medians are attached as exploratory labels — never used for selection.
 */
export function compareCalibrationModels(options: {
  trainSamples: CollectedSample[];
  validationSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  meanKeyWidthPx?: number | null;
  lambdas?: number[];
  candidates?: CandidateSpec[];
}): ModelCompareRow[] {
  const candidates =
    options.candidates ?? defaultCandidateGrid(options.lambdas ?? FIT_LAMBDA_CHOICES);
  const rows: ModelCompareRow[] = [];

  for (const cfg of candidates) {
    try {
      const cv = targetGroupedCrossValidate({
        trainSamples: options.trainSamples,
        calibrationPlane: options.calibrationPlane,
        basisKind: cfg.basisKind,
        ridgeLambda: cfg.ridgeLambda,
        featureSubset: cfg.featureSubset,
      });
      const eligible = isCvEligible(cv);
      let heldOutMedianPx: number | null = null;
      let heldOutP90Px: number | null = null;
      let trainRmse = NaN;
      try {
        const model = fitCalibrationModel(options.trainSamples, {
          basisKind: cfg.basisKind,
          ridgeLambda: cfg.ridgeLambda,
          featureSubset: cfg.featureSubset,
        });
        trainRmse = model.trainRmse;
        const report = buildAccuracyReport({
          model,
          trainSamples: options.trainSamples,
          validationSamples: options.validationSamples,
          calibrationPlane: options.calibrationPlane,
          meanKeyWidthPx: options.meanKeyWidthPx ?? null,
        });
        heldOutMedianPx = report.validation.medianPx;
        heldOutP90Px = report.validation.p90Px;
      } catch {
        // Held-out exploratory metrics optional if full refit fails.
      }

      rows.push({
        id: cfg.id,
        basisKind: cfg.basisKind,
        ridgeLambda: cfg.ridgeLambda,
        featureSubset: cfg.featureSubset,
        cvMedianPx: cv.medianPx,
        cvP90Px: cv.p90Px,
        foldsAttempted: cv.foldsAttempted,
        foldsSucceeded: cv.foldsSucceeded,
        eligible,
        heldOutMedianPx,
        heldOutP90Px,
        trainRmse,
        note: eligible
          ? cfg.note
          : `${cfg.note} Ineligible (folds ${cv.foldsSucceeded}/${cv.foldsAttempted}).`,
      });
    } catch (err) {
      rows.push({
        id: cfg.id,
        basisKind: cfg.basisKind,
        ridgeLambda: cfg.ridgeLambda,
        featureSubset: cfg.featureSubset,
        cvMedianPx: null,
        cvP90Px: null,
        foldsAttempted: 0,
        foldsSucceeded: 0,
        eligible: false,
        heldOutMedianPx: null,
        heldOutP90Px: null,
        trainRmse: NaN,
        note: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return rows;
}

/** Pick the eligible candidate with lowest CV median (fit-target CV only). */
export function selectBestCandidate(
  rows: ModelCompareRow[],
): SelectedCandidate | null {
  const eligible = rows
    .filter((r) => r.eligible && r.cvMedianPx != null)
    .sort((a, b) => (a.cvMedianPx ?? Infinity) - (b.cvMedianPx ?? Infinity));
  const best = eligible[0];
  if (!best) return null;
  return {
    id: best.id,
    basisKind: best.basisKind,
    ridgeLambda: best.ridgeLambda,
    featureSubset: best.featureSubset,
    cvMedianPx: best.cvMedianPx!,
    foldsSucceeded: best.foldsSucceeded,
    foldsAttempted: best.foldsAttempted,
    note: "Selected exclusively from fit-target CV; held-out validation not used for selection.",
  };
}

export function candidateToFitConfig(
  candidate: SelectedCandidate,
): CalibrationFitConfig {
  return {
    basisKind: candidate.basisKind,
    ridgeLambda: candidate.ridgeLambda,
    featureSubset: candidate.featureSubset,
  };
}

export function formatModelCompare(rows: ModelCompareRow[]): string {
  const lines = [
    "model                    λ   subset    cv_med  folds  elig  heldout*",
  ];
  for (const r of rows) {
    lines.push(
      `${r.id.padEnd(24)} ${r.ridgeLambda.toFixed(2).padStart(4)}  ${r.featureSubset.padEnd(8)} ${(r.cvMedianPx ?? NaN).toFixed(1).padStart(6)}  ${String(r.foldsSucceeded).padStart(2)}/${String(r.foldsAttempted).padEnd(2)}  ${r.eligible ? "yes" : " no"}  ${(r.heldOutMedianPx ?? NaN).toFixed(1).padStart(7)}`,
    );
  }
  lines.push("* held-out median is exploratory only — not used for selection.");
  return lines.join("\n");
}
