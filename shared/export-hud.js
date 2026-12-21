/**
 * aeckit Media Export HUD
 *
 * Drop-in outside-canvas Export GIF / Export MP4 buttons + configurable size/quality
 * presets (Tiny, Compact, Balanced, High, or Custom Width/FPS/Colors/Speed).
 * - When served via `npm run serve`, triggers live headless Chrome + FFmpeg export
 *   and downloads the rendered GIF or MP4 automatically.
 * - When opened statically (file:// or python http.server), copies the exact CLI
 *   export command (with your chosen settings) to the clipboard.
 *
 * Automatically hides itself when `H` (controls-hidden) is toggled or during headless capture.
 */
(function () {
  'use strict';

  if (window.__AECKIT_EXPORTING__) return;

  // Hide local export HUD when hosted publicly (e.g. GitHub Pages) or embedded in index.html preview
  const isLocalHost =
    window.location.protocol === 'file:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '[::1]';
  const isEmbedded = window.self !== window.top;
  if (!isLocalHost || isEmbedded) return;

  const STORAGE_KEY = 'aeckit-export-settings-v1';

  const PRESETS = {
    tiny:     { width: 320, fps: 10, colors: 16, speed: 1.4, hint: 'Tiny · ~550 KB (strict <1 MB limit)' },
    compact:  { width: 360, fps: 12, colors: 24, speed: 1.3, hint: 'Compact · ~1.0 MB (Substack / email)' },
    balanced: { width: 420, fps: 15, colors: 32, speed: 1.0, hint: 'Balanced · ~1.9 MB (crisp inline web)' },
    high:     { width: 540, fps: 20, colors: 48, speed: 1.0, hint: 'High · ~2.6 MB (retina / archival)' },
  };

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
      // Ignore storage errors on restricted file:// origins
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
    return decodeURIComponent(window.location.pathname).replace(/^\/+/, '');
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function buildHud() {
    const wrapper = document.createElement('div');
    wrapper.className = 'hud-export';
    wrapper.id = 'hud-export';
    wrapper.setAttribute('aria-label', 'Media Export Controls');

    wrapper.innerHTML = `
      <div class="hud-export-row">
        <span class="hud-export-status" id="hud-export-status" title="Export Server Status">
          <span class="hud-indicator-dot" id="hud-export-dot" aria-hidden="true"></span>
          <span id="hud-export-mode">EXPORT</span>
        </span>
        <button type="button" class="hud-btn hud-export-btn" data-export-format="gif" title="Export full loop as GIF">GIF</button>
        <button type="button" class="hud-btn hud-export-btn" data-export-format="mp4" title="Export full loop as HD MP4">MP4</button>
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

  async function checkServerAvailable() {
    if (window.location.protocol === 'file:') return false;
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

    let serverReady = await checkServerAvailable();
    hud.classList.toggle('is-server-ready', serverReady);
    modeEl.textContent = serverReady ? 'EXPORT' : 'EXPORT (CLI)';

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

    function setBusy(busy, format) {
      hud.classList.toggle('is-busy', busy);
      exportBtns.forEach((btn) => {
        btn.disabled = busy;
      });
      gearBtn.disabled = busy;
      if (busy) {
        showMessage(`Rendering ${format.toUpperCase()} (~25–30s)...`, false, true);
      }
    }

    exportBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const format = btn.dataset.exportFormat || 'gif';
        serverReady = await checkServerAvailable();
        hud.classList.toggle('is-server-ready', serverReady);
        modeEl.textContent = serverReady ? 'EXPORT' : 'EXPORT (CLI)';

        const gifPayload = format === 'gif'
          ? {
              preset: settings.preset,
              width: settings.width,
              fps: settings.fps,
              colors: settings.colors,
              speed: settings.speed,
            }
          : {};

        if (!serverReady) {
          const flags = format === 'gif'
            ? `--format gif --width ${settings.width} --fps ${settings.fps} --colors ${settings.colors} --speed ${settings.speed}`
            : '--format mp4';
          const cliCmd = `npm run export -- ${relPath} ${flags}`;
          let copied = false;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(cliCmd);
              copied = true;
            }
          } catch (_) {
            copied = false;
          }
          showMessage(
            copied
              ? `Run "npm run serve" for 1-click export · Copied CLI: ${cliCmd}`
              : `Run "npm run serve" for 1-click export, or: ${cliCmd}`,
            false,
            false
          );
          return;
        }

        setBusy(true, format);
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
          setBusy(false, format);
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
