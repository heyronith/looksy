"""Future synthetic gaze generation.

Task 01 only reserves this package. Do not download datasets or run generators yet.
"""

from __future__ import annotations


def planned_synthetic_pipeline() -> list[str]:
    """Document the intended stages for later implementation."""
    return [
        "sample_keyboard_trajectory",
        "apply_gaze_noise_and_drift",
        "emit_GazeSampleV1_sequences",
        "pair_with_target_text_labels",
    ]
