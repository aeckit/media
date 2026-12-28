# Preview & Automated Export Scripts

## 1. In-Browser Export on GitHub Pages (No Local Server Required)

Every page that includes `../shared/export-hud.js` shows the top-left **`EXPORT | GIF | VID | ⚙`** HUD even when hosted statically on GitHub Pages (`https://aeckit.github.io/media/`):
- Click **`⚙`** to pick a GIF size preset (**Tiny**, **Compact**, **Balanced**, **High**) or customize Width, FPS, Colors, and Speed.
- Click **`GIF`** (or **`VID`**) in Chrome/Edge and approve the 1-click *"Share this tab"* prompt. The HUD automatically crops pixel-perfectly to `.stage` via Region Capture (`CropTarget`), replays the full loop, encodes in-browser with vendored `gifenc` (shared palette + transparent frame diffing), and downloads the `.gif`.

## 2. Local Studio Server (Headless Chrome + FFmpeg)

Install dependencies once (`playwright-core` + `ffmpeg-static`, reuses installed Google Chrome):

```bash
cd media
npm install
npm run serve
```

Open any deck or short in your browser:
- `http://localhost:8000/shorts/20261219-process.html`
- `http://localhost:8000/shared/gallery.html`
- `http://localhost:8000/shorts/workflow-shorts.html`
- `http://localhost:8000/templates/shorts-9x16.html`
- `http://localhost:8000/templates/landscape-16x9.html`
- `http://localhost:8000/templates/carousel-4x5.html`

Click **`GIF`** or **`MP4`** in the top-left HUD to capture a full loop with HUD hidden, save to `exports/`, and download automatically. Click **`⚙`** next to the export buttons to switch GIF size presets (**Tiny** ~550 KB, **Compact** ~1 MB, **Balanced** ~1.9 MB, **High** ~2.6 MB) or customize width, FPS, palette colors, and playback speed.

## 2. Direct CLI Export (No Server Needed)

```bash
# Default Compact 9:16 GIF (360x640 @ 12fps, 24 colors, 1.3x speed -> ~1 MB)
npm run export -- shorts/20261219-process.html

# Tiny GIF (<1 MB for strict email/chat limits)
npm run export -- shorts/20261219-process.html --preset tiny

# Balanced or High quality GIF
npm run export -- shorts/20261219-process.html --preset balanced
npm run export -- shorts/20261219-process.html --preset high

# Full HD 9:16 MP4 (1080x1920 @ 30 fps)
npm run export -- shorts/20261219-process.html --format mp4

# Fine-tuned custom GIF settings
npm run export -- shorts/20261219-process.html --width 400 --fps 14 --colors 24 --speed 1.25 --out exports/process-custom.gif
```

Any HTML page that includes `../shared/theme.css` and `../shared/export-hud.js` automatically gets the top-left **`GIF`** and **`MP4`** export buttons.

## 3. Manual Screen Recording Checklist (Optional)

1. Open the target deck at `#slide-1` or `#beat-1`.
2. Press `G` to verify all text and diagrams sit inside the safe zone, then press `G` again to hide guides.
3. Press `H` to hide outside-canvas HUD controls and crop your recorder to the `#F8F8F6` stage.
4. Press `A` to start hands-free Auto-Play.
