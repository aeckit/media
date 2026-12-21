#!/usr/bin/env node
/**
 * aeckit Media Studio Server
 *
 * Serves the media workspace locally AND powers the in-page "Export GIF" / "Export MP4"
 * HUD buttons on any HTML deck or animation.
 *
 * Usage:
 *   npm run serve
 *   PORT=8080 npm run serve
 */

import http from 'node:http';
import { createStaticHandler, exportMedia, MEDIA_ROOT } from './export-media.mjs';
import { buildManifest } from './build-index.mjs';

const PORT = Number(process.env.PORT) || 8000;
const HOST = '127.0.0.1';
const staticHandler = createStaticHandler(MEDIA_ROOT);

let activeExport = false;

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (req.method === 'GET' && urlObj.pathname === '/api/health') {
    sendJson(res, 200, { ok: true, exportReady: true, busy: activeExport });
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/export') {
    if (activeExport) {
      sendJson(res, 409, { ok: false, error: 'An export is already in progress. Please wait.' });
      return;
    }

    activeExport = true;
    try {
      const body = await readJsonBody(req);
      const targetPath = String(body.targetPath || '').replace(/^\/+/, '');
      if (!targetPath || !targetPath.endsWith('.html')) {
        sendJson(res, 400, { ok: false, error: 'Missing or invalid targetPath (.html).' });
        return;
      }

      const format = body.format === 'mp4' ? 'mp4' : 'gif';
      console.log(`\n[studio] Exporting ${targetPath} -> ${format.toUpperCase()}`);

      const result = await exportMedia({
        targetPath,
        format,
        preset: body.preset,
        width: body.width,
        fps: body.fps,
        colors: body.colors,
        speed: body.speed,
        durationMs: body.durationMs,
        baseUrl: `http://${HOST}:${PORT}`,
        onProgress: (msg) => console.log(`[studio] ${msg}`),
      });

      sendJson(res, 200, {
        ok: true,
        ...result,
        downloadUrl: `/${result.relativePath}?t=${Date.now()}`,
      });
    } catch (err) {
      console.error(`[studio] Export failed: ${err.message}`);
      sendJson(res, 500, { ok: false, error: err.message });
    } finally {
      activeExport = false;
    }
    return;
  }

  await staticHandler(req, res);
});

buildManifest()
  .then((m) => {
    server.listen(PORT, HOST, () => {
      console.log(`\naeckit Media Studio running at http://localhost:${PORT} (${m.totalAssets} HTML assets indexed)`);
      console.log(`  - Navigation Tree: http://localhost:${PORT}/`);
      console.log(`  - Process Short:   http://localhost:${PORT}/shorts/20261219-process.html`);
      console.log(`  - Asset Gallery:   http://localhost:${PORT}/shared/gallery.html`);
      console.log(`  - Export buttons in the top-left HUD are live (GIF & MP4 -> exports/).\n`);
    });
  })
  .catch((err) => {
    console.error(`Failed to build asset manifest: ${err.message}`);
    process.exit(1);
  });
