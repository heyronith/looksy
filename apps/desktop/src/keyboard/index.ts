export {
  KEYBOARD_LAYOUT,
  actionPadInStrip,
  computeKeyboardGeometryPx,
  hitTestKey,
  rectsOverlap,
} from "./keyboardLayout";
export { INTERACTION } from "./interactionConstants";
export { MovingMedian2D } from "./gazeMedian";
export {
  generateRealisticGaze,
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
export { EyeSwipeSession } from "./eyeSwipeSession";
export { EyeSwipeHost } from "./EyeSwipeHost";
export { EyeSwipeKeyboard } from "./EyeSwipeKeyboard";
