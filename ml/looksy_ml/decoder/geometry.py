"""Fullscreen keyboard geometry in visual degrees (matches physicalDisplayGeometry.ts)."""

from __future__ import annotations

import math
from dataclasses import dataclass

from looksy_ml.contracts.keyboard import KeyboardLayoutV1
from looksy_ml.contracts.load import load_contract_json

DEFAULT_DISPLAY_WIDTH_MM = 345.0
DEFAULT_DISPLAY_HEIGHT_MM = 215.0
DEFAULT_VIEWING_DISTANCE_MM = 550.0


@dataclass(frozen=True)
class KeyCentreDegrees:
    letter: str
    x_deg: float
    y_deg: float
    norm_x: float
    norm_y: float


def _plane_point_mm(
    norm_x: float,
    norm_y: float,
    *,
    width_mm: float,
    height_mm: float,
) -> tuple[float, float, float]:
    """Fullscreen plane: left=top=0, plane spans the whole display."""
    return (norm_x * width_mm, norm_y * height_mm, 0.0)


def _angle_between_rays_deg(
    eye: tuple[float, float, float],
    a: tuple[float, float, float],
    b: tuple[float, float, float],
) -> float:
    ax, ay, az = a[0] - eye[0], a[1] - eye[1], a[2] - eye[2]
    bx, by, bz = b[0] - eye[0], b[1] - eye[1], b[2] - eye[2]
    na = math.hypot(ax, ay, az)
    nb = math.hypot(bx, by, bz)
    if na <= 0 or nb <= 0:
        return 0.0
    cos = max(-1.0, min(1.0, (ax * bx + ay * by + az * bz) / (na * nb)))
    return math.degrees(math.acos(cos))


def signed_axis_visual_angle_degrees(
    from_norm: tuple[float, float],
    to_norm: tuple[float, float],
    axis: str,
    *,
    width_mm: float = DEFAULT_DISPLAY_WIDTH_MM,
    height_mm: float = DEFAULT_DISPLAY_HEIGHT_MM,
    viewing_distance_mm: float = DEFAULT_VIEWING_DISTANCE_MM,
) -> float:
    """Signed axis angle; +x right of ref, +y below ref (plane +y down)."""
    a = list(from_norm)
    b = list(to_norm)
    if axis == "x":
        a[1] = from_norm[1]
        b[1] = from_norm[1]
    else:
        a[0] = from_norm[0]
        b[0] = from_norm[0]
    eye = (width_mm / 2.0, height_mm / 2.0, viewing_distance_mm)
    pa = _plane_point_mm(a[0], a[1], width_mm=width_mm, height_mm=height_mm)
    pb = _plane_point_mm(b[0], b[1], width_mm=width_mm, height_mm=height_mm)
    mag = _angle_between_rays_deg(eye, pa, pb)
    delta = (to_norm[0] - from_norm[0]) if axis == "x" else (to_norm[1] - from_norm[1])
    if delta == 0:
        return 0.0
    return mag * math.copysign(1.0, delta)


def norm_to_degrees(
    norm_x: float,
    norm_y: float,
    *,
    width_mm: float = DEFAULT_DISPLAY_WIDTH_MM,
    height_mm: float = DEFAULT_DISPLAY_HEIGHT_MM,
    viewing_distance_mm: float = DEFAULT_VIEWING_DISTANCE_MM,
) -> tuple[float, float]:
    """Map plane-normalized point to degrees relative to screen centre."""
    ref = (0.5, 0.5)
    x_deg = signed_axis_visual_angle_degrees(
        ref,
        (norm_x, norm_y),
        "x",
        width_mm=width_mm,
        height_mm=height_mm,
        viewing_distance_mm=viewing_distance_mm,
    )
    y_deg = signed_axis_visual_angle_degrees(
        ref,
        (norm_x, norm_y),
        "y",
        width_mm=width_mm,
        height_mm=height_mm,
        viewing_distance_mm=viewing_distance_mm,
    )
    return (x_deg, y_deg)


def letter_key_centres_deg(
    layout: KeyboardLayoutV1 | None = None,
    *,
    width_mm: float = DEFAULT_DISPLAY_WIDTH_MM,
    height_mm: float = DEFAULT_DISPLAY_HEIGHT_MM,
    viewing_distance_mm: float = DEFAULT_VIEWING_DISTANCE_MM,
) -> dict[str, KeyCentreDegrees]:
    """a–z key centres in visual degrees on a fullscreen keyboard."""
    layout = layout or load_contract_json(KeyboardLayoutV1, "qwerty_us_layout_v1.json")
    out: dict[str, KeyCentreDegrees] = {}
    for key in layout.keys:
        label = key.label.strip().lower()
        if len(label) != 1 or not ("a" <= label <= "z"):
            continue
        x_deg, y_deg = norm_to_degrees(
            key.x,
            key.y,
            width_mm=width_mm,
            height_mm=height_mm,
            viewing_distance_mm=viewing_distance_mm,
        )
        out[label] = KeyCentreDegrees(
            letter=label,
            x_deg=x_deg,
            y_deg=y_deg,
            norm_x=key.x,
            norm_y=key.y,
        )
    if len(out) != 26:
        missing = sorted(set("abcdefghijklmnopqrstuvwxyz") - set(out))
        raise ValueError(f"Expected 26 letter keys; missing {missing}")
    return out
