/**
 * Original G4 typing-test phrases (Task 05.3).
 * 60 short phrases, 3–6 common words each; all words in lexicon_en_v2.
 * Authored for Looksy — not copied from published phrase sets.
 */

export const PRACTICE_PHRASE_COUNT = 3;
export const SCORED_PHRASE_COUNT = 15;

/** Full pool; session draws practice + scored from this list in order. */
export const PHRASES_EN: readonly string[] = [
  "bring fresh warm bread",
  "bring me some water",
  "open the front door",
  "please send that email",
  "walk along the river",
  "turn down the music",
  "find a quiet place",
  "she likes green tea",
  "we need more time",
  "put the book away",
  "call your best friend",
  "keep the window closed",
  "make a fresh start",
  "read the next chapter",
  "wait for the train",
  "light the small candle",
  "wash the dirty dishes",
  "pack a warm jacket",
  "check the weather first",
  "hold the rope tight",
  "write a short note",
  "pour cold fresh milk",
  "plant the young tree",
  "close every open drawer",
  "watch the bright stars",
  "share the good news",
  "count the blue stones",
  "fix a strong team",
  "paint the old fence",
  "carry the heavy box",
  "taste the sweet honey",
  "drive past the school",
  "meet me after lunch",
  "save the last dance",
  "build a better home",
  "catch the early bus",
  "feed the hungry cat",
  "fold the clean shirts",
  "hang the wet towel",
  "join the long line",
  "keep your voice soft",
  "leave the keys here",
  "move the small table",
  "name the new baby",
  "offer him some help",
  "pick a ripe apple",
  "rest under the tree",
  "sing a happy song",
  "tell a funny story",
  "use the sharp knife",
  "visit the old museum",
  "wake up before dawn",
  "wear your warm coat",
  "cross the wide bridge",
  "draw a simple circle",
  "fill the empty glass",
  "grow tall green plants",
  "help your little sister",
  "kick the soft ball",
  "learn from each mistake",
] as const;

export function practicePhrases(): string[] {
  return PHRASES_EN.slice(0, PRACTICE_PHRASE_COUNT).map(String);
}

export function scoredPhrases(): string[] {
  return PHRASES_EN.slice(
    PRACTICE_PHRASE_COUNT,
    PRACTICE_PHRASE_COUNT + SCORED_PHRASE_COUNT,
  ).map(String);
}
