import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import catalog from '../booking/catalog.js';

const guide = await readFile(new URL('../car-detailing-cost-ottawa.html', import.meta.url), 'utf8');
const services = await readFile(new URL('../services.html', import.meta.url), 'utf8');
const money = cents => `$${(cents / 100).toFixed(2)}`;
const total = (packageId, vehicleType, addons = {}) => catalog.price([{ packageId, vehicleType, addons }], 'shop', false).total;

test('cost guide shows the same price table as the services page', () => {
  const table = html => html.match(/<div class="svc-table" tabindex[\s\S]*?<\/table>/)[0];
  assert.equal(table(guide), table(services));
});

test('cost guide totals with HST match the catalog', () => {
  const examples = [['Sedan, interior detail', total(0, 0)], ['Pickup truck, full detail', total(2, 1)], ['7-seat SUV, interior detail and pet hair', total(0, 2, { 0: 1 })], ['5-seat SUV, ceramic coating', total(3, 4)]];
  for (const [name, amount] of examples) assert.ok(guide.includes(`<span>${name}</span><strong>${money(catalog.withTaxCents(amount))}</strong>`), name);
});

test('cost guide prices in the text match the catalog', () => {
  const { packages, extras } = catalog;
  assert.ok(guide.includes(`those are $${packages[0][2]} and $${packages[2][2]}`));
  assert.ok(guide.includes(`<td>$${packages[3][2]}</td></tr>`));
  assert.ok(guide.includes(`Pet hair.</strong> $${extras[0][2]} `));
  assert.ok(guide.includes(`very dirty car.</strong> $${extras[1][2]} `));
  assert.ok(guide.includes(`odour treatment is $${extras[7][2]}`));
  assert.ok(guide.includes(`Cleaning it is $${extras[5][2]}`));
  assert.ok(guide.includes(`mobile fee is $${catalog.mobileFee}`));
  assert.ok(guide.includes(`takes $${catalog.memberDiscount} off`));
  assert.ok(guide.includes(`saves you $${packages[2][2] - packages[0][2]} over`));
  assert.ok(guide.includes(`only $${packages[2][2] - packages[1][2]} more`));
});
