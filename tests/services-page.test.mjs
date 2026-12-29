import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import catalog from '../booking/catalog.js';

const page = await readFile(new URL('../services.html', import.meta.url), 'utf8');
const home = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('services page prices match the booking catalog for every vehicle size', () => {
  const rows = [['Interior detailing', 0], ['Interior and exterior', 1], ['Full detailing (Noble Full Royal)', 2], ['Ceramic coating', 3]];
  // Column order on the page: sedan, 5-seat SUV, 7-8 seat SUV, truck, van.
  const vehicles = [0, 4, 2, 1, 3];
  for (const [name, packageId] of rows) {
    const cells = vehicles.map(vehicleType => {
      const { total } = catalog.price([{ packageId, vehicleType, addons: {} }], 'shop', false);
      return `<td>$${total}</td>`;
    }).join('');
    assert.ok(page.includes(`<th scope="row">${name}</th>${cells}`), `${name} prices differ from booking/catalog.js`);
  }
});

test('member prices and add-ons on the services page match the catalog', () => {
  for (const id of [0, 1, 2, 3]) assert.ok(page.includes(`$${catalog.packages[id][3]} with Royal Club`));
  const addons = [['Pet hair removal', 0], ['Very dirty car', 1], ['Engine shampoo', 2], ['Headlight restoration', 3], ['Scratch buff', 4], ['Roof liner cleaning', 5], ['Clay treatment and wax', 6], ['Odour removal (ozone)', 7], ['Glass rain-repellent, all windows', 8], ['Rim and tire cleanup', 14]];
  for (const [name, id] of addons) assert.ok(page.includes(`<span>${name}</span><strong>$${catalog.extras[id][2]}`), name);
});

test('business data on the home page is valid and uses catalog prices', () => {
  const data = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const prices = data.hasOfferCatalog.itemListElement.slice(0, 4).map(offer => Number(offer.price));
  assert.deepEqual(prices, [0, 1, 2, 3].map(id => catalog.packages[id][2]));
});
