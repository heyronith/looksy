#!/usr/bin/env python3
"""One-time offline lexicon builder (Task 05.1).

CI must never run this script. Downloads are size-gated (max 3 GB).

Vocabulary: SCOWL 2020.12.07, American size 60, lowercase a–z length 1–20.
Frequencies: Google Books Ngram English 1-grams, years >= 1980, case-folded,
restricted to the SCOWL vocabulary. Streams letter shards; deletes raw files.
"""

from __future__ import annotations

import argparse
import gzip
import io
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

MAX_DOWNLOAD_BYTES = 3 * 1000**3  # 3 GB (decimal, as printed for operators)
YEAR_MIN = 1980
WORD_RE = re.compile(r"^[A-Za-z]+$")
POS_SPLIT = re.compile(r"_")

SCOWL_VERSION = "2020.12.07"
SCOWL_URL = (
    "https://sourceforge.net/projects/wordlist/files/SCOWL/"
    f"{SCOWL_VERSION}/scowl-{SCOWL_VERSION}.zip/download"
)

# Google Books Ngram Viewer datasets v2 (20120701 letter shards).
NGRAM_VERSION = "20120701"
NGRAM_INFO_URL = "https://storage.googleapis.com/books/ngrams/books/datasetsv2.html"
CORPORA = {
    # Full English 1-grams (often > 3 GB compressed) — primary target.
    "eng-all": "googlebooks-eng-all-1gram-{ver}-{letter}.gz",
    # English Fiction 1-grams — under-budget fallback when eng-all exceeds 3 GB.
    "eng-fiction-all": "googlebooks-eng-fiction-all-1gram-{ver}-{letter}.gz",
}
NGRAM_BASE = "https://storage.googleapis.com/books/ngrams/books/"


def ml_root() -> Path:
    return Path(__file__).resolve().parents[1]


def head_content_length(url: str) -> int:
    req = urllib.request.Request(url, method="HEAD")
    with urllib.request.urlopen(req, timeout=60) as resp:
        cl = resp.headers.get("Content-Length")
        if cl is None:
            raise RuntimeError(f"no Content-Length for {url}")
        return int(cl)


def corpus_urls(corpus: str) -> list[tuple[str, str]]:
    tmpl = CORPORA[corpus]
    out: list[tuple[str, str]] = []
    for letter in "abcdefghijklmnopqrstuvwxyz":
        name = tmpl.format(ver=NGRAM_VERSION, letter=letter)
        out.append((letter, NGRAM_BASE + name))
    return out


def probe_corpus_size(corpus: str) -> tuple[int, list[tuple[str, str, int]]]:
    rows: list[tuple[str, str, int]] = []
    total = 0
    for letter, url in corpus_urls(corpus):
        size = head_content_length(url)
        rows.append((letter, url, size))
        total += size
        print(f"  {letter}: {size / 1e6:.1f} MB  {url}", flush=True)
    return total, rows


def download_scowl(dest_dir: Path) -> Path:
    zip_path = dest_dir / f"scowl-{SCOWL_VERSION}.zip"
    print(f"Downloading SCOWL {SCOWL_VERSION} from {SCOWL_URL}", flush=True)
    urllib.request.urlretrieve(SCOWL_URL, zip_path)
    with zipfile.ZipFile(zip_path) as zf:
        zf.extractall(dest_dir / "scowl")
    # Zip may nest as scowl-2020.12.07/ or flat files at root of extract.
    extracted = dest_dir / "scowl"
    candidates = list(extracted.rglob("mk-list"))
    if not candidates:
        raise RuntimeError("SCOWL mk-list not found after extract")
    return candidates[0].parent


def build_scowl_vocab(scowl_dir: Path) -> set[str]:
    mk = scowl_dir / "mk-list"
    text = mk.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")
    mk_lf = scowl_dir / "mk-list.lf"
    mk_lf.write_text(text, encoding="utf-8")
    mk_lf.chmod(0o755)
    proc = subprocess.run(
        ["perl", str(mk_lf), "american", "60"],
        cwd=str(scowl_dir),
        check=True,
        capture_output=True,
    )
    vocab: set[str] = set()
    stdout = proc.stdout.decode("latin-1", errors="replace")
    for line in stdout.splitlines():
        w = line.strip().lower()
        if WORD_RE.fullmatch(w) and 1 <= len(w) <= 20 and w.isalpha() and w.islower():
            # already lowercased; ensure pure a-z
            if all("a" <= c <= "z" for c in w):
                vocab.add(w)
    if len(vocab) < 10_000:
        raise RuntimeError(f"SCOWL vocab unexpectedly small: {len(vocab)}")
    return vocab


def parse_ngram_token(token: str) -> str | None:
    # Tokens may include _NOUN etc.; take the orthographic form before POS tag.
    base = POS_SPLIT.split(token, maxsplit=1)[0]
    base = base.lower()
    if not base or not all("a" <= c <= "z" for c in base):
        return None
    if not (1 <= len(base) <= 20):
        return None
    return base


def stream_counts_from_url(url: str, vocab: set[str], counts: dict[str, int]) -> None:
    """Stream a gzipped 1-gram shard; never keep the raw file on disk."""
    with urllib.request.urlopen(url, timeout=600) as resp:
        with gzip.GzipFile(fileobj=resp) as gz:
            # Text wrapper for line iteration.
            for raw in io.TextIOWrapper(gz, encoding="utf-8", errors="replace"):
                parts = raw.rstrip("\n").split("\t")
                if len(parts) < 3:
                    continue
                token, year_s, count_s = parts[0], parts[1], parts[2]
                try:
                    year = int(year_s)
                    count = int(count_s)
                except ValueError:
                    continue
                if year < YEAR_MIN or count <= 0:
                    continue
                word = parse_ngram_token(token)
                if word is None or word not in vocab:
                    continue
                counts[word] = counts.get(word, 0) + count


def write_lexicon_tsv(path: Path, counts: dict[str, int]) -> int:
    items = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    with path.open("w", encoding="utf-8") as f:
        for word, count in items:
            f.write(f"{word}\t{count}\n")
    return len(items)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--corpus",
        choices=sorted(CORPORA),
        default="eng-all",
        help="Google Books English 1-gram corpus (default: eng-all)",
    )
    parser.add_argument(
        "--allow-fiction-fallback",
        action="store_true",
        help="If eng-all exceeds 3 GB, rebuild with eng-fiction-all instead of aborting.",
    )
    args = parser.parse_args()

    out_tsv = ml_root() / "data" / "lexicon_en_v1.tsv"
    out_notice = ml_root() / "data" / "LEXICON_NOTICE.md"
    out_tsv.parent.mkdir(parents=True, exist_ok=True)

    corpus = args.corpus
    print(f"Probing Google Books Ngram corpus={corpus} version={NGRAM_VERSION}", flush=True)
    print(f"Source index: {NGRAM_INFO_URL}", flush=True)
    total, rows = probe_corpus_size(corpus)
    print(f"TOTAL_DOWNLOAD_SIZE_BYTES={total}", flush=True)
    print(f"TOTAL_DOWNLOAD_SIZE_GB={total / 1e9:.3f}", flush=True)

    if total > MAX_DOWNLOAD_BYTES:
        print(
            f"STOP: total download size {total / 1e9:.3f} GB exceeds 3 GB limit. "
            "Not downloading.",
            flush=True,
        )
        if args.allow_fiction_fallback and corpus == "eng-all":
            print(
                "Falling back to eng-fiction-all "
                "(under-budget Google Books English 1-grams).",
                flush=True,
            )
            corpus = "eng-fiction-all"
            total, rows = probe_corpus_size(corpus)
            print(f"TOTAL_DOWNLOAD_SIZE_BYTES={total}", flush=True)
            print(f"TOTAL_DOWNLOAD_SIZE_GB={total / 1e9:.3f}", flush=True)
            if total > MAX_DOWNLOAD_BYTES:
                print("STOP: fallback corpus also exceeds 3 GB.", flush=True)
                return 2
        else:
            return 2

    with tempfile.TemporaryDirectory(prefix="looksy-lexicon-") as tmp:
        tmp_path = Path(tmp)
        scowl_dir = download_scowl(tmp_path)
        copyright_text = (scowl_dir / "Copyright").read_text(encoding="utf-8", errors="replace")
        vocab = build_scowl_vocab(scowl_dir)
        print(f"SCOWL american-60 a–z vocab size: {len(vocab)}", flush=True)
        # Remove SCOWL archive now that vocab + copyright are in memory.
        shutil.rmtree(tmp_path / "scowl", ignore_errors=True)
        (tmp_path / f"scowl-{SCOWL_VERSION}.zip").unlink(missing_ok=True)

        counts: dict[str, int] = {}
        for letter, url, size in rows:
            print(f"Streaming {letter} ({size / 1e6:.1f} MB)…", flush=True)
            stream_counts_from_url(url, vocab, counts)
            print(f"  matched words so far: {len(counts)}", flush=True)

        # Words in vocab with zero observed count get count=1 so they remain usable.
        for w in vocab:
            counts.setdefault(w, 1)

        n = write_lexicon_tsv(out_tsv, counts)
        print(f"Wrote {n} words → {out_tsv}", flush=True)

        notice = f"""# Lexicon notice — `lexicon_en_v1.tsv`

This file documents the third-party sources used to build the committed
Looksy English lexicon (`ml/data/lexicon_en_v1.tsv`).

## Vocabulary — SCOWL

- **Project:** Spell Checker Oriented Word Lists (SCOWL)
- **Version:** {SCOWL_VERSION}
- **URL:** {SCOWL_URL}
- **Subset:** American English, size 60 (`mk-list american 60`)
- **Filter:** lowercase `a–z` only, length 1–20

### SCOWL copyright / permission notice (verbatim)

```
{copyright_text.rstrip()}
```

## Frequencies — Google Books Ngram

- **Dataset:** Google Books Ngram English 1-grams
- **Version / release:** {NGRAM_VERSION} (datasets v2 letter shards)
- **Corpus used for this build:** `{corpus}`
- **URL pattern:** `{NGRAM_BASE}{CORPORA[corpus]}`
- **Index:** {NGRAM_INFO_URL}
- **Processing:** sum of match counts for years ≥ {YEAR_MIN}; case-folded;
  restricted to the SCOWL vocabulary; streamed (raw shards not retained)
- **Compressed download size for this build:** {total / 1e9:.3f} GB
- **Word count in `lexicon_en_v1.tsv`:** {n}

### License attribution

Google Books Ngram data is available under **Creative Commons Attribution 3.0
Unported (CC BY 3.0)**. See:
https://creativecommons.org/licenses/by/3.0/
and the Google Books Ngram Viewer datasets documentation.

## Build note on the 3 GB gate

The primary English corpus `eng-all` ({NGRAM_VERSION}) letter shards total
approximately **4.791 GB** compressed, which exceeds Looksy’s 3 GB download
cap. This committed lexicon was therefore built from **`{corpus}`** after the
size probe (see `ml/scripts/build_lexicon.py`).
"""
        out_notice.write_text(notice, encoding="utf-8")
        print(f"Wrote notice → {out_notice}", flush=True)

    print("Done. Raw downloads discarded.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
