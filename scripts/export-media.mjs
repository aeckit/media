#!/usr/bin/env node
/**
 * aeckit Media Automated Exporter (GIF & MP4)
 *
 * Reusable headless Chromium + FFmpeg exporter for any 9:16, 16:9, or 4:5 deck
 * or continuous animation in aeckit-org/media.
 *
 * CLI Usage:
 *   node scripts/export-media.mjs shorts/20261219-process.html
 *   node scripts/export-media.mjs shorts/20261219-process.html --preset tiny
 *   node scripts/export-media.mjs shorts/20261219-process.html --width 360 --fps 12 --colors 24 --speed 1.3
 *   node scripts/export-media.mjs shorts/20261219-process.html --format mp4
 */

import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import ffmpegPath from 'ffmpeg-static';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MEDIA_ROOT = path.resolve(__dirname, '..');
export const EXPORTS_DIR = path.join(MEDIA_ROOT, 'exports');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
};

export function createStaticHandler(rootDir = MEDIA_ROOT) {
  return async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const relPath = decodeURIComponent(urlObj.pathname).replace(/^\/+/, '');
    const fullPath = path.resolve(rootDir, relPath || 'shared/gallery.html');

    if (!fullPath.startsWith(rootDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const stat = await fs.stat(fullPath);
      const targetFile = stat.isDirectory() ? path.join(fullPath, 'index.html') : fullPath;
      const ext = path.extname(targetFile).toLowerCase();
      const data = await fs.readFile(targetFile);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  };
}

async function startEphemeralServer() {
  const server = http.createServer(createStaticHandler(MEDIA_ROOT));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function detectAspectRatio(absHtmlPath) {
  try {
    const html = await fs.readFile(absHtmlPath, 'utf8');
    if (html.includes('stage--16x9')) return { name: '16x9', w: 16, h: 9 };
    if (html.includes('stage--4x5')) return { name: '4x5', w: 4, h: 5 };
    return { name: '9x16', w: 9, h: 16 };
  } catch {
    return { name: '9x16', w: 9, h: 16 };
  }
}

export const GIF_PRESETS = {
  tiny:     { width: 320, fps: 10, colors: 16, speed: 1.4 },
  compact:  { width: 360, fps: 12, colors: 24, speed: 1.3 },
  balanced: { width: 420, fps: 15, colors: 32, speed: 1.0 },
  high:     { width: 540, fps: 20, colors: 48, speed: 1.0 },
};

function defaultDimensions(aspect, format, customWidth, presetWidth) {
  const isMp4 = format === 'mp4';
  const aspectScale = aspect.name === '16x9' ? 1.75 : aspect.name === '4x5' ? 1.2 : 1.0;
  const mp4Widths = { '9x16': 1080, '16x9': 1920, '4x5': 1080 };
  const baseW = Number(customWidth)
    || (isMp4 ? mp4Widths[aspect.name] || 1080 : Math.round((presetWidth || 360) * aspectScale));
  // Ensure even dimensions for H.264 / yuv420p compatibility
  const width = Math.max(160, Math.round(baseW / 2) * 2);
  const height = Math.max(160, Math.round(((width * aspect.h) / aspect.w) / 2) * 2);
  return { width, height };
}

async function launchBrowser() {
  const attempts = [
    { channel: 'chrome', headless: true },
    { headless: true },
  ];
  let lastError;
  for (const opts of attempts) {
    try {
      return await chromium.launch(opts);
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `Could not launch Chromium/Chrome. Ensure Google Chrome is installed or run "npx playwright-core install chromium". Original error: ${lastError?.message}`
  );
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) {
      reject(new Error('ffmpeg-static binary path was not found.'));
      return;
    }
    const proc = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}:\n${stderr.slice(-1200)}`));
      }
    });
  });
}

/**
 * Capture an HTML deck/animation and encode to GIF or MP4.
 */
export async function exportMedia({
  targetPath,
  format = 'gif',
  preset = 'compact',
  width: requestedWidth,
  fps: requestedFps,
  colors: requestedColors,
  speed: requestedSpeed,
  durationMs: requestedDurationMs,
  outputPath,
  baseUrl,
  onProgress = () => {},
} = {}) {
  const fmt = format === 'mp4' ? 'mp4' : 'gif';
  const presetKey = GIF_PRESETS[preset] ? preset : 'compact';
  const presetCfg = GIF_PRESETS[presetKey];

  const normalizedRel = String(targetPath || '').replace(/^\/+/, '');
  const absHtmlPath = path.resolve(MEDIA_ROOT, normalizedRel);

  if (!absHtmlPath.startsWith(MEDIA_ROOT)) {
    throw new Error(`Target path must stay inside media/: ${targetPath}`);
  }
  await fs.access(absHtmlPath);

  const relFromRoot = path.relative(MEDIA_ROOT, absHtmlPath).split(path.sep).join('/');
  const aspect = await detectAspectRatio(absHtmlPath);
  const { width, height } = defaultDimensions(aspect, fmt, requestedWidth, presetCfg.width);
  const fps = Math.max(4, Math.min(60, Number(requestedFps) || (fmt === 'mp4' ? 30 : presetCfg.fps)));
  const colors = Math.max(8, Math.min(256, Math.round(Number(requestedColors) || presetCfg.colors)));
  const speed = Math.max(0.5, Math.min(3.0, Number(requestedSpeed) || (fmt === 'mp4' ? 1.0 : presetCfg.speed)));

  await fs.mkdir(EXPORTS_DIR, { recursive: true });
  const baseName = path.basename(absHtmlPath, path.extname(absHtmlPath));
  const finalOutPath = outputPath
    ? path.resolve(MEDIA_ROOT, outputPath)
    : path.join(EXPORTS_DIR, `${baseName}.${fmt}`);
  await fs.mkdir(path.dirname(finalOutPath), { recursive: true });

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aeckit-export-'));
  let ephemeralServer = null;
  let browser = null;

  try {
    let serverBase = baseUrl;
    if (!serverBase) {
      ephemeralServer = await startEphemeralServer();
      serverBase = ephemeralServer.baseUrl;
    }

    onProgress(`Launching Chrome (${width}x${height} ${fmt.toUpperCase()})...`);
    browser = await launchBrowser();

    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });

    const page = await context.newPage();

    // Hide HUD and remove outer dark viewport chrome during capture
    await page.addInitScript(() => {
      window.__AECKIT_EXPORTING__ = true;
    });

    // Open paused on Beat/Slide 1 if supported, so fonts settle cleanly before Beat 1 starts
    const targetUrl = `${serverBase}/${relFromRoot}#beat-1`;
    onProgress(`Loading ${relFromRoot}...`);
    await page.goto(targetUrl, { waitUntil: 'networkidle' });

    await page.addStyleTag({
      content: `
        html, body {
          background-color: #F8F8F6 !important;
          overflow: hidden !important;
        }
        .stage {
          border: none !important;
          width: 100vw !important;
          height: 100vh !important;
        }
        .hud-autoplay, .hud-controls, .hud-export, .hud-export-toast {
          display: none !important;
        }
      `,
    });

    // Wait for Google Fonts (Space Grotesk, Inter, JetBrains Mono) to finish loading
    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
    });
    await page.waitForTimeout(200);

    // Detect timeline / deck total duration
    const detectedMs = await page.evaluate(() => {
      if (window.ProcessTimeline) {
        window.ProcessTimeline.setAutoPlay(false);
        const total = typeof window.ProcessTimeline.getTotalDurationMs === 'function'
          ? window.ProcessTimeline.getTotalDurationMs()
          : (window.ProcessTimeline.beats || []).reduce((sum, b) => sum + (b.dur || 1800), 0);
        return total;
      }
      const slides = document.querySelectorAll('.slide');
      if (slides.length > 0) {
        return slides.length * 3500;
      }
      return 10000;
    });

    const captureDurationMs = Number(requestedDurationMs) || detectedMs;
    const waitMs = Math.max(500, captureDurationMs - 140);

    // Capture lossless PNG frames directly via Chrome DevTools Protocol (no Playwright ffmpeg download needed)
    const cdp = await context.newCDPSession(page);
    const capturedFrames = [];
    const pendingWrites = [];
    let capturing = false;
    let frameSeq = 0;

    cdp.on('Page.screencastFrame', (event) => {
      const ackPromise = cdp
        .send('Page.screencastFrameAck', { sessionId: event.sessionId })
        .catch(() => {});

      if (!capturing) return;

      const idx = ++frameSeq;
      const ts = typeof event.metadata?.timestamp === 'number'
        ? event.metadata.timestamp
        : Date.now() / 1000;
      const frameFile = path.join(tmpDir, `frame-${String(idx).padStart(5, '0')}.png`);
      capturedFrames.push({ file: frameFile, ts });

      const writePromise = fs
        .writeFile(frameFile, Buffer.from(event.data, 'base64'))
        .then(() => ackPromise);
      pendingWrites.push(writePromise);
    });

    await cdp.send('Page.startScreencast', {
      format: 'png',
      maxWidth: width,
      maxHeight: height,
      everyNthFrame: 1,
    });

    // Trigger clean playback from Beat/Slide 1
    capturing = true;
    const startWallSec = Date.now() / 1000;
    await page.evaluate(() => {
      if (window.ProcessTimeline) {
        window.ProcessTimeline.replay();
        window.ProcessTimeline.setAutoPlay(true);
        return;
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Home' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
    });

    onProgress(`Recording ${(captureDurationMs / 1000).toFixed(1)}s animation...`);
    await page.waitForTimeout(waitMs);

    // Capture one final crisp keyframe before stopping in case the end of the loop is static
    const endWallSec = Date.now() / 1000;
    capturing = false;
    await cdp.send('Page.stopScreencast').catch(() => {});
    await Promise.all(pendingWrites);

    // Fallback: if Chrome emitted 0 frames (static page), grab a direct screenshot
    if (capturedFrames.length === 0) {
      const fallbackFile = path.join(tmpDir, 'frame-00001.png');
      await page.screenshot({ path: fallbackFile, type: 'png' });
      capturedFrames.push({ file: fallbackFile, ts: startWallSec });
    }

    await page.close();
    await context.close();

    // Build FFmpeg concat demuxer preserving exact frame presentation durations
    capturedFrames.sort((a, b) => a.ts - b.ts);
    const concatLines = ['ffconcat version 1.0'];
    const totalTargetSec = waitMs / 1000;
    const firstTs = capturedFrames[0].ts;
    let elapsedSec = 0;

    for (let i = 0; i < capturedFrames.length; i += 1) {
      const cur = capturedFrames[i];
      const next = capturedFrames[i + 1];
      let dur;
      if (next) {
        dur = Math.max(0.016, Math.min(4.0, next.ts - cur.ts));
      } else {
        const remaining = Math.max(0.15, totalTargetSec - (cur.ts - firstTs));
        dur = Math.min(4.0, remaining);
      }
      elapsedSec += dur;
      const escaped = cur.file.replace(/'/g, "'\\''");
      concatLines.push(`file '${escaped}'`);
      concatLines.push(`duration ${dur.toFixed(4)}`);
    }
    // FFmpeg concat requires repeating the last file without duration so the final hold is respected
    const lastEscaped = capturedFrames[capturedFrames.length - 1].file.replace(/'/g, "'\\''");
    concatLines.push(`file '${lastEscaped}'`);

    const concatPath = path.join(tmpDir, 'frames.ffconcat');
    await fs.writeFile(concatPath, concatLines.join('\n') + '\n', 'utf8');

    onProgress(
      `Encoding ${fmt.toUpperCase()} (${capturedFrames.length} frames -> ${width}x${height} · ${fps}fps` +
      (fmt === 'gif' ? ` · ${colors}c` : '') +
      (speed !== 1 ? ` · ${speed}x` : '') +
      ')...'
    );

    const speedFilter = speed !== 1 ? `setpts=PTS/${speed.toFixed(3)},` : '';

    if (fmt === 'gif') {
      // Swiss flat-color palette with diff_mode=rectangle + dither=none for crisp text & small files
      const vf = [
        `${speedFilter}fps=${fps}`,
        `scale=${width}:${height}:flags=lanczos`,
        'split[s0][s1]',
        `[s0]palettegen=max_colors=${colors}:stats_mode=diff[p]`,
        '[s1][p]paletteuse=dither=none:diff_mode=rectangle',
      ].join(',');

      await runFfmpeg([
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', concatPath,
        '-vf', vf,
        '-loop', '0',
        finalOutPath,
      ]);
    } else {
      await runFfmpeg([
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', concatPath,
        '-vf', `${speedFilter}fps=${fps},scale=${width}:${height}:flags=lanczos`,
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-crf', '18',
        '-preset', 'medium',
        '-movflags', '+faststart',
        finalOutPath,
      ]);
    }

    const stat = await fs.stat(finalOutPath);
    const result = {
      outputPath: finalOutPath,
      relativePath: path.relative(MEDIA_ROOT, finalOutPath).split(path.sep).join('/'),
      fileName: path.basename(finalOutPath),
      format: fmt,
      preset: fmt === 'gif' ? presetKey : undefined,
      width,
      height,
      fps,
      colors: fmt === 'gif' ? colors : undefined,
      speed,
      durationMs: Math.round((elapsedSec / speed) * 1000),
      sizeBytes: stat.size,
    };

    onProgress(`Done: ${result.relativePath} (${(stat.size / 1024 / 1024).toFixed(2)} MB)`);
    return result;
  } finally {
    if (browser) await browser.close();
    if (ephemeralServer) await ephemeralServer.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

// ============================================================================
// CLI Entrypoint
// ============================================================================
function parseCliArgs(argv) {
  const args = { targetPath: null, format: 'gif', preset: 'compact' };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--') && !args.targetPath) {
      args.targetPath = token;
    } else if (token === '--format' || token === '-f') {
      args.format = argv[++i];
    } else if (token === '--preset' || token === '-p') {
      args.preset = argv[++i];
    } else if (token === '--width' || token === '-w') {
      args.width = Number(argv[++i]);
    } else if (token === '--fps') {
      args.fps = Number(argv[++i]);
    } else if (token === '--colors' || token === '-c') {
      args.colors = Number(argv[++i]);
    } else if (token === '--speed' || token === '-s') {
      args.speed = Number(argv[++i]);
    } else if (token === '--duration') {
      args.durationMs = Number(argv[++i]);
    } else if (token === '--out' || token === '-o') {
      args.outputPath = argv[++i];
    }
  }
  return args;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (!cli.targetPath) {
    console.error(
      'Usage: node scripts/export-media.mjs <relative-html-path> [--format gif|mp4] [--preset tiny|compact|balanced|high] [--width px] [--fps n] [--colors n] [--speed x] [--duration ms] [--out path]'
    );
    process.exit(1);
  }

  exportMedia({
    ...cli,
    onProgress: (msg) => console.log(`[export] ${msg}`),
  })
    .then((res) => {
      const extras = res.format === 'gif' ? `, ${res.colors}c, ${res.speed}x` : '';
      console.log(
        `\nExported ${res.relativePath} (${res.width}x${res.height}, ${res.fps}fps${extras}, ${(res.sizeBytes / 1024).toFixed(0)} KB)`
      );
    })
    .catch((err) => {
      console.error(`\nExport failed: ${err.message}`);
      process.exit(1);
    });
}
