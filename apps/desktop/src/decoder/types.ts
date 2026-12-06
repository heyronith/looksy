/**
 * Shared decoder types (Task 05.3). Field names mirror the Python
 * `looksy_ml.decoder` dataclasses so goldens and reports read the same.
 */

/** Letter key centre in visual degrees relative to screen centre (+x right, +y down). */
export type KeyCentreDegrees = {
  letter: string;
  x_deg: number;
  y_deg: number;
  norm_x?: number;
  norm_y?: number;
};

export type KeyCentreMap = Readonly<Record<string, KeyCentreDegrees>>;

export type GazeTrace = {
  word?: string;
  sampleHz?: number;
  noiseScale?: number;
  t_ms: ArrayLike<number>;
  x_deg: ArrayLike<number>;
  y_deg: ArrayLike<number>;
};

export type Fixation = {
  x_deg: number;
  y_deg: number;
  duration_ms: number;
  t_start_ms: number;
  t_end_ms: number;
};

export type SharkParams = {
  lambda_lm: number;
  w_location: number;
  w_shape: number;
  prune_first_last_deg: number;
  top_k: number;
};

export type AlignParams = {
  sigma_deg: number;
  skip_key_penalty: number;
  extra_fix_penalty: number;
  short_fix_ms: number;
  short_extra_scale: number;
};

export type AlignResult = {
  cost: number;
  n_matched: number;
  bias_x: number;
  bias_y: number;
};

export type DecoderV2Params = {
  a_align: number;
  b_v1: number;
  lambda_lm: number;
  dispersion_deg: number;
  min_duration_ms: number;
  smooth_samples: number;
  align: AlignParams;
  v1_pool: number;
  top_k: number;
  shark: SharkParams;
};

export type SharkCandidate = {
  word: string;
  score: number;
  location_dist: number;
  shape_dist: number;
  neg_log_prob: number;
};

export type DecoderV2Candidate = {
  word: string;
  score: number;
  align_cost: number;
  v1_score: number;
  neg_log_prob: number;
};

export type LexiconEntry = {
  word: string;
  count: number;
  log_prob: number;
};
