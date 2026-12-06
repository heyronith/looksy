export {
  KEYBOARD_LAYOUT,
  actionPadInStrip,
  candidateBarBoundsPx,
  computeKeyboardGeometryPx,
  hitTestKey,
  pointInRect,
  rectsOverlap,
} from "./keyboardLayout";
export { INTERACTION } from "./interactionConstants";
export { MovingMedian2D } from "./gazeMedian";
export {
  DEFAULT_DISPLAY_METRICS,
  degDistance,
  pxToDegX,
  pxToDegY,
} from "./displayDegrees";
export {
  generateGestureGaze,
  generateRealisticGaze,
  gestureWaypoints,
  keyWaypoint,
  padWaypoint,
  SYNTH_SAMPLE_HZ,
} from "./syntheticGaze";
export {
  letterKeyCentresFromGeometry,
  planeNormToDegrees,
  planeNormToPx,
  pxToDegrees,
  pxToPlaneNorm,
  resolveAngularCtx,
} from "./pxToDegrees";
export { ReverseCrossingMachine } from "./reverseCrossing";
export { CandidateReplaceMachine, replaceLastInsertedWord } from "./candidateReplace";
export { computeWpm, computeWer, wordEditDistance, rankOfIntended } from "./metrics";
export { PHRASES_EN, practicePhrases, scoredPhrases } from "./phrases_en";
export {
  buildTypingTestExport,
  typingTestExportJson,
  typingTestPassesAggregateGuard,
} from "./typingTestExport";
export {
  EyeSwipeSession,
  DECODER_INIT_TIMEOUT_MS,
  MIN_ACCURACY_SPACE_SAMPLES,
} from "./eyeSwipeSession";
export { EyeSwipeHost } from "./EyeSwipeHost";
export { EyeSwipeKeyboard } from "./EyeSwipeKeyboard";
export { eyeSwipeSessionKey } from "./eyeSwipeSessionKey";
export { alignKeyboardGeometry, GEOMETRY_MISMATCH_PX } from "./geometryAlign";
export {
  ACCURACY_TARGET_KEYS,
  KeyboardAccuracyCheck,
  computeAccuracyOffset,
} from "./accuracyCheck";
