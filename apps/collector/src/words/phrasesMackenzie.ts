/**
 * Ten short phrases from MacKenzie & Soukoreff (2003), "Phrase sets for
 * evaluating text entry techniques", CHI EA. ACM holds copyright on the paper;
 * the phrase list is the standard HCI evaluation set and is redistributed here
 * solely for research evaluation. See docs/DATA_LICENSES.md.
 */

export const MACKENZIE_PHRASE_LICENSE = {
  citation:
    "MacKenzie, I. S., & Soukoreff, R. W. (2003). Phrase sets for evaluating text entry techniques. CHI EA '03.",
  note:
    "ACM copyright covers the paper. These short evaluation phrases are included for research text-entry evaluation only.",
} as const;

/** Whole phrases shown during free block; each word recorded separately. */
export const MACKENZIE_PHRASES_10: readonly string[] = [
  "my watch fell in the water",
  "prevailing wind from the east",
  "never too rich and never too thin",
  "breathing is difficult",
  "I can see the rings on Saturn",
  "physics and chemistry are hard",
  "my bank account has one dollar left",
  "elephants are afraid of mice",
  "my favorite place to visit is Paris",
  "the King sleeps all day",
];
