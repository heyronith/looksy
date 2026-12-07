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
export {
  SWIPE_LAB_LAYOUT,
  computeSwipeLabGeometryPx,
} from "./swipeLabLayout";
export { SwipeLabRegionMachine } from "./swipeLabRegions";
export {
  SWIPE_LAB_PRACTICE_COUNT,
  SWIPE_LAB_SCORED_COUNT,
  swipeLabWordList,
  swipeLabPracticeWords,
  swipeLabScoredWords,
} from "./swipeLabWords";
export {
  decodeSwipeLabTriple,
  selfcalLabelFromDecoderOnly,
} from "./swipeLabDecode";
export {
  pairsFromLabeledRawTrace,
  medianPairResidualDeg,
} from "./swipeLabOnlineAffine";
export {
  buildSwipeLabExport,
  swipeLabExportJson,
  swipeLabPassesAggregateGuard,
  swipeLabTraceFieldsAreAllowed,
} from "./swipeLabExport";
export {
  SwipeLabSession,
  swipeLabFullscreenGate,
} from "./swipeLabSession";
export { SwipeLabHost } from "./SwipeLabHost";
export { SwipeLabKeyboard } from "./SwipeLabKeyboard";
export {
  computeGlanceCheckStats,
  SWIPE_LAB_V2_GATE_MEDIAN_DEG,
  SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
  keyLikelihoods,
  keyPosteriors,
} from "./swipeLabV2Noise";
export {
  decodeSwipeLabV2Dual,
  translateTrace,
} from "./swipeLabV2Decode";
export {
  buildSwipeLabV2Export,
  swipeLabV2ExportIsAllowed,
  swipeLabV2ExportJson,
  swipeLabV2PassesAggregateGuard,
  swipeLabV2TraceFieldsAreAllowed,
} from "./swipeLabV2Export";
export {
  heatmapTargetOpacities,
  HeatmapSmoother,
  heatMapScheduledOn,
} from "./swipeLabV2Heatmap";
export { SwipeLabV2Session } from "./swipeLabV2Session";
export { SwipeLabV2Host } from "./SwipeLabV2Host";
export { SwipeLabV2Keyboard } from "./SwipeLabV2Keyboard";
export {
  GLANCE_LAB_LAYOUT,
  computeGlanceLabGeometryPx,
  glanceLabRowOffsetU,
} from "./glanceLabLayout";
export {
  distanceFromIrisPx,
  distanceSanityCheck,
  irisDiameterPx,
  irisDiameterNorm,
} from "./glanceLabDistance";
export {
  samplesInGlanceWindow,
  medianSmoothedGlance,
  GLANCE_LAB_TIMING,
} from "./glanceLabWindows";
export {
  computeGlanceArrivalBins,
  aggregateArrivalCurve,
  arrivalBinStartsMs,
} from "./glanceLabArrival";
export {
  buildGlanceLabExport,
  glanceLabExportJson,
  glanceLabPassesAggregateGuard,
  glanceLabGlanceFieldsAreAllowed,
} from "./glanceLabExport";
export {
  MAD_TO_SIGMA,
  computeGlanceBlockStats,
  computeDxDyNoiseStats,
} from "./glanceLabStats";
export {
  GlanceLabSession,
  glanceLabFullscreenGate,
  buildGlanceLabSchedule,
} from "./glanceLabSession";
export { GlanceLabHost } from "./GlanceLabHost";
export { GlanceLabKeyboard } from "./GlanceLabKeyboard";
