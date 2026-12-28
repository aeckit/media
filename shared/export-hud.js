/**
 * aeckit Media Export HUD
 *
 * Drop-in outside-canvas Export GIF / Video controls + configurable size/quality
 * presets (Tiny, Compact, Balanced, High, or Custom Width/FPS/Colors/Speed).
 *
 * Works in TWO automatic modes:
 *  1. Local Studio Server (`npm run serve`): uses headless Chrome + FFmpeg via /api/export
 *     (zero permission prompt, exports GIF & HD MP4, saves into exports/ + downloads).
 *  2. Static Hosting (GitHub Pages / anywhere): uses 100% in-browser Region Capture
 *     (`CropTarget.fromElement(#stage)`) + vendored `gifenc` with shared palette and
 *     transparent frame-diffing to export crisp, compact GIFs (and WebM video) right
 *     in the browser with zero backend required.
 *
 * Automatically hides itself when `H` (controls-hidden) is toggled or during headless capture.
 */
(function () {
  'use strict';

  if (window.__AECKIT_EXPORTING__) return;

  const STORAGE_KEY = 'aeckit-export-settings-v1';
  const SCRIPT_URL = document.currentScript ? document.currentScript.src : '';
  const GIFENC_URL = SCRIPT_URL
    ? new URL('./vendor/gifenc.esm.js', SCRIPT_URL).href
    : '../shared/vendor/gifenc.esm.js';

  const PRESETS = {
    tiny:     { width: 320, fps: 10, colors: 16, speed: 1.4, hint: 'Tiny · ~550 KB (strict <1 MB limit)' },
    compact:  { width: 360, fps: 12, colors: 24, speed: 1.3, hint: 'Compact · ~800 KB (Substack / email)' },
    balanced: { width: 420, fps: 15, colors: 32, speed: 1.0, hint: 'Balanced · ~1.5 MB (crisp inline web)' },
    high:     { width: 540, fps: 20, colors: 48, speed: 1.0, hint: 'High · ~2.4 MB (retina / archival)' },
  };

  let gifencModulePromise = null;
  function loadGifenc() {
    if (!gifencModulePromise) {
      gifencModulePromise = import(GIFENC_URL);
    }
    return gifencModulePromise;
  }

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        return {
          preset: saved.preset || 'compact',
          width: Number(saved.width) || PRESETS.compact.width,
          fps: Number(saved.fps) || PRESETS.compact.fps,
          colors: Number(saved.colors) || PRESETS.compact.colors,
          speed: Number(saved.speed) || PRESETS.compact.speed,
        };
      }
    } catch (_) {
      // Ignore storage errors
    }
    return { preset: 'compact', ...PRESETS.compact };
  }

  function saveSettings(settings) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (_) {
      // Ignore storage errors
    }
  }

  function detectRelativePath() {
    if (window.location.protocol === 'file:') {
      const p = decodeURIComponent(window.location.pathname);
      const marker = '/media/';
      const idx = p.lastIndexOf(marker);
      return idx >= 0 ? p.slice(idx + marker.length) : p.split('/').slice(-2).join('/');
    }
    const p = decodeURIComponent(window.location.pathname).replace(/^\/+/, '');
    // Strip GitHub Pages repo prefix (e.g. "media/shorts/...") if present
    return p.replace(/^media\//, '');
  }

  function getOutputBaseName() {
    const seg = detectRelativePath().split('/').pop() || 'aeckit-animation';
    return seg.replace(/\.html$/i, '') || 'aeckit-animation';
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function isLocalHost() {
    return (
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '[::1]'
    );
  }

  function supportsBrowserRegionCapture() {
    return Boolean(
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getDisplayMedia === 'function' &&
      typeof window.CropTarget !== 'undefined' &&
      typeof window.CropTarget.fromElement === 'function'
    );
  }

  function detectAnimationDurationMs() {
    if (window.ProcessTimeline) {
      if (typeof window.ProcessTimeline.getTotalDurationMs === 'function') {
        return window.ProcessTimeline.getTotalDurationMs();
      }
      if (Array.isArray(window.ProcessTimeline.beats)) {
        const scale = Number(window.ProcessTimeline.speedScale) || 1;
        return window.ProcessTimeline.beats.reduce(
          (sum, b) => sum + Math.round((b.dur || 1800) * scale),
          0
        );
      }
    }
    const slides = document.querySelectorAll('.slide');
    if (slides.length > 0) {
      return slides.length * 3500;
    }
    return 10000;
  }

  function triggerAnimationReplay() {
    if (window.ProcessTimeline) {
      window.ProcessTimeline.replay();
      window.ProcessTimeline.setAutoPlay(true);
      return;
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Home' }));
    // Only turn auto-play on if not already playing
    const autoplayBtn = document.getElementById('hud-autoplay');
    if (autoplayBtn && autoplayBtn.getAttribute('aria-pressed') !== 'true') {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
    }
  }

  function triggerBlobDownload(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function computeOutputDimensions(stageEl, requestedWidth) {
    const rect = stageEl.getBoundingClientRect();
    let ratio = rect.width > 0 && rect.height > 0 ? rect.height / rect.width : 16 / 9;
    if (stageEl.classList.contains('stage--9x16')) ratio = 16 / 9;
    else if (stageEl.classList.contains('stage--16x9')) ratio = 9 / 16;
    else if (stageEl.classList.contains('stage--4x5')) ratio = 5 / 4;

    const width = Math.max(160, Math.min(1080, Math.round((Number(requestedWidth) || 360) / 2) * 2));
    const height = Math.max(160, Math.round((width * ratio) / 2) * 2);
    return { width, height };
  }

  async function acquireCroppedStageStream(stageEl, targetFps) {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        displaySurface: 'browser',
        frameRate: { ideal: Math.max(targetFps, 24), max: 30 },
      },
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
    });

    try {
      const [track] = stream.getVideoTracks();
      if (!track || typeof track.cropTo !== 'function') {
        throw new Error('This browser does not support element Region Capture (use Chrome or Edge).');
      }

      const cropTarget = await window.CropTarget.fromElement(stageEl);
      await track.cropTo(cropTarget);
      return { stream, track };
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      throw err;
    }
  }

  /**
   * 100% client-side GIF capture & encoding using Region Capture + gifenc.
   * Uses a shared global palette + transparent unchanged-pixel diffing + static frame merging
   * so flat Swiss graphics stay razor-sharp and ~0.6–1.2 MB.
   */
  async function exportGifInBrowser(settings, onStatus) {
    const stageEl = document.getElementById('stage') || document.querySelector('.stage');
    if (!stageEl) {
      throw new Error('No .stage element found on this page.');
    }

    onStatus('Loading GIF encoder...');
    const { GIFEncoder, quantize, applyPalette } = await loadGifenc();

    onStatus('Approve "Share this tab" to capture stage...');
    const { width, height } = computeOutputDimensions(stageEl, settings.width);
    const fps = Math.max(6, Math.min(30, Number(settings.fps) || 12));
    const colors = Math.max(8, Math.min(128, Math.round(Number(settings.colors) || 24)));
    const speed = Math.max(0.5, Math.min(2.5, Number(settings.speed) || 1.0));

    const { stream, track } = await acquireCroppedStageStream(stageEl, fps);

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;

    const rawFrames = [];
    const totalDurationMs = detectAnimationDurationMs();
    const recordDurationMs = Math.max(600, totalDurationMs - 140);
    // Sampling every (1000 / fps) * speed ms and writing delay = (1000 / fps) ms yields exact `speed`x playback
    const sampleIntervalMs = (1000 / fps) * speed;
    const frameDelayMs = Math.round(1000 / fps);

    // If the viewport is narrow enough that any HUD overlaps #stage, hide HUD during capture
    function hudOverlapsStage() {
      const s = stageEl.getBoundingClientRect();
      const huds = document.querySelectorAll('.hud-export, .hud-autoplay, .hud-controls');
      for (const el of huds) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top) {
          return true;
        }
      }
      return false;
    }

    let hidForOverlap = false;
    try {
      await new Promise((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('Failed to initialize capture video stream.'));
      });
      await video.play();
      // Give the cropped stream a moment to deliver its first clean frame
      await new Promise((r) => setTimeout(r, 180));

      if (hudOverlapsStage() && !document.body.classList.contains('controls-hidden')) {
        document.body.classList.add('controls-hidden');
        hidForOverlap = true;
        await new Promise((r) => setTimeout(r, 50));
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // Start the animation cleanly from Beat / Slide 1
      triggerAnimationReplay();
      await new Promise((r) => setTimeout(r, 70));

      const startTime = performance.now();
      let nextSampleAt = startTime;

      while (true) {
        const now = performance.now();
        const elapsed = now - startTime;
        if (elapsed >= recordDurationMs) break;
        if (track.readyState === 'ended') {
          throw new Error('Tab capture stopped before the animation finished.');
        }

        if (now >= nextSampleAt) {
          ctx.drawImage(video, 0, 0, width, height);
          const img = ctx.getImageData(0, 0, width, height);
          rawFrames.push(img.data);
          nextSampleAt += sampleIntervalMs;
          if (!hidForOverlap) {
            const pct = Math.min(99, Math.round((elapsed / recordDurationMs) * 100));
            onStatus(`Recording ${pct}% (${(elapsed / 1000).toFixed(1)}s / ${(recordDurationMs / 1000).toFixed(1)}s)...`);
          }
        }

        const wait = Math.max(8, Math.min(32, nextSampleAt - performance.now()));
        await new Promise((r) => setTimeout(r, wait));
      }
    } finally {
      if (hidForOverlap) {
        document.body.classList.remove('controls-hidden');
      }
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    }

    if (rawFrames.length === 0) {
      throw new Error('No frames were captured.');
    }

    onStatus(`Building ${colors}-color Swiss palette (${rawFrames.length} frames)...`);
    await new Promise((r) => setTimeout(r, 0));

    // Build one crisp global palette from evenly sampled frames (reserving 1 index for transparent diffing)
    const sampleCount = Math.min(18, rawFrames.length);
    const pixelsPerFrame = width * height;
    const stride = Math.max(1, Math.floor((pixelsPerFrame * sampleCount) / 140000));
    const sampledPixels = [];
    for (let s = 0; s < sampleCount; s += 1) {
      const fIdx = Math.floor((s * (rawFrames.length - 1)) / Math.max(1, sampleCount - 1));
      const rgba = rawFrames[fIdx];
      for (let p = 0; p < pixelsPerFrame; p += stride) {
        const o = p * 4;
        sampledPixels.push(rgba[o], rgba[o + 1], rgba[o + 2], 255);
      }
    }

    const colorSlots = Math.max(4, colors - 1);
    const palette = quantize(new Uint8Array(sampledPixels), colorSlots, { format: 'rgb565' });
    const transparentIndex = palette.length;
    palette.push([0, 0, 0]);

    // Quantize all frames, merge static holds, and encode unchanged pixels as transparentIndex
    const gif = GIFEncoder();
    const pixelCount = width * height;
    const diffBuf = new Uint8Array(pixelCount);

    let prevFull = null;
    let pendingFrame = null; // { pixels: Uint8Array, delay: number, isFirst: boolean }

    function flushPending() {
      if (!pendingFrame) return;
      if (pendingFrame.isFirst) {
        gif.writeFrame(pendingFrame.pixels, width, height, {
          palette,
          delay: pendingFrame.delay,
          repeat: 0,
          transparent: false,
          dispose: 1,
        });
      } else {
        gif.writeFrame(pendingFrame.pixels, width, height, {
          delay: pendingFrame.delay,
          transparent: true,
          transparentIndex,
          dispose: 1,
        });
      }
      pendingFrame = null;
    }

    for (let i = 0; i < rawFrames.length; i += 1) {
      const indexed = applyPalette(rawFrames[i], palette, 'rgb565');

      if (i === 0) {
        prevFull = indexed;
        pendingFrame = { pixels: indexed, delay: frameDelayMs, isFirst: true };
      } else {
        let changed = 0;
        for (let p = 0; p < pixelCount; p += 1) {
          const val = indexed[p];
          if (val === prevFull[p]) {
            diffBuf[p] = transparentIndex;
          } else {
            diffBuf[p] = val;
            prevFull[p] = val;
            changed += 1;
          }
        }

        if (changed === 0 && pendingFrame) {
          // Static frame: extend previous frame's delay instead of writing duplicate bytes
          pendingFrame.delay += frameDelayMs;
        } else {
          flushPending();
          pendingFrame = {
            pixels: diffBuf.slice(),
            delay: frameDelayMs,
            isFirst: false,
          };
        }
      }

      if (i % 12 === 0 || i === rawFrames.length - 1) {
        const pct = Math.round(((i + 1) / rawFrames.length) * 100);
        onStatus(`Encoding GIF ${pct}%...`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    flushPending();
    gif.finish();

    const bytes = gif.bytes();
    const blob = new Blob([bytes], { type: 'image/gif' });
    const fileName = `${getOutputBaseName()}.gif`;
    triggerBlobDownload(blob, fileName);

    return {
      fileName,
      width,
      height,
      sizeBytes: blob.size,
      frames: rawFrames.length,
    };
  }

  /**
   * 100% client-side Video capture using Region Capture + MediaRecorder (WebM or MP4).
   */
  async function exportVideoInBrowser(onStatus) {
    const stageEl = document.getElementById('stage') || document.querySelector('.stage');
    if (!stageEl) {
      throw new Error('No .stage element found on this page.');
    }
    if (typeof window.MediaRecorder === 'undefined') {
      throw new Error('MediaRecorder is not supported in this browser.');
    }

    onStatus('Approve "Share this tab" to record stage...');
    const { stream, track } = await acquireCroppedStageStream(stageEl, 30);

    const mimeCandidates = [
      { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
      { mime: 'video/webm;codecs=vp9', ext: 'webm' },
      { mime: 'video/webm;codecs=vp8', ext: 'webm' },
      { mime: 'video/webm', ext: 'webm' },
    ];
    const picked =
      mimeCandidates.find((c) => MediaRecorder.isTypeSupported(c.mime)) ||
      { mime: '', ext: 'webm' };

    const chunks = [];
    const recorder = picked.mime
      ? new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: 6_000_000 })
      : new MediaRecorder(stream);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const stoppedPromise = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    const totalDurationMs = detectAnimationDurationMs();
    const recordDurationMs = Math.max(600, totalDurationMs - 120);

    try {
      await new Promise((r) => setTimeout(r, 180));
      triggerAnimationReplay();
      await new Promise((r) => setTimeout(r, 60));

      recorder.start(250);
      const startTime = performance.now();
      while (true) {
        const elapsed = performance.now() - startTime;
        if (elapsed >= recordDurationMs) break;
        if (track.readyState === 'ended') {
          throw new Error('Tab capture stopped before the animation finished.');
        }
        const pct = Math.min(99, Math.round((elapsed / recordDurationMs) * 100));
        onStatus(`Recording video ${pct}%...`);
        await new Promise((r) => setTimeout(r, 150));
      }

      recorder.stop();
      await stoppedPromise;
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }

    const blob = new Blob(chunks, { type: picked.mime || 'video/webm' });
    const fileName = `${getOutputBaseName()}.${picked.ext}`;
    triggerBlobDownload(blob, fileName);

    const rect = stageEl.getBoundingClientRect();
    return {
      fileName,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      sizeBytes: blob.size,
    };
  }

  function ensureStandaloneStyles() {
    if (document.querySelector('link[href*="theme.css"]')) return;
    if (document.getElementById('aeckit-export-hud-styles')) return;
    const style = document.createElement('style');
    style.id = 'aeckit-export-hud-styles';
    style.textContent = `
      .hud-export{position:fixed;top:20px;left:20px;z-index:50;display:flex;flex-direction:column;align-items:flex-start;gap:8px;font-family:var(--font-mono,monospace);font-size:11px;letter-spacing:.08em;text-transform:uppercase}
      .hud-export-row{display:flex;align-items:stretch;background:var(--hud-bg,#1A1A19);border:1px solid var(--hud-border,#2C2C2A)}
      .hud-export-status{display:flex;align-items:center;gap:8px;padding:7px 11px;color:var(--hud-muted,#8A8A85);border-right:1px solid var(--hud-border,#2C2C2A)}
      .hud-export.is-server-ready .hud-export-status{color:var(--hud-text,#D4D4D0)}
      .hud-export.is-server-ready .hud-indicator-dot{border-color:var(--accent,#0F766E);background:var(--accent,#0F766E)}
      .hud-export.is-busy .hud-export-row{border-color:var(--accent,#0F766E)}
      .hud-export-btn,.hud-export-gear{appearance:none;background:transparent;border:none;border-left:1px solid var(--hud-border,#2C2C2A);color:var(--hud-text,#D4D4D0);font-family:var(--font-mono,monospace);font-size:11px;font-weight:600;letter-spacing:.08em;padding:7px 12px;cursor:pointer;line-height:1}
      .hud-export-btn:first-of-type{border-left:none}
      .hud-export-btn:hover:not(:disabled),.hud-export-gear:hover:not(:disabled),.hud-export-gear.is-open{background:var(--accent,#0F766E);color:#F8F8F6}
      .hud-export-btn:disabled,.hud-export-gear:disabled{color:#4A4A46;cursor:default}
      .hud-export-panel{display:none;flex-direction:column;gap:10px;width:268px;padding:11px 12px;background:var(--hud-bg,#1A1A19);border:1px solid var(--hud-border,#2C2C2A);color:var(--hud-text,#D4D4D0)}
      .hud-export-panel.is-open{display:flex}
      .hud-export-panel-label{font-size:9.5px;letter-spacing:.1em;color:var(--hud-muted,#8A8A85);text-transform:uppercase}
      .hud-preset-row{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid var(--hud-border,#2C2C2A)}
      .hud-preset-btn{appearance:none;background:transparent;border:none;border-right:1px solid var(--hud-border,#2C2C2A);color:var(--hud-muted,#8A8A85);font-family:var(--font-mono,monospace);font-size:9.5px;font-weight:600;letter-spacing:.06em;padding:6px 2px;cursor:pointer;text-transform:uppercase}
      .hud-preset-btn:last-child{border-right:none}
      .hud-preset-btn.is-selected{background:var(--accent,#0F766E);color:#F8F8F6}
      .hud-export-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
      .hud-field{display:flex;flex-direction:column;gap:4px}
      .hud-field label{font-size:9px;letter-spacing:.08em;color:var(--hud-muted,#8A8A85)}
      .hud-field input{width:100%;background:#121211;border:1px solid var(--hud-border,#2C2C2A);color:var(--hud-text,#D4D4D0);font-family:var(--font-mono,monospace);font-size:11px;padding:5px 7px;outline:none}
      .hud-field input:focus{border-color:var(--accent,#0F766E)}
      .hud-export-hint{font-size:9.5px;letter-spacing:.03em;text-transform:none;color:var(--hud-muted,#8A8A85);line-height:1.35}
      .hud-export-msg{display:none;max-width:220px;padding:7px 10px;background:var(--hud-bg,#1A1A19);border:1px solid var(--hud-border,#2C2C2A);border-left:3px solid var(--accent,#0F766E);color:var(--hud-text,#D4D4D0);font-size:10px;letter-spacing:.04em;text-transform:none;line-height:1.4}
      .hud-export-msg.is-visible{display:block}
      .hud-export-msg.is-error{border-left-color:#DC2626;color:#FCA5A5}
      body.controls-hidden .hud-export{display:none}
    `;
    document.head.appendChild(style);
  }

  function buildHud() {
    ensureStandaloneStyles();
    const wrapper = document.createElement('div');
    wrapper.className = 'hud-export';
    wrapper.id = 'hud-export';
    wrapper.setAttribute('aria-label', 'Media Export Controls');

    wrapper.innerHTML = `
      <div class="hud-export-row">
        <span class="hud-export-status" id="hud-export-status" title="Export Mode">
          <span class="hud-indicator-dot" id="hud-export-dot" aria-hidden="true"></span>
          <span id="hud-export-mode">EXPORT</span>
        </span>
        <button type="button" class="hud-btn hud-export-btn" data-export-format="gif" title="Export full loop as GIF">GIF</button>
        <button type="button" class="hud-btn hud-export-btn" data-export-format="mp4" id="hud-btn-video" title="Export full loop as video">MP4</button>
        <button type="button" class="hud-btn hud-export-gear" id="hud-export-gear" aria-expanded="false" title="Configure GIF size & quality">⚙</button>
      </div>
      <div class="hud-export-panel" id="hud-export-panel">
        <div class="hud-export-panel-label">GIF Size Preset</div>
        <div class="hud-preset-row" role="group" aria-label="GIF presets">
          <button type="button" class="hud-preset-btn" data-preset="tiny">Tiny</button>
          <button type="button" class="hud-preset-btn" data-preset="compact">Comp</button>
          <button type="button" class="hud-preset-btn" data-preset="balanced">Bal</button>
          <button type="button" class="hud-preset-btn" data-preset="high">High</button>
        </div>
        <div class="hud-export-grid">
          <div class="hud-field">
            <label for="hud-opt-width">Width (px)</label>
            <input id="hud-opt-width" type="number" min="200" max="1080" step="20" />
          </div>
          <div class="hud-field">
            <label for="hud-opt-fps">FPS</label>
            <input id="hud-opt-fps" type="number" min="6" max="30" step="1" />
          </div>
          <div class="hud-field">
            <label for="hud-opt-colors">Colors</label>
            <input id="hud-opt-colors" type="number" min="8" max="128" step="4" />
          </div>
          <div class="hud-field">
            <label for="hud-opt-speed">Speed (×)</label>
            <input id="hud-opt-speed" type="number" min="0.5" max="2.5" step="0.1" />
          </div>
        </div>
        <div class="hud-export-hint" id="hud-export-hint"></div>
      </div>
      <div class="hud-export-msg" id="hud-export-msg" role="status" aria-live="polite"></div>
    `;

    document.body.appendChild(wrapper);
    return wrapper;
  }

  async function checkLocalServerAvailable() {
    if (!isLocalHost()) return false;
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json();
      return Boolean(data && data.exportReady);
    } catch {
      return false;
    }
  }

  async function init() {
    const hud = buildHud();
    const msgEl = hud.querySelector('#hud-export-msg');
    const modeEl = hud.querySelector('#hud-export-mode');
    const videoBtn = hud.querySelector('#hud-btn-video');
    const gearBtn = hud.querySelector('#hud-export-gear');
    const panelEl = hud.querySelector('#hud-export-panel');
    const hintEl = hud.querySelector('#hud-export-hint');
    const presetBtns = Array.from(hud.querySelectorAll('.hud-preset-btn'));
    const exportBtns = Array.from(hud.querySelectorAll('.hud-export-btn'));

    const widthInput = hud.querySelector('#hud-opt-width');
    const fpsInput = hud.querySelector('#hud-opt-fps');
    const colorsInput = hud.querySelector('#hud-opt-colors');
    const speedInput = hud.querySelector('#hud-opt-speed');

    const relPath = detectRelativePath();
    let settings = loadSettings();

    // Prevent global deck keyboard shortcuts while typing inside numeric inputs
    [widthInput, fpsInput, colorsInput, speedInput].forEach((input) => {
      input.addEventListener('keydown', (e) => e.stopPropagation());
    });

    function syncUiFromSettings() {
      widthInput.value = String(settings.width);
      fpsInput.value = String(settings.fps);
      colorsInput.value = String(settings.colors);
      speedInput.value = String(settings.speed);
      presetBtns.forEach((btn) => {
        btn.classList.toggle('is-selected', btn.dataset.preset === settings.preset);
      });
      hintEl.textContent = PRESETS[settings.preset]
        ? PRESETS[settings.preset].hint
        : `Custom · ${settings.width}px · ${settings.fps}fps · ${settings.colors}c · ${settings.speed}×`;
      saveSettings(settings);
    }

    syncUiFromSettings();

    presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.preset;
        const p = PRESETS[key];
        if (!p) return;
        settings = { preset: key, width: p.width, fps: p.fps, colors: p.colors, speed: p.speed };
        syncUiFromSettings();
      });
    });

    function onCustomInput() {
      settings = {
        preset: 'custom',
        width: Math.max(200, Math.min(1080, Number(widthInput.value) || 360)),
        fps: Math.max(6, Math.min(30, Number(fpsInput.value) || 12)),
        colors: Math.max(8, Math.min(128, Number(colorsInput.value) || 24)),
        speed: Math.max(0.5, Math.min(2.5, Number(speedInput.value) || 1.0)),
      };
      syncUiFromSettings();
    }

    [widthInput, fpsInput, colorsInput, speedInput].forEach((input) => {
      input.addEventListener('change', onCustomInput);
    });

    gearBtn.addEventListener('click', () => {
      const open = !panelEl.classList.contains('is-open');
      panelEl.classList.toggle('is-open', open);
      gearBtn.classList.toggle('is-open', open);
      gearBtn.setAttribute('aria-expanded', String(open));
    });

    let serverReady = await checkLocalServerAvailable();
    const browserCaptureReady = supportsBrowserRegionCapture();

    function updateModeIndicator() {
      const ready = serverReady || browserCaptureReady;
      hud.classList.toggle('is-server-ready', ready);
      if (serverReady) {
        modeEl.textContent = 'EXPORT';
        videoBtn.textContent = 'MP4';
      } else if (browserCaptureReady) {
        modeEl.textContent = 'EXPORT';
        videoBtn.textContent = 'VID';
      } else {
        modeEl.textContent = 'EXPORT';
        videoBtn.textContent = 'MP4';
      }
    }

    updateModeIndicator();

    let msgTimer = null;
    function showMessage(text, isError = false, persist = false) {
      clearTimeout(msgTimer);
      msgEl.textContent = text;
      msgEl.classList.toggle('is-visible', Boolean(text));
      msgEl.classList.toggle('is-error', Boolean(isError));
      if (text && !persist) {
        msgTimer = setTimeout(() => {
          msgEl.classList.remove('is-visible');
        }, 7000);
      }
    }

    function setBusy(busy) {
      hud.classList.toggle('is-busy', busy);
      exportBtns.forEach((btn) => {
        btn.disabled = busy;
      });
      gearBtn.disabled = busy;
      if (busy) {
        panelEl.classList.remove('is-open');
        gearBtn.classList.remove('is-open');
        gearBtn.setAttribute('aria-expanded', 'false');
      }
    }

    exportBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const format = btn.dataset.exportFormat || 'gif';
        serverReady = await checkLocalServerAvailable();
        updateModeIndicator();

        // Mode 1: Local studio server (`npm run serve`) -> headless Chrome + FFmpeg
        if (serverReady) {
          const gifPayload = format === 'gif'
            ? {
                preset: settings.preset,
                width: settings.width,
                fps: settings.fps,
                colors: settings.colors,
                speed: settings.speed,
              }
            : {};

          setBusy(true);
          showMessage(`Rendering ${format.toUpperCase()} locally (~25–30s)...`, false, true);
          try {
            const res = await fetch('/api/export', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ targetPath: relPath, format, ...gifPayload }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) {
              throw new Error(data.error || `HTTP ${res.status}`);
            }

            const link = document.createElement('a');
            link.href = data.downloadUrl;
            link.download = data.fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();

            showMessage(
              `Saved ${data.relativePath} (${data.width}×${data.height} · ${formatBytes(data.sizeBytes)})`
            );
          } catch (err) {
            showMessage(`Export failed: ${err.message}`, true);
          } finally {
            setBusy(false);
          }
          return;
        }

        // Mode 2: 100% In-Browser Export (GitHub Pages / any static host in Chrome or Edge)
        if (browserCaptureReady) {
          setBusy(true);
          try {
            const result = format === 'gif'
              ? await exportGifInBrowser(settings, (status) => showMessage(status, false, true))
              : await exportVideoInBrowser((status) => showMessage(status, false, true));

            showMessage(
              `Downloaded ${result.fileName} (${result.width}×${result.height} · ${formatBytes(result.sizeBytes)})`
            );
          } catch (err) {
            if (err && err.name === 'NotAllowedError') {
              showMessage('Export cancelled (tab share permission was declined).', false);
            } else {
              showMessage(`Export failed: ${err.message}`, true);
            }
          } finally {
            setBusy(false);
          }
          return;
        }

        // Fallback for browsers without Region Capture (e.g. Safari / Firefox)
        showMessage(
          'In-browser GIF export requires Chrome or Edge. Open this page in Chrome/Edge, or run "npm run export" locally.',
          true
        );
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
