/**
 * Committed lexicon loader (word → count / log-probability), mirroring
 * ml/looksy_ml/decoder/lexicon.py. The TSV ships offline under
 * public/decoder/ (see public/decoder/LEXICON_NOTICE.md).
 */

import type { LexiconEntry } from "./types";

/** Log-probability assigned to out-of-vocabulary words. */
export const OOV_LOG_PROB = -50.0;

export class Lexicon {
  private readonly entries: LexiconEntry[];
  private readonly byWord: Map<string, LexiconEntry>;
  readonly totalCount: number;

  constructor(entries: LexiconEntry[]) {
    if (!entries.length) throw new Error("lexicon is empty");
    this.entries = entries;
    this.byWord = new Map(entries.map((e) => [e.word, e]));
    let total = 0;
    for (const e of entries) total += e.count;
    this.totalCount = total;
  }

  get size(): number {
    return this.entries.length;
  }

  has(word: string): boolean {
    return this.byWord.has(word);
  }

  get(word: string): LexiconEntry | undefined {
    return this.byWord.get(word);
  }

  logProb(word: string): number {
    const e = this.byWord.get(word);
    return e ? e.log_prob : OOV_LOG_PROB;
  }

  topN(n: number): LexiconEntry[] {
    return this.entries.slice(0, n);
  }

  words(): string[] {
    return this.entries.map((e) => e.word);
  }
}

/** Parse `word<TAB>count` lines (sorted by count desc in the committed file). */
export function parseLexiconTsv(text: string): Lexicon {
  const raw: Array<{ word: string; count: number }> = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split("\t");
    if (parts.length !== 2) {
      throw new Error(`lexicon:${i + 1}: expected word<TAB>count`);
    }
    const [word, countS] = parts as [string, string];
    if (!/^[a-z]+$/.test(word)) {
      throw new Error(`lexicon:${i + 1}: word must be lowercase a–z`);
    }
    if (!/^\d+$/.test(countS)) {
      throw new Error(`lexicon:${i + 1}: count must be a positive integer`);
    }
    const count = Number(countS);
    if (!(count > 0) || !Number.isSafeInteger(count)) {
      throw new Error(`lexicon:${i + 1}: count must be a positive integer`);
    }
    raw.push({ word, count });
  }
  // Integer sum is exact below 2^53, matching Python's float(sum(counts)).
  let total = 0;
  for (const e of raw) total += e.count;
  if (!Number.isSafeInteger(total)) {
    throw new Error("lexicon: total count exceeds 2^53");
  }
  return new Lexicon(
    raw.map((e) => ({
      word: e.word,
      count: e.count,
      log_prob: Math.log(e.count / total),
    })),
  );
}

/** Top-`n` alphabetic words — the decoder's candidate vocabulary. */
export function candidatePool(lexicon: Lexicon, n: number): string[] {
  return lexicon
    .topN(n)
    .map((e) => e.word)
    .filter((w) => /^[a-z]+$/.test(w));
}

export async function loadLexiconFromUrl(url: string): Promise<Lexicon> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`lexicon fetch failed (${res.status}): ${url}`);
  return parseLexiconTsv(await res.text());
}
