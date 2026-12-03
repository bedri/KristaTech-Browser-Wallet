import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  // Verify PNG signature (89 50 4E 47 0D 0A 1A 0A) + IHDR chunk
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.subarray(0, 8).equals(sig), `Invalid PNG signature: ${filePath}`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

function collectFiles(dir: string, ext: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full, ext));
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

describe('Manifest V3 Security & Asset Audit (dist/)', () => {
  it('validates MV3 manifest, real PNG icon dimensions, scoped hosts, and Chrome Web Store docs', () => {
    const manifestPath = path.join(DIST, 'manifest.json');
    assert.ok(fs.existsSync(manifestPath), 'Missing built dist/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.background.service_worker, 'background/service-worker.js');
    assert.equal(manifest.background.type, 'module');
    assert.ok(fs.existsSync(path.join(DIST, manifest.background.service_worker)));

    // Side panel & popup both exist
    assert.ok(fs.existsSync(path.join(DIST, manifest.action.default_popup)));
    assert.ok(fs.existsSync(path.join(DIST, manifest.side_panel.default_path)));
    assert.ok(fs.existsSync(path.join(DIST, 'approval/index.html')));
    assert.ok(manifest.permissions.includes('sidePanel'));
    assert.ok(manifest.permissions.includes('storage'));
    assert.ok(manifest.permissions.includes('alarms'));
    assert.ok(!manifest.host_permissions.includes('<all_urls>'));
    assert.ok(!manifest.host_permissions.some((h: string) => h.includes('localhost') || h.includes('127.0.0.1')), 'Production manifest must not request localhost permissions');
    assert.ok(!manifest.host_permissions.some((h: string) => h.includes('572133.club') || h.includes('kristatech.org')), 'Production manifest must not contain personal/stale domains');
    for (const cs of manifest.content_scripts) {
      assert.ok(!cs.matches.some((m: string) => m.includes('localhost') || m.includes('127.0.0.1')), 'Production manifest content scripts must not inject on localhost');
      assert.ok(!cs.matches.some((m: string) => m.includes('572133.club') || m.includes('kristatech.org')), 'Production manifest content scripts must not match personal/stale domains');
    }

    const overviewScreenshot = path.join(ROOT, 'docs/screenshots/overview.png');
    assert.ok(fs.existsSync(overviewScreenshot), 'Missing docs/screenshots/overview.png for CWS submission');
    assert.deepEqual(readPngDimensions(overviewScreenshot), { width: 1280, height: 800 });

    // Every icon size exists and matches exact PNG dimensions
    for (const [sizeStr, relPath] of Object.entries<string>(manifest.icons)) {
      const expectedSize = Number(sizeStr);
      const abs = path.join(DIST, relPath);
      assert.ok(fs.existsSync(abs), `Missing declared icon ${relPath}`);
      const dims = readPngDimensions(abs);
      assert.deepEqual(dims, { width: expectedSize, height: expectedSize });
    }

    // Content scripts exist and are self-contained IIFE bundles with zero ESM imports
    for (const cs of manifest.content_scripts) {
      for (const jsRel of cs.js) {
        const jsPath = path.join(DIST, jsRel);
        assert.ok(fs.existsSync(jsPath), `Missing content script ${jsRel}`);
        const code = fs.readFileSync(jsPath, 'utf8');
        assert.ok(!/\bimport\s+[^('"]/.test(code), `Content script ${jsRel} must not have top-level ES imports`);
      }
    }

    // Store docs present
    assert.ok(fs.existsSync(path.join(ROOT, 'CHROMEWEBSTORE.md')));
  });

  it('enforces MV3 CSP: zero inline scripts or inline event handlers in HTML and zero eval in extension pages', () => {
    const htmlFiles = collectFiles(DIST, '.html');
    assert.ok(htmlFiles.length >= 3);

    for (const htmlFile of htmlFiles) {
      const html = fs.readFileSync(htmlFile, 'utf8');
      // Every <script> tag must have src="..." and empty body
      const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
      for (const m of scriptMatches) {
        assert.ok(/\bsrc=/.test(m[1] ?? ''), `Inline script attribute missing src in ${htmlFile}`);
        assert.equal((m[2] ?? '').trim(), '', `Non-empty inline script body in ${htmlFile}`);
      }
      // Reject inline on* handlers like onclick=
      assert.ok(!/\son[a-z]+\s*=/i.test(html), `Inline event handler detected in ${htmlFile}`);
    }

    // Ensure background SW and content scripts contain zero eval( or new Function(
    for (const rel of [
      'background/service-worker.js',
      'content/bridge.js',
      'content/inpage.js'
    ]) {
      const code = fs.readFileSync(path.join(DIST, rel), 'utf8');
      assert.ok(!/\beval\s*\(/.test(code), `eval() detected in ${rel}`);
      assert.ok(!/new\s+Function\s*\(/.test(code), `new Function() detected in ${rel}`);
    }
  });
});
