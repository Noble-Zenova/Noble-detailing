import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = name => readFile(path.join(root, name), 'utf8');

for (const [file, slug] of [['about.html', 'about'], ['contact.html', 'contact']]) {
  test(`${slug} page has valid business data and links that exist`, async () => {
    const html = await read(file);
    const [, json] = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    const [page, crumbs] = JSON.parse(json)['@graph'];
    assert.equal(page.url, `https://noble-detailing.ca/${slug}`);
    assert.equal(page.about['@id'], 'https://noble-detailing.ca/#business');
    assert.equal(crumbs['@type'], 'BreadcrumbList');
    for (const [, target, id] of html.matchAll(/href="([a-z-]+\.html)#([a-z-]+)"/g)) {
      assert.ok((await read(target)).includes(`id="${id}"`), `${target}#${id}`);
    }
  });
}
