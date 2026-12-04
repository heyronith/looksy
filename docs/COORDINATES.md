# Keyboard-plane coordinates

Looksy uses a **normalized keyboard plane** shared by gaze samples, layouts, and UI rendering.

## Convention

| Property | Value |
|----------|-------|
| Origin | Top-left of the active keyboard bounds |
| +x | Rightward |
| +y | Downward |
| Layout / key plane | Declared by `KeyboardLayoutV1.coordinate_system` (v1: `normalized_top_left`, **required** `[0, 1]`) |
| Key `x`, `y` | **Center** of the key in normalized units |
| Key `width`, `height` | Normalized extents (not half-sizes) |
| Gaze `x`, `y` | Finite normalized plane coordinates; **may leave `[0, 1]`** (overshoot / drift). Never silently clamped. |
| Gaze `confidence` | Always in `[0, 1]` |

## Screen pixels ↔ normalized plane

Given a keyboard-plane container whose content box has pixel origin `(ox, oy)` and size `(W, H)`:

```text
pixel_x = ox + x * W
pixel_y = oy + y * H

x = (pixel_x - ox) / W
y = (pixel_y - oy) / H
```

CSS percentage placement for a key (centers → box):

```text
left%   = (x - width/2)  * 100
top%    = (y - height/2) * 100
width%  = width  * 100
height% = height * 100
```

Percentages are relative to the keyboard-plane container, so resizing the container preserves geometry.

## Canonical layout source

Full US QWERTY geometry: `fixtures/contracts/v1/qwerty_us_layout_v1.json`.

- Rust embeds and serves it via `looksy_core::qwerty_us_v1()`
- TypeScript loads the same fixture for browser fallback
- Python validates the same fixture in tests

Do not maintain a second hand-authored QWERTY geometry in the frontend.
