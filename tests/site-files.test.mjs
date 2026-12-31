import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')]);
const pages = (await readdir(root)).filter(name => name.endsWith('.html'));
const read = name => readFile(path.join(dist, name), 'utf8');

test('every page, picture, style and icon that a page uses is published', async () => {
  for (const page of pages) {
    const html = await read(page);
    for (const [, url] of html.matchAll(/\b(?:href|src|poster)="([^"]+)"/g)) {
      if (/^(https?:|tel:|mailto:|sms:|data:|#)/.test(url)) continue;
      const file = url.replace(/[?#].*$/, '').replace(/^\//, '') || 'index.html';
      await assert.doesNotReject(stat(path.join(dist, file)), `${page} uses ${url}`);
    }
  }
});

test('pictures on pages are at most 150 KB, so they load fast on a phone', async () => {
  for (const page of pages) {
    const html = await read(page);
    for (const [, src] of html.matchAll(/(?:<img[^>]*? src|poster)="(?!https?:|data:)([^"]+)"/g)) {
      const { size } = await stat(path.join(dist, src));
      assert.ok(size <= 150 * 1024, `${page}: ${src} is ${Math.round(size / 1024)} KB`);
    }
  }
});

test('the picture cache rule is published', async () => {
  assert.match(await read('_headers'), /^\/assets\/\*\n {2}Cache-Control: public, max-age=604800$/m);
});

test('the not found page works at any address and stays out of Google', async () => {
  const html = await read('404.html');
  assert.match(html, /<meta name="robots" content="noindex"/);
  assert.doesNotMatch(html, /\b(?:href|src)="(?!https?:|\/|#|tel:|mailto:|data:)/);
  assert.doesNotMatch(html, /index, follow/);
  assert.doesNotMatch(await read('sitemap.xml'), /404/);
});

test('llms.txt is published, its pages exist and its facts match the site', async () => {
  const text = await read('llms.txt');
  for (const [, slug] of text.matchAll(/\(https:\/\/noble-detailing\.ca\/([^)]*)\)/g)) {
    await assert.doesNotReject(stat(path.join(dist, `${slug}.html`)), slug);
  }
  const contact = await read('contact.html');
  for (const fact of ['9:30 AM to 7:00 PM', '10:00 AM to 6:00 PM', '138 Wescar Lane, Unit 2', '613']) {
    assert.ok(text.includes(fact) && contact.includes(fact), fact);
  }
});
