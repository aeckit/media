# aeckit Media Assets

Minimalist, architectural, screen-recordable visual decks for `aeckit-cli`, `skill-modules`, `aeclib`, and `DaC`.

## Directory Structure

```text
media/
├── shorts/                  # 9:16 vertical decks & animations (YouTube Shorts, Reels, Substack)
│   ├── 20261219-process.html # Continuous-camera structural agent DAG animation
│   └── workflow-shorts.html # Self-contained 5-slide AEC workflow deck
├── shared/                  # Reusable design system & runtimes
│   ├── theme.css            # Swiss grid palette, typography, safe zones, animations, HUD
│   ├── deck.js              # Vanilla JS controller (keyboard, auto-play, hash sync, SVG CTM)
│   ├── export-hud.js        # In-browser (GitHub Pages) + local studio GIF/Video export HUD
│   ├── vendor/gifenc.esm.js # Vendored 9 KB pure-JS GIF encoder for static hosting
│   ├── gallery.html         # Live visual catalog to preview, replay & copy assets
│   └── svg-primitives.md    # Inline SVG reference patterns
├── templates/               # Copy-to-start decks powered by shared/
│   ├── shorts-9x16.html     # 9:16 vertical (1080x1920)
│   ├── landscape-16x9.html  # 16:9 widescreen (1920x1080)
│   └── carousel-4x5.html    # 4:5 portrait carousel (1080x1350)
├── scripts/                 # Local studio server & automated GIF/MP4 exporter
│   ├── serve.mjs            # Local server powering in-page GIF/MP4 export buttons
│   ├── export-media.mjs     # Headless Chrome + FFmpeg exporter (CLI & server API)
│   └── README.md
└── exports/                 # Generated GIF/MP4 outputs (gitignored)
```

## Design Constraints

- **Palette:** Background `#F8F8F6`, primary ink `#1A1A1A`, secondary muted `#6B7280`, single accent `#0F766E`, borders `1px solid #E5E7EB`.
- **Forbidden:** No gradients, drop shadows, glassmorphism, rounded cards, blobs, or generic opacity fade-ins.
- **Typography:** `Space Grotesk` (display), `Inter` (body), `JetBrains Mono` (indices, CLI, schematics).
- **Motion:** Masked text slide-up (`overflow: hidden` + `translateY`) and sequential SVG stroke-draw (`vector-effect: non-scaling-stroke`) with `cubic-bezier(0.16, 1, 0.3, 1)`.
- **9:16 Safe Zone:** Top `10%`, bottom `18%`, right `12%`, left `6%`.

## Controls

| Key | Action |
| --- | --- |
| `ArrowDown` / `ArrowRight` / `Space` | Next slide |
| `ArrowUp` / `ArrowLeft` | Previous slide |
| `1`–`9`, `Home`, `End` | Jump directly to slide |
| `A` | Toggle Auto-Play mode (default 3.5s) |
| `H` | Hide/show outside-canvas controls for recording |
| `G` | Toggle dashed safe-zone authoring guide (`shared/deck.js`) |

## GitHub Pages Site

This repository publishes automatically to **`https://aeckit.github.io/media/`** via [.github/workflows/pages.yml](.github/workflows/pages.yml).

- Every push to `main` runs `node scripts/build-index.mjs` to index all HTML decks, animations, and catalogs into `manifest.json` for the root [index.html](index.html) navigation-tree browser.
- To enable once on GitHub: **Settings → Pages → Build and deployment → Source → GitHub Actions**.

## Creating a New Deck

1. Copy a starter file from `templates/` into `shorts/` (or any new format folder).
2. Preview locally with `npm run serve` (auto-rebuilds `manifest.json` and enables the in-page `GIF` / `MP4` export buttons at `http://localhost:8000/`).
3. Push to `main` — your new asset automatically appears in the GitHub Pages navigation tree.
