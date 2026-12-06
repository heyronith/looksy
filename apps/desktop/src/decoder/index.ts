export { DecoderV2 } from "./decoderV2";
export { DecoderClient, type DecodeResult } from "./decoderClient";
export {
  DecoderService,
  type DecoderToHost,
  type DecoderTraceMessage,
  type HostToDecoder,
} from "./decoderService";
export { SharkDecoder, N_RESAMPLE, resamplePolyline, wordTemplate } from "./shark";
export {
  Lexicon,
  OOV_LOG_PROB,
  candidatePool,
  loadLexiconFromUrl,
  parseLexiconTsv,
} from "./lexicon";
export {
  DEFAULT_DISPERSION_DEG,
  DEFAULT_MIN_DURATION_MS,
  DEFAULT_SMOOTH_SAMPLES,
  detectFixations,
  detectFixationsFromTrace,
} from "./fixations";
export { alignFixationsToKeys, alignWord, wordKeyXY } from "./fixationAlign";
export { collapseDuplicateLetters, simulateWordTrace } from "./simulate";
export {
  DEFAULT_DISPLAY_HEIGHT_MM,
  DEFAULT_DISPLAY_MM,
  DEFAULT_DISPLAY_WIDTH_MM,
  DEFAULT_VIEWING_DISTANCE_MM,
  keyCentresFromNorms,
  keyCentresFromPx,
  letterKeyCentresDeg,
  normToDegrees,
  pxToDegrees,
  pxToNorm,
  pxTraceToDegrees,
  signedAxisVisualAngleDeg,
  type DisplayMm,
  type KeyNorm,
  type PlanePx,
} from "./geometry";
export {
  CANDIDATE_POOL_SIZE,
  DEFAULT_ALIGN_PARAMS,
  DEFAULT_LEXICON_URL,
  DEFAULT_SHARK_PARAMS,
  V1_30_SHARK,
  V2_30_PARAMS,
} from "./params";
export type * from "./types";
