/**
 * Session presentation plans (Task 06.0e) — every list word exactly once.
 */
import type { CollectorSessionList, CollectorWordTag } from "../words/generatedLists";
import { MACKENZIE_PHRASES_10 } from "../words/phrasesMackenzie";

export type FreePhraseWord = CollectorWordTag & {
  phrase: string;
  phraseWordIndex: number;
  phraseIndex: number;
};

export type FreeItem = CollectorWordTag | FreePhraseWord;

export function isPhraseWord(item: FreeItem): item is FreePhraseWord {
  return "phrase" in item && typeof item.phrase === "string";
}

/** Practice = first 5 free words. */
export function freePracticeWords(
  session: CollectorSessionList,
): CollectorWordTag[] {
  return session.free.slice(0, 5);
}

/**
 * After practice: every remaining free word (incl. held-out), then all 10
 * MacKenzie phrases word-by-word.
 */
export function freeScoredItems(session: CollectorSessionList): FreeItem[] {
  const remaining = session.free.slice(5);
  const phraseWords: FreePhraseWord[] = MACKENZIE_PHRASES_10.flatMap(
    (p, phraseIndex) =>
      p
        .split(/\s+/)
        .map((w, phraseWordIndex): FreePhraseWord | null => {
          const word = w.toLowerCase().replace(/[^a-z]/g, "");
          if (!word) return null;
          return {
            id: `phrase-${phraseIndex}-${phraseWordIndex}`,
            word,
            block: "free" as const,
            session: session.session,
            repeat: 1,
            phrase: p,
            phraseWordIndex,
            phraseIndex,
          };
        })
        .filter((x): x is FreePhraseWord => x != null),
  );
  return [...remaining, ...phraseWords];
}

/** Full free block order: practice then scored (for coverage tests). */
export function freeBlockPresentationOrder(
  session: CollectorSessionList,
): FreeItem[] {
  return [...freePracticeWords(session), ...freeScoredItems(session)];
}

/** Guided: practice first 5, then remaining split across 3 speeds. */
export function guidedPracticeWords(
  session: CollectorSessionList,
): CollectorWordTag[] {
  return session.guided.slice(0, 5);
}

export function guidedScoredWordsForSpeed(
  session: CollectorSessionList,
  speedIdx: number,
): CollectorWordTag[] {
  const rest = session.guided.slice(5);
  const perSpeed = Math.ceil(rest.length / 3);
  const start = speedIdx * perSpeed;
  return rest.slice(start, start + perSpeed);
}

/** All guided list words in presentation order (practice + 3 speeds). */
export function guidedBlockPresentationOrder(
  session: CollectorSessionList,
): CollectorWordTag[] {
  return [
    ...guidedPracticeWords(session),
    ...guidedScoredWordsForSpeed(session, 0),
    ...guidedScoredWordsForSpeed(session, 1),
    ...guidedScoredWordsForSpeed(session, 2),
  ];
}
