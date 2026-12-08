/** ISO/IEC 7810 ID-1 credit-card width for on-screen px/mm calibration. */
export const CARD_WIDTH_MM = 85.6;
export const CARD_HEIGHT_MM = 53.98;

export type CardCalibration = {
  cardWidthPx: number;
  cardHeightPx: number;
  pxPerMm: number;
  mmPerPx: number;
};

export function calibrateFromCardWidthPx(cardWidthPx: number): CardCalibration {
  if (!(cardWidthPx > 0)) {
    throw new Error("card width px must be positive");
  }
  const pxPerMm = cardWidthPx / CARD_WIDTH_MM;
  return {
    cardWidthPx,
    cardHeightPx: (CARD_HEIGHT_MM / CARD_WIDTH_MM) * cardWidthPx,
    pxPerMm,
    mmPerPx: 1 / pxPerMm,
  };
}
