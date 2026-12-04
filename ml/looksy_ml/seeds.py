from __future__ import annotations

import random
from dataclasses import dataclass


@dataclass(frozen=True)
class SeedBundle:
    """Deterministic seed handles for future numpy/torch wiring."""

    master: int
    python: int
    numpy: int
    torch: int


def derive_seeds(master: int) -> SeedBundle:
    """Derive stable sub-seeds from a master seed without requiring numpy/torch."""
    # Simple, deterministic mixing — not cryptographic.
    python = (master * 1_000_003 + 17) % (2**31 - 1)
    numpy = (master * 1_000_033 + 29) % (2**31 - 1)
    torch = (master * 1_000_037 + 43) % (2**31 - 1)
    return SeedBundle(master=master, python=python, numpy=numpy, torch=torch)


def seed_python(seed: int) -> SeedBundle:
    """Seed the stdlib RNG and return the derived bundle."""
    bundle = derive_seeds(seed)
    random.seed(bundle.python)
    return bundle
