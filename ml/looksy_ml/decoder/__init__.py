"""Gaze-swipe geometric decoder (Task 05.1)."""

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
    "DEFAULT_DISPLAY_HEIGHT_MM",
    "DEFAULT_DISPLAY_WIDTH_MM",
    "DEFAULT_VIEWING_DISTANCE_MM",
    "GazeTrace",
    "KeyCentreDegrees",
    "Lexicon",
    "SharkDecoder",
    "SharkParams",
    "letter_key_centres_deg",
    "load_lexicon",
    "simulate_word_trace",
]
