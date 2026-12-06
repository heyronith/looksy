#!/usr/bin/env python3
"""Offline lexicon builder (Tasks 05.1 / 05.2).

CI must never run this script.

Vocabulary: SCOWL 2020.12.07, American size 60, lowercase a–z length 1–20.
Frequencies: Google Books Ngram English 1-grams, years >= 1980, case-folded,
restricted to the SCOWL vocabulary.

v1 (Task 05.1): eng-fiction-all after eng-all exceeded the 3 GB gate.
v2 (Task 05.2): eng-all with owner approval to exceed 3 GB; stream each shard
to a temp file, aggregate, delete before the next.
"""

from __future__ import annotations

import argparse
import gzip
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

MAX_DOWNLOAD_BYTES = 3 * 1000**3  # 3 GB default gate
YEAR_MIN = 1980
WORD_RE = re.compile(r"^[A-Za-z]+$")
POS_SPLIT = re.compile(r"_")

SCOWL_VERSION = "2020.12.07"
SCOWL_URL = (
    "https://sourceforge.net/projects/wordlist/files/SCOWL/"
    f"{SCOWL_VERSION}/scowl-{SCOWL_VERSION}.zip/download"
)

NGRAM_VERSION = "20120701"
NGRAM_INFO_URL = "https://storage.googleapis.com/books/ngrams/books/datasetsv2.html"
CORPORA = {
    "eng-all": "googlebooks-eng-all-1gram-{ver}-{letter}.gz",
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
            if all("a" <= c <= "z" for c in w):
                vocab.add(w)
    if len(vocab) < 10_000:
        raise RuntimeError(f"SCOWL vocab unexpectedly small: {len(vocab)}")
    return vocab


def parse_ngram_token(token: str) -> str | None:
    base = POS_SPLIT.split(token, maxsplit=1)[0]
    base = base.lower()
    if not base or not all("a" <= c <= "z" for c in base):
        return None
    if not (1 <= len(base) <= 20):
        return None
    return base


def ingest_shard_file(path: Path, vocab: set[str], counts: dict[str, int]) -> None:
    with gzip.open(path, "rt", encoding="utf-8", errors="replace") as gz:
        for raw in gz:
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


def download_shard(url: str, dest: Path) -> int:
    """Download one shard to dest; return bytes written."""
    with urllib.request.urlopen(url, timeout=600) as resp, dest.open("wb") as out:
        shutil.copyfileobj(resp, out)
    return dest.stat().st_size


def write_lexicon_tsv(path: Path, counts: dict[str, int]) -> int:
    items = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    with path.open("w", encoding="utf-8") as f:
        for word, count in items:
            f.write(f"{word}\t{count}\n")
    return len(items)


def write_notice(
    path: Path,
    *,
    copyright_text: str,
    corpus: str,
    total_bytes: int,
    word_count: int,
    version: int,
) -> None:
    notice = f"""# Lexicon notice — Looksy English lexicons

Third-party sources for the committed Looksy English lexicons under `ml/data/`.

## Vocabulary — SCOWL (shared by v1 and v2)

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
- **Index:** {NGRAM_INFO_URL}
- **Processing:** sum of match counts for years ≥ {YEAR_MIN}; case-folded;
  restricted to the SCOWL vocabulary; one shard at a time (raw files deleted)

### License attribution

Google Books Ngram data is available under **Creative Commons Attribution 3.0
Unported (CC BY 3.0)**. See:
https://creativecommons.org/licenses/by/3.0/
and the Google Books Ngram Viewer datasets documentation.

## `lexicon_en_v1.tsv` (Task 05.1)

- **Corpus:** `eng-fiction-all` ({NGRAM_VERSION})
- **Why not eng-all:** the primary `eng-all` letter shards total ~4.791 GB
  compressed, which exceeded Looksy’s 3 GB download gate. Instead of stopping,
  the v1 build used `eng-fiction-all` (~0.697 GB) as an under-budget Google
  Books English 1-gram corpus. Kept for reference.

## `lexicon_en_v2.tsv` (Task 05.2)

- **Corpus:** `{corpus}` ({NGRAM_VERSION})
- **URL pattern:** `{NGRAM_BASE}{CORPORA[corpus]}`
- **Compressed download size for this build:** {total_bytes / 1e9:.3f} GB
  ({total_bytes} bytes)
- **Word count:** {word_count}
- **Owner approval (2026-12-05):** one-time download of full `eng-all` (~4.8 GB)
  approved so decoders use full-English frequencies. This notice file was
  regenerated by the v{version} build.
"""
    path.write_text(notice, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--corpus",
        choices=sorted(CORPORA),
        default="eng-all",
        help="Google Books English 1-gram corpus (default: eng-all)",
    )
    parser.add_argument(
        "--version",
        type=int,
        choices=(1, 2),
        default=2,
        help="Output lexicon version (default: 2 → lexicon_en_v2.tsv)",
    )
    parser.add_argument(
        "--allow-over-budget",
        action="store_true",
        help="Allow downloads larger than 3 GB (required for eng-all / v2).",
    )
    parser.add_argument(
        "--allow-fiction-fallback",
        action="store_true",
        help="If eng-all exceeds 3 GB and over-budget is not set, use fiction.",
    )
    args = parser.parse_args()

    out_name = f"lexicon_en_v{args.version}.tsv"
    out_tsv = ml_root() / "data" / out_name
    out_notice = ml_root() / "data" / "LEXICON_NOTICE.md"
    out_tsv.parent.mkdir(parents=True, exist_ok=True)

    corpus = args.corpus
    print(f"Probing Google Books Ngram corpus={corpus} version={NGRAM_VERSION}", flush=True)
    print(f"Source index: {NGRAM_INFO_URL}", flush=True)
    total, rows = probe_corpus_size(corpus)
    print(f"TOTAL_DOWNLOAD_SIZE_BYTES={total}", flush=True)
    print(f"TOTAL_DOWNLOAD_SIZE_GB={total / 1e9:.3f}", flush=True)

    if total > MAX_DOWNLOAD_BYTES and not args.allow_over_budget:
        print(
            f"STOP: total download size {total / 1e9:.3f} GB exceeds 3 GB limit. "
            "Pass --allow-over-budget (owner-approved for v2) or "
            "--allow-fiction-fallback.",
            flush=True,
        )
        if args.allow_fiction_fallback and corpus == "eng-all":
            print("Falling back to eng-fiction-all.", flush=True)
            corpus = "eng-fiction-all"
            total, rows = probe_corpus_size(corpus)
            print(f"TOTAL_DOWNLOAD_SIZE_BYTES={total}", flush=True)
            print(f"TOTAL_DOWNLOAD_SIZE_GB={total / 1e9:.3f}", flush=True)
            if total > MAX_DOWNLOAD_BYTES:
                return 2
        else:
            return 2
    elif total > MAX_DOWNLOAD_BYTES:
        print(
            f"NOTE: {total / 1e9:.3f} GB exceeds 3 GB gate; proceeding with "
            "--allow-over-budget (owner-approved).",
            flush=True,
        )

    bytes_downloaded = 0
    with tempfile.TemporaryDirectory(prefix="looksy-lexicon-") as tmp:
        tmp_path = Path(tmp)
        scowl_dir = download_scowl(tmp_path)
        copyright_text = (scowl_dir / "Copyright").read_text(
            encoding="utf-8", errors="replace"
        )
        vocab = build_scowl_vocab(scowl_dir)
        print(f"SCOWL american-60 a–z vocab size: {len(vocab)}", flush=True)
        shutil.rmtree(tmp_path / "scowl", ignore_errors=True)
        (tmp_path / f"scowl-{SCOWL_VERSION}.zip").unlink(missing_ok=True)

        counts: dict[str, int] = {}
        for letter, url, size in rows:
            shard_path = tmp_path / f"shard-{letter}.gz"
            print(
                f"Downloading+streaming {letter} (expected {size / 1e6:.1f} MB)…",
                flush=True,
            )
            written = download_shard(url, shard_path)
            bytes_downloaded += written
            print(f"  on-disk {written / 1e6:.1f} MB; aggregating…", flush=True)
            ingest_shard_file(shard_path, vocab, counts)
            shard_path.unlink(missing_ok=True)
            print(
                f"  deleted shard-{letter}.gz; matched words so far: {len(counts)}; "
                f"bytes_downloaded={bytes_downloaded}",
                flush=True,
            )

        for w in vocab:
            counts.setdefault(w, 1)

        n = write_lexicon_tsv(out_tsv, counts)
        print(f"Wrote {n} words → {out_tsv}", flush=True)
        write_notice(
            out_notice,
            copyright_text=copyright_text,
            corpus=corpus,
            total_bytes=bytes_downloaded,
            word_count=n,
            version=args.version,
        )
        print(f"Wrote notice → {out_notice}", flush=True)

    print(f"BYTES_DOWNLOADED={bytes_downloaded}", flush=True)
    print("Done. Raw downloads discarded.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
