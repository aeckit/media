#!/usr/bin/env node
/**
 * aeckit Media Asset Manifest Builder
 *
 * Scans the repository for HTML decks, animations, and catalogs and writes
 * `manifest.json` at the repo root for the GitHub Pages navigation tree (index.html).
 *
 * Usage:
 *   npm run build:index
 *   node scripts/build-index.mjs
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MEDIA_ROOT = path.resolve(__dirname, '..');
export const MANIFEST_PATH = path.join(MEDIA_ROOT, 'manifest.json');

const IGNORED_DIRS = new Set(['.git', '.github', 'node_modules', 'exports', 'scripts', '_site']);

const GROUP_PRIORITY = new Map([
  ['shorts', 0],
  ['landscape', 1],
  ['carousels', 2],
  ['posts', 3],
  ['templates', 90],
  ['shared', 99],
]);

function decodeEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–');
}

function parseDatePrefix(fileName) {
  const m = fileName.match(/^(\d{4})(\d{2})(\d{2})[-_]/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function detectAspect(html) {
  if (/<main[^>]*class="[^"]*\bstage--16x9\b/.test(html)) return '16:9';
  if (/<main[^>]*class="[^"]*\bstage--4x5\b/.test(html)) return '4:5';
  if (/<main[^>]*class="[^"]*\bstage--9x16\b/.test(html)) return '9:16';
  if (/<main[^>]*id="stage"/.test(html) && /aspect-ratio:\s*9\s*\/\s*16/.test(html)) return '9:16';
  return 'page';
}

function detectKind(html) {
  if (html.includes('window.ProcessTimeline')) return 'animation';
  if (/<main[^>]*id="stage"/.test(html)) return 'deck';
  return 'catalog';
}

function extractTitle(html, fileName) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (m && m[1].trim()) {
    return decodeEntities(m[1].trim().replace(/\s+/g, ' '));
  }
  return fileName.replace(/\.html$/i, '');
}

async function walkHtmlFiles(dir, results = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.nojekyll') continue;
    const absPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      await walkHtmlFiles(absPath, results);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
      const rel = path.relative(MEDIA_ROOT, absPath).split(path.sep).join('/');
      if (rel === 'index.html') continue;
      results.push({ absPath, rel });
    }
  }
  return results;
}

export async function buildManifest() {
  const files = await walkHtmlFiles(MEDIA_ROOT);
  const groupMap = new Map();

  for (const { absPath, rel } of files) {
    const html = await fs.readFile(absPath, 'utf8');
    const parts = rel.split('/');
    const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : 'root';
    const fileName = parts[parts.length - 1];

    const item = {
      path: rel,
      folder,
      fileName,
      title: extractTitle(html, fileName),
      date: parseDatePrefix(fileName),
      aspect: detectAspect(html),
      kind: detectKind(html),
    };

    if (!groupMap.has(folder)) {
      groupMap.set(folder, []);
    }
    groupMap.get(folder).push(item);
  }

  const groups = Array.from(groupMap.entries())
    .sort(([a], [b]) => {
      const topA = a.split('/')[0];
      const topB = b.split('/')[0];
      const pa = GROUP_PRIORITY.has(topA) ? GROUP_PRIORITY.get(topA) : 50;
      const pb = GROUP_PRIORITY.has(topB) ? GROUP_PRIORITY.get(topB) : 50;
      if (pa !== pb) return pa - pb;
      return a.localeCompare(b);
    })
    .map(([name, items]) => {
      items.sort((a, b) => {
        if (a.date && b.date && a.date !== b.date) return b.date.localeCompare(a.date);
        if (a.date && !b.date) return -1;
        if (!a.date && b.date) return 1;
        return a.fileName.localeCompare(b.fileName);
      });
      return {
        name,
        label: name.toUpperCase(),
        count: items.length,
        items,
      };
    });

  const manifest = {
    generatedAt: new Date().toISOString(),
    totalAssets: files.length,
    groups,
  };

  await fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  buildManifest()
    .then((m) => {
      console.log(`[build-index] Wrote manifest.json (${m.totalAssets} HTML assets across ${m.groups.length} folders)`);
    })
    .catch((err) => {
      console.error(`[build-index] Failed: ${err.message}`);
      process.exit(1);
    });
}
