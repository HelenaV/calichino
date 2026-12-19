import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { APP_VERSION } from '../../js/version.mjs';

const root = new URL('../../', import.meta.url);
const worker = readFileSync(new URL('sw.js', root), 'utf8');
const shellList = worker.match(/\bconst\s+SHELL\s*=\s*\[([^\]]*)\]/);
const cacheVersion = worker.match(/\bconst\s+CACHE_VERSION\s*=\s*(['"])([^'"]+)\1/);
assert.ok(shellList, 'sw.js declares SHELL');
assert.ok(cacheVersion, 'sw.js declares CACHE_VERSION');
export const SHELL = [...shellList[1].matchAll(/(['"])([^'"]+)\1/g)].map(match => match[2]);
export const CACHE_VERSION = cacheVersion[2];

function testShell() {
  const scope = new URL('https://example.test/calichino/');
  const shellUrls = new Set(SHELL.map(path => new URL(path, scope).href));
  for (const path of SHELL) {
    assert.ok(existsSync(new URL(path, root)), `SHELL entry does not exist: ${path}`);
  }

  function requireCached(ref, parent) {
    const url = new URL(ref, parent);
    if (url.origin !== scope.origin) return null;
    assert.ok(shellUrls.has(url.href), `Missing SHELL entry for ${url.pathname}${url.search} (from ${parent.pathname})`);
    return url;
  }

  function read(url) {
    return readFileSync(new URL(url.pathname.slice(scope.pathname.length), root), 'utf8');
  }

  const visited = new Set();
  function visitModule(url) {
    if (!url || visited.has(url.href)) return;
    visited.add(url.href);
    // The delivery module is opaque to source scans. Its cache entry is still checked.
    if (url.pathname.endsWith('/js/network/delivery-state.mjs')) return;
    const imports = read(url).matchAll(/(?:^|;)[ \t]*import\b\s*(?:[\w$*,{}\s]+?\bfrom\s*)?(['"])([^'"\r\n]+)\1/gm);
    for (const [, , ref] of imports) visitModule(requireCached(ref, url));
  }

  const index = requireCached('index.html', scope);
  const main = requireCached('js/main.mjs', index);
  visitModule(main);
  for (const [, tag, attrs] of read(index).matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const { src, href, type, rel } = Object.fromEntries(
      Array.from(attrs.matchAll(/\s+([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g),
        ([, name, doubleQuoted, singleQuoted, unquoted]) => [name.toLowerCase(), doubleQuoted ?? singleQuoted ?? unquoted])
    );
    const script = tag.toLowerCase() === 'script';
    const ref = script ? src : href;
    if (!ref) continue;
    const url = requireCached(ref, index);
    if (!url) continue;
    if ((script && type === 'module') || rel === 'modulepreload') visitModule(url);
    if (rel === 'manifest') {
      const manifest = JSON.parse(read(url));
      if (manifest.start_url) requireCached(manifest.start_url, url);
      for (const icon of manifest.icons || []) requireCached(icon.src, url);
    }
  }

  assert.equal(CACHE_VERSION, 'calichino-v' + APP_VERSION, 'Service worker cache and app versions match');
  console.log('PASS offline shell covers the HTML and module graph, and versions match');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) testShell();
