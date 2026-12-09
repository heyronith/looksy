/**
 * Typing-test metrics for G4 (Task 05.3).
 */

/** WPM: (characters in final text − 1) ÷ seconds × 60 ÷ 5 */
export function computeWpm(options: {
  finalText: string;
  durationSec: number;
}): number | null {
  const chars = options.finalText.length;
  if (!(options.durationSec > 0) || chars <= 0) return null;
  return ((chars - 1) / options.durationSec) * (60 / 5);
}

/** Word-level Levenshtein distance. */
export function wordEditDistance(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array.from({ length: n + 1 }, () => 0),
  );
  for (let i = 0; i <= m; i += 1) dp[i]![0] = i;
  for (let j = 0; j <= n; j += 1) dp[0]![j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
    }
  }
  return dp[m]![n]!;
}

/** Uncorrected WER = word edit distance ÷ phrase word count. */
export function computeWer(options: {
  phrase: string;
  finalText: string;
}): number | null {
  const ref = tokenizeWords(options.phrase);
  if (ref.length === 0) return null;
  const hyp = tokenizeWords(options.finalText);
  return wordEditDistance(hyp, ref) / ref.length;
}

export function tokenizeWords(text: string): string[] {
  return text
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

export function rankOfIntended(
  intended: string,
  candidates: string[],
): number | null {
  const i = candidates.findIndex((c) => c === intended.toLowerCase());
  return i >= 0 ? i + 1 : null;
}

export function percentile(sortedAsc: number[], p: number): number | null {
  if (!sortedAsc.length) return null;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil(sortedAsc.length * p) - 1),
  );
  return sortedAsc[idx]!;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid]! : (a[mid - 1]! + a[mid]!) / 2;
}
