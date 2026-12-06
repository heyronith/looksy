/**
 * Tuned 30 Hz parameters from ml/reports/decoder_v2_eval.json (Task 05.2),
 * shipped by the desktop decoder (Task 05.3).
 */

import type { AlignParams, DecoderV2Params, SharkParams } from "./types";

/** Python `SharkParams()` defaults. */
export const DEFAULT_SHARK_PARAMS: SharkParams = {
  lambda_lm: 0.1,
  w_location: 1.0,
  w_shape: 2.8,
  prune_first_last_deg: 12.0,
  top_k: 5,
};

/** Python `AlignParams()` defaults. */
export const DEFAULT_ALIGN_PARAMS: AlignParams = {
  sigma_deg: 1.5,
  skip_key_penalty: 3.0,
  extra_fix_penalty: 2.5,
  short_fix_ms: 80.0,
  short_extra_scale: 0.4,
};

/** `params.v1_30` — SHARK² stage feeding v2 at 30 Hz. */
export const V1_30_SHARK: SharkParams = {
  lambda_lm: 0.1,
  w_location: 1.0,
  w_shape: 2.8,
  prune_first_last_deg: 10.0,
  top_k: 5,
};

/** `params.v2_30` — fixation-aware decoder at 30 Hz. */
export const V2_30_PARAMS: DecoderV2Params = {
  a_align: 0.45,
  b_v1: 1.2,
  lambda_lm: 0.08,
  dispersion_deg: 6.0,
  min_duration_ms: 100.0,
  smooth_samples: 5,
  align: {
    ...DEFAULT_ALIGN_PARAMS,
    sigma_deg: 1.5,
    skip_key_penalty: 3.5,
    extra_fix_penalty: 3.0,
  },
  v1_pool: 300,
  top_k: 5,
  shark: V1_30_SHARK,
};

/**
 * Candidate vocabulary = top-N lexicon words by count. The eval tuned and
 * gated v2_30 on this pool (`TOP_POOL` in ml/scripts/eval_decoder.py).
 */
export const DECODER_CANDIDATE_POOL = 20_000;

/** Alias used by the worker / parity harness. */
export const CANDIDATE_POOL_SIZE = DECODER_CANDIDATE_POOL;

export const DEFAULT_LEXICON_URL = "/decoder/lexicon_en_v2.tsv";
