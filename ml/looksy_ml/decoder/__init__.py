"""Gaze-swipe geometric decoder (Tasks 05.1 / 05.2)."""

from .decoder_v2 import DecoderV2, DecoderV2Params
from .fixation_align import AlignParams, align_fixations_to_keys, align_word
from .fixations import Fixation, detect_fixations, detect_fixations_from_trace
from .geometry import (
    DEFAULT_DISPLAY_HEIGHT_MM,
    DEFAULT_DISPLAY_WIDTH_MM,
    DEFAULT_VIEWING_DISTANCE_MM,
    KeyCentreDegrees,
    letter_key_centres_deg,
)
from .lexicon import Lexicon, load_lexicon
from .shark import SharkDecoder, SharkParams
from .simulate import GazeTrace, simulate_word_trace

__all__ = [
    "AlignParams",
    "DEFAULT_DISPLAY_HEIGHT_MM",
    "DEFAULT_DISPLAY_WIDTH_MM",
    "DEFAULT_VIEWING_DISTANCE_MM",
    "DecoderV2",
    "DecoderV2Params",
    "Fixation",
    "GazeTrace",
    "KeyCentreDegrees",
    "Lexicon",
    "SharkDecoder",
    "SharkParams",
    "align_fixations_to_keys",
    "align_word",
    "detect_fixations",
    "detect_fixations_from_trace",
    "letter_key_centres_deg",
    "load_lexicon",
    "simulate_word_trace",
]
