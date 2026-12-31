import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import catalog from '../booking/catalog.js';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const page = await read('interior-car-detailing.html');
const total = (packageId, vehicleType, member) => catalog.price([{ packageId, vehicleType, addons: {} }], 'shop', false).total - (member ? catalog.memberDiscount : 0);

test('interior page price table matches the catalog', () => {
  for (const [name, type] of [['Sedan or coupe', 0], ['5-seat SUV', 4], ['Pickup truck', 1], ['7 to 8 seat SUV', 2], ['Van', 3]]) {
    assert.ok(page.includes(`<th scope="row">${name}</th><td>$${total(0, type)}</td><td>$${total(0, type, true)}</td><td>$${total(1, type)}</td>`), name);
  }
});

test('interior page extras match the catalog', () => {
  const extras = [['Pet hair removal', 0], ['Odour removal (ozone)', 7], ['Roof liner cleaning', 5], ['Very dirty car', 1], ['Carpet ceramic coating, helps resist salt', 11], ['Fabric seat ceramic coating', 10], ['Leather ceramic coating', 12], ['Anti-fog on inside glass', 13]];
  for (const [name, id] of extras) assert.ok(page.includes(`<span>${name}</span><strong>$${catalog.extras[id][2]}`), name);
});

test('interior page business data is valid and its price range matches the catalog', () => {
  const [service] = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
  assert.equal(Number(service.offers.lowPrice), total(0, 0));
  assert.equal(Number(service.offers.highPrice), total(0, 3));
});

test('interior page is published, in the sitemap, linked, and its files exist', async () => {
  assert.ok((await read('scripts/build.mjs')).includes("'interior-car-detailing.html'"));
  assert.ok((await read('sitemap.xml')).includes('<loc>https://noble-detailing.ca/interior-car-detailing</loc>'));
  for (const name of ['index.html', 'services.html', 'car-detailing-cost-ottawa.html']) assert.ok((await read(name)).includes('href="interior-car-detailing.html"'), name);
  for (const [, file] of page.matchAll(/(?:src|href)="((?:assets|css|js)\/[^"]+|[a-z-]+\.html)/g)) await access(new URL(`../${file}`, import.meta.url));
});
