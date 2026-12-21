# Reusable Inline SVG Primitives

Design rules for all diagrams in `aeckit-org/media`:

- **Stroke weight:** `1px` hairlines (`#E5E7EB` / `#D1D5DB`), `1.25px–1.5px` structural outlines (`#1A1A1A`), `1.75px–2.25px` active/accent flows (`#0F766E`).
- **Non-scaling strokes:** Automatically applied via `shared/theme.css` (`vector-effect: non-scaling-stroke`), with rendered pixel lengths measured by `shared/deck.js`.
- **No gradients, shadows, rounded cards, blobs, or opacity fades.**

## 1. Sequential Stroke-Draw Line / Box

Add `.draw-path` with inline `--delay` and `--dur`:

```xml
<rect class="draw-path" style="--delay: 200ms; --dur: 420ms;"
      x="24" y="24" width="160" height="40"
      fill="#F8F8F6" stroke="#1A1A1A" stroke-width="1.5" />
```

## 2. Single-Line Masked SVG Text Reveal

Each horizontal text baseline gets a tight `<clipPath>` band (`y = baseline - fontSize - 1`, `height = fontSize + 4`). The inner `<text class="svg-label">` translates `26px -> 0` cleanly without opacity fade:

```xml
<defs>
  <clipPath id="clip-title">
    <rect x="20" y="28" width="200" height="18" />
  </clipPath>
</defs>

<g clip-path="url(#clip-title)">
  <text class="svg-label svg-mono" style="--delay: 300ms;"
        x="24" y="42" fill="#1A1A1A" font-size="12" font-weight="600">
    AECLIB // MODULE
  </text>
</g>
```

## 3. Orthogonal Conduit + Junction Node

```xml
<line class="draw-path" style="--delay: 400ms; --dur: 380ms;"
      x1="80" y1="60" x2="216" y2="60" stroke="#1A1A1A" stroke-width="1.5" />
<line class="draw-path" style="--delay: 520ms; --dur: 420ms;"
      x1="216" y1="30" x2="216" y2="140" stroke="#0F766E" stroke-width="2" />
<rect class="draw-path" style="--delay: 560ms; --dur: 200ms;"
      x="212" y="56" width="8" height="8"
      fill="#F8F8F6" stroke="#0F766E" stroke-width="1.75" />
```

## 4. Technical Checkmark / Drafting Tick

```xml
<!-- Directional drafting chevron (downward) -->
<polyline class="draw-path" style="--delay: 500ms; --dur: 200ms;"
          points="155,70 160,75 165,70" stroke="#0F766E" stroke-width="1.5" />

<!-- Engineering verification check -->
<polyline class="draw-path" style="--delay: 820ms; --dur: 300ms;"
          points="59,211 66,218 79,203" stroke="#0F766E" stroke-width="2" />
```
