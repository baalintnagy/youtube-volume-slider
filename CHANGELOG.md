# Changelog

## Unreleased

- Experimental: an optional repeat switch in the player bar, next to autoplay, with its own on, knob and icon colors. It follows the "Loop" item in YouTube's right-click menu. While casting, it repeats the video on the TV as long as the YouTube tab stays open.
- Fixed: casting could set the TV to full volume. While casting, YouTube's own volume slider comes back and controls the TV.
- Fixed: the volume slider and curve now work in YouTube Shorts.

## 1.0.0 — 2026-11-14

- First release.
- A custom slider replaces YouTube's volume slider in the watch page and embedded players.
- Volume curves: logarithmic (dB), power, linear, Bézier and custom points, with an interactive editor that has linear and dB views.
- Appearance options: width, track height, handle size, radius, colors, label, tooltip, collapse-on-hover, and presets.
- High-precision volume with smoothing, and YouTube's loudness normalization is kept.
- Mouse wheel and keyboard control (↑/↓ in the player), with an on-screen readout.
- Settings sync and apply live, with JSON export and import.
