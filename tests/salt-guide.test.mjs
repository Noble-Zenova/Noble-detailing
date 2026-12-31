import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import catalog from '../booking/catalog.js';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const page = await read('remove-salt-stains-car-carpet.html');
const total = vehicleType => catalog.price([{ packageId: 0, vehicleType, addons: {} }], 'shop', false).total;

test('salt guide prices match the catalog', () => {
  assert.equal(total(0), total(4));
  assert.equal(total(2), total(3));
  assert.ok(page.includes(`<strong>$${total(0)}</strong> for a sedan, coupe or 5-seat SUV, <strong>$${total(1)}</strong> for a pickup truck and <strong>$${total(3)}</strong> for a van`));
});

test('salt guide is published, in the sitemap, linked, and has valid data', async () => {
  const address = 'https://noble-detailing.ca/remove-salt-stains-car-carpet';
  assert.ok((await read('scripts/build.mjs')).includes("'remove-salt-stains-car-carpet.html'"));
  assert.ok((await read('sitemap.xml')).includes(`<loc>${address}</loc>`));
  assert.ok(page.includes(`<link rel="canonical" href="${address}" />`));
  JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  for (const name of ['index.html', 'services.html', 'interior-car-detailing.html', 'car-detailing-cost-ottawa.html']) assert.ok((await read(name)).includes('href="remove-salt-stains-car-carpet.html"'), name);
});
