import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import handler from '../netlify/functions/api.mjs';
import { runReminders, dueReminder } from '../netlify/functions/reminders.mjs';
import { sweepHolds, sweepMemberships } from '../netlify/functions/lib/core.mjs';
import { catalog, dateNow, torontoEpoch } from '../netlify/functions/lib/rules.mjs';

const addDays = (date, days) => {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
// The next date at least `min` days away that is a weekday (so its 9:30 slot is never a priority slot).
const weekday = min => {
  for (let days = min; ; days++) {
    const date = addDays(dateNow(), days);
    if (![0, 6].includes(new Date(date + 'T12:00:00Z').getUTCDay())) return date;
  }
};

// Simulated Netlify Blobs, Stripe and Resend. Each test gets fresh state.
function setup() {
  const objects = new Map(), messages = [], stripeCalls = [], sessions = new Map();
  let version = 0, cookie = '';
  const state = { mailDown: false };
  globalThis.netlifyBlobsContext = Buffer.from(JSON.stringify({ siteID: 'test-site', token: 'test-token', edgeURL: 'https://blobs.test', uncachedEdgeURL: 'https://blobs.test' })).toString('base64');
  Object.assign(process.env, { CONTEXT: 'test', ROYAL_CLUB_ENABLED: 'true', BOOKING_PAYMENTS_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'whsec_test', RESEND_API_KEY: 're_fake', BOOKING_FROM_EMAIL: 'bookings@example.com', BOOKING_OWNER_EMAIL: 'owner@example.com', SITE_ORIGIN: 'https://noble.test' });
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url), method = (options.method || 'GET').toUpperCase();
    if (parsed.hostname === 'blobs.test') {
      const key = decodeURIComponent(parsed.pathname), current = objects.get(key), headers = new Headers(options.headers);
      if (method === 'GET' && key.split('/').length === 3) {
        const blobs = [...objects.keys()].filter(name => name.startsWith(key + '/')).map(name => ({ key: name.slice(key.length + 1), etag: objects.get(name).etag }));
        return Response.json({ blobs, directories: [] });
      }
      if (method === 'GET') return current ? new Response(current.body, { headers: { etag: current.etag } }) : new Response(null, { status: 404 });
      if (method === 'DELETE') { objects.delete(key); return new Response(null, { status: 204 }); }
      if ((headers.has('if-match') && headers.get('if-match') !== current?.etag) || (headers.get('if-none-match') === '*' && current)) return new Response(null, { status: 412 });
      const etag = String(++version);
      objects.set(key, { body: options.body, etag });
      return new Response(null, { headers: { etag } });
    }
    if (parsed.hostname === 'api.stripe.com') {
      const body = method === 'POST' ? Object.fromEntries(new URLSearchParams(options.body)) : {};
      stripeCalls.push({ method, path: parsed.pathname, body });
      if (method === 'POST' && parsed.pathname === '/v1/checkout/sessions') {
        const session = { id: 'cs_test_' + (sessions.size + 1), object: 'checkout.session', url: 'https://checkout.stripe.test/' + (sessions.size + 1), status: 'open', mode: body.mode, metadata: Object.fromEntries(Object.entries(body).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v])), customer: body.customer || null, customer_email: body.customer_email || null };
        sessions.set(session.id, session);
        return Response.json(session);
      }
      if (method === 'POST' && parsed.pathname.endsWith('/expire')) return Response.json(Object.assign(sessions.get(parsed.pathname.split('/').at(-2)), { status: 'expired' }));
      if (method === 'POST' && parsed.pathname.startsWith('/v1/customers/')) return Response.json({ id: 'cus_member' });
      if (parsed.pathname.startsWith('/v1/subscriptions/')) return Response.json({ id: 'sub_member', status: 'active', customer: 'cus_member', items: { data: [] } });
      if (parsed.pathname === '/v1/subscriptions') return Response.json({ data: [{ id: 'sub_member', items: { data: [{ price: { unit_amount: 1695, currency: 'cad', recurring: { interval: 'year' } } }] } }] });
      if (parsed.pathname.startsWith('/v1/checkout/sessions/')) return Response.json(sessions.get(parsed.pathname.split('/').pop()));
      if (method === 'POST' && parsed.pathname === '/v1/customers') return Response.json({ id: 'cus_test' });
      if (method === 'POST' && parsed.pathname === '/v1/refunds') return Response.json({ id: 're_test', status: 'succeeded' });
      if (parsed.pathname === '/v1/customers') return Response.json({ data: [...sessions.values()].some(s => s.subscription && s.customer_email === parsed.searchParams.get('email')) ? [{ id: 'cus_member' }] : [] });
    }
    if (parsed.hostname === 'api.resend.com') {
      if (state.mailDown) return Response.json({}, { status: 500 });
      messages.push(JSON.parse(options.body));
      return Response.json({ id: 'mail-' + messages.length });
    }
    throw new Error('Unexpected network call: ' + url);
  };
  const call = async (path, body, ip = '10.0.0.1') => {
    const response = await handler(new Request('https://noble.test/api' + path, { method: body ? 'POST' : 'GET', headers: { origin: 'https://noble.test', 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined }), { ip });
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, body: await response.json() };
  };
  // Simulate the customer finishing Stripe Checkout.
  const complete = (id, patch) => Object.assign(sessions.get(id), { status: 'complete' }, patch);
  const webhook = async event => {
    const raw = JSON.stringify(event), t = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', 'whsec_test').update(`${t}.${raw}`).digest('hex');
    const response = await handler(new Request('https://noble.test/api/stripe-webhook', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${signature}`, 'content-type': 'application/json' }, body: raw }), { ip: '3.3.3.3' });
    return response.status;
  };
  const booked = async (date, slotId) => (await call('/availability', { month: date.slice(0, 7), vehicles: [{}] }, '10.0.0.9')).body.dates[date].some(slot => slot.id === slotId);
  return { messages, stripeCalls, sessions, call, complete, webhook, booked, objects, state };
}
const request = (date, slotId, patch = {}) => ({
  vehicles: [{ packageId: 0, vehicleType: 0, model: 'Honda Civic', addons: {} }],
  location: 'shop', date, slotId,
  contact: { fullName: 'Pat Customer', phone: '6135550123', email: 'pat@example.com' },
  cancellationAccepted: true, idempotencyKey: 'key-' + Math.random().toString(36).slice(2), ...patch,
});
const saved = { ...process.env };
test.afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
});

test('member pricing waives the mobile fee and the rim and tire cleanup add-on exists', () => {
  const car = { packageId: 0, vehicleType: 0, addons: { 14: 1 } };
  assert.equal(catalog.extras[14][0], 'Rim & tire cleanup');
  assert.equal(catalog.price([car], 'mobile', false).total, 189 + 50 + 39);
  assert.equal(catalog.price([car], 'mobile', true).total, 159 + 50);
});

test('evening and weekend times beyond 14 days are reserved for members', async () => {
  const { call } = setup();
  const far = weekday(20), farEvening = catalog.slots(far).find(slot => slot.time === '180000');
  const dates = (await call('/availability', { month: far.slice(0, 7), vehicles: [{}] })).body.dates;
  assert.ok(!dates[far].some(slot => slot.id === farEvening.id));
  assert.ok(dates[far].some(slot => slot.time === '093000'));
  const result = await call('/bookings', request(far, farEvening.id, { paymentMethod: 'card' }));
  assert.equal(result.status, 400);
  assert.match(result.body.error, /reserved for Royal Club members/);
});

test('mobile bookings only see, take and move to dates in the mobile season', async () => {
  const { call, complete } = setup();
  const first = catalog.nextMobileDate(weekday(3)), year = first.slice(0, 4);
  const months = async (month, patch) => Object.keys((await call('/availability', { month, vehicles: [{}], ...patch })).body.dates);
  // The next season edge that can be booked: April 15 opening or November 20 closing.
  const edge = first.endsWith('-04-15') ? [year + '-04', '04-15', '04-14'] : [year + '-11', '11-20', '11-21'];
  const mobile = await months(edge[0], { location: 'mobile' }), shop = await months(edge[0], { location: 'shop' });
  assert.ok(mobile.includes(year + '-' + edge[1]) && !mobile.includes(year + '-' + edge[2]));
  assert.ok(shop.includes(year + '-' + edge[2]));

  let date = first;
  while ([0, 6].includes(new Date(date + 'T12:00:00Z').getUTCDay())) date = addDays(date, 1);
  const made = await call('/bookings', request(date, catalog.slots(date)[0].id, { location: 'mobile', address: { street: '1 Main St', city: 'Ottawa', postal: 'K2V 0A1' }, paymentMethod: 'card' }));
  assert.equal(made.status, 200);
  complete('cs_test_1', { setup_intent: 'seti_test' });
  const token = (await call('/bookings/confirm', { checkoutId: 'cs_test_1' })).body.manageUrl.split('manage=')[1];
  const winter = weekday(3).slice(5) > '11-20' || weekday(3).slice(5) < '04-15' ? weekday(3) : year + '-12-15';
  const moved = await call('/manage/reschedule', { token, date: winter, slotId: catalog.slots(winter)[0].id });
  assert.equal(moved.status, 400);
  assert.match(moved.body.error, /April 15 to November 20/);
  // The location comes from the booking itself, not from what the browser sends.
  assert.ok(!(await months(winter.slice(0, 7), { manageToken: token, location: 'shop' })).includes(winter));
});

test('pay now: slot is held during checkout, confirmed and emailed only after payment', async () => {
  const { call, complete, messages, stripeCalls, booked } = setup();
  const date = weekday(3), slot = catalog.slots(date)[0];
  const missing = await call('/bookings', request(date, slot.id));
  assert.match(missing.body.error, /pay now or save a card/);
  const input = request(date, slot.id, { paymentMethod: 'pay', vehicles: [{ packageId: 0, vehicleType: 0, model: 'Civic', addons: {} }, { packageId: 0, vehicleType: 0, model: 'Corolla', addons: {} }] });
  const started = await call('/bookings', input);
  assert.equal(started.status, 200);
  assert.match(started.body.checkoutUrl, /^https:\/\/checkout\.stripe\.test/);
  const checkout = stripeCalls.find(c => c.path === '/v1/checkout/sessions').body;
  const total = catalog.price(input.vehicles, 'shop', false).total;
  assert.equal(checkout.mode, 'payment');
  assert.equal(checkout['line_items[0][price_data][unit_amount]'], String(catalog.withTaxCents(total)));
  assert.equal(checkout.success_url, 'https://noble.test/booking?checkout={CHECKOUT_SESSION_ID}');
  assert.equal(messages.length, 0);
  assert.ok(!(await booked(date, slot.id)), 'both car places are held while paying');
  // Retrying returns the same open checkout instead of a second one.
  assert.equal((await call('/bookings', input)).body.checkoutUrl, started.body.checkoutUrl);
  assert.equal((await call('/bookings/confirm', { checkoutId: 'cs_test_1' })).status, 402);
  complete('cs_test_1', { payment_status: 'paid', amount_total: catalog.withTaxCents(total), currency: 'cad', payment_intent: 'pi_test' });
  const done = await call('/bookings/confirm', { checkoutId: 'cs_test_1' });
  assert.equal(done.status, 200);
  assert.equal(done.body.status, 'confirmed');
  assert.equal(done.body.paymentStatus, 'paid');
  assert.match(done.body.manageUrl, /^https:\/\/noble\.test\/booking\?manage=[a-f0-9]{48}$/);
  assert.equal(messages.length, 2);
  assert.match(messages[1].text, /Paid online: CAD \$/);
  assert.match(messages[1].text, /reschedule or cancel\? Use this link/);
  await call('/bookings/confirm', { checkoutId: 'cs_test_1' });
  assert.equal(messages.length, 2, 'confirming twice does not email twice');
});

test('card on file via webhook, then reschedule and cancel with the emailed link', async () => {
  const { call, complete, webhook, messages, stripeCalls, booked } = setup();
  const date = weekday(4), [first, second] = catalog.slots(date);
  const boat = await call('/bookings', request(date, first.id, { paymentMethod: 'pay', vehicles: [{ packageId: 3, vehicleType: 5, model: 'Sea Ray', addons: {} }] }));
  assert.match(boat.body.error, /card on file/);
  const started = await call('/bookings', request(date, first.id, { paymentMethod: 'card' }));
  const checkout = stripeCalls.find(c => c.path === '/v1/checkout/sessions').body;
  assert.equal(checkout.mode, 'setup');
  assert.equal(checkout.customer, 'cus_test');
  assert.equal(checkout.currency, 'cad');
  assert.ok(started.body.checkoutUrl);
  complete('cs_test_1', { setup_intent: 'seti_test' });
  const session = await call('/bookings/confirm', { checkoutId: 'cs_test_1' }); // the customer returns from Stripe
  assert.equal(session.body.payment, 'card');
  // Stripe also notifies the webhook; it must not confirm or email twice.
  assert.equal(await webhook({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_1', object: 'checkout.session', status: 'complete', mode: 'setup', setup_intent: 'seti_test', metadata: { request: checkout['metadata[request]'] } } } }), 200);
  assert.equal(messages.length, 2, 'webhook after return does not duplicate emails');
  assert.match(messages[1].text, /Card on file/);
  // Forged webhooks are refused.
  const forged = await handler(new Request('https://noble.test/api/stripe-webhook', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=00' }, body: '{}' }), { ip: '4.4.4.4' });
  assert.equal(forged.status, 400);

  const token = session.body.manageUrl.split('manage=')[1];
  const view = await call('/manage', { token });
  assert.equal(view.body.canChange, true);
  assert.equal(view.body.slot.id, first.id);
  assert.equal((await call('/manage', { token: 'f'.repeat(48) })).status, 404);
  const moved = await call('/manage/reschedule', { token, date, slotId: second.id });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.slot.id, second.id);
  assert.ok(await booked(date, first.id), 'old time is released');
  assert.match(messages.at(-1).subject, /rescheduled/);
  const cancelled = await call('/manage/cancel', { token });
  assert.equal(cancelled.body.status, 'cancelled');
  assert.ok(await booked(date, second.id), 'cancelled time is released');
  assert.ok(!stripeCalls.some(c => c.path === '/v1/refunds'), 'nothing to refund for a saved card');
  assert.match(messages.at(-1).subject, /cancelled/);
  assert.equal((await call('/manage/cancel', { token })).status, 409);
});

test('cancelling a paid booking refunds it; changes close 24 hours before', async () => {
  const { call, complete, stripeCalls } = setup();
  const date = weekday(3), slot = catalog.slots(date)[0];
  const input = request(date, slot.id, { paymentMethod: 'pay' });
  await call('/bookings', input);
  const amount = catalog.withTaxCents(catalog.price(input.vehicles, 'shop', false).total);
  complete('cs_test_1', { payment_status: 'paid', amount_total: amount, currency: 'cad', payment_intent: 'pi_paid' });
  const token = (await call('/bookings/confirm', { checkoutId: 'cs_test_1' })).body.manageUrl.split('manage=')[1];
  await call('/manage/cancel', { token });
  const refund = stripeCalls.find(c => c.path === '/v1/refunds');
  assert.equal(refund.body.payment_intent, 'pi_paid');

  const soon = dateNow(), late = catalog.slots(soon).at(-1);
  if (Date.now() < torontoEpoch(soon, late.time) - 3600000) {
    const lastMinute = request(soon, late.id, { paymentMethod: 'card' });
    await call('/bookings', lastMinute);
    complete('cs_test_2', { setup_intent: 'seti_2' });
    const receipt = (await call('/bookings/confirm', { checkoutId: 'cs_test_2' })).body;
    assert.equal(receipt.manageUrl, undefined, 'no online change link inside 24 hours');
  }
});

test('abandoned checkouts release their time slot', async () => {
  const { call, sessions, booked } = setup();
  const date = weekday(5), slot = catalog.slots(date)[1];
  await call('/bookings', request(date, slot.id, { paymentMethod: 'pay', vehicles: [{ packageId: 0, vehicleType: 0, model: 'A', addons: {} }, { packageId: 0, vehicleType: 0, model: 'B', addons: {} }] }));
  assert.ok(!(await booked(date, slot.id)));
  await sweepHolds(Date.now());
  assert.ok(!(await booked(date, slot.id)), 'recent holds are kept');
  sessions.get('cs_test_1').status = 'expired';
  await sweepHolds(Date.now() + 40 * 60000);
  assert.ok(await booked(date, slot.id), 'expired hold is released');
});

test('reminders go out the day before (with reschedule link) and on the morning', async () => {
  const { call, complete, messages } = setup();
  const date = addDays(dateNow(), 1), slot = catalog.slots(date)[0];
  await call('/bookings', request(date, slot.id, { paymentMethod: 'card' }));
  complete('cs_test_1', { setup_intent: 'seti_test' });
  await call('/bookings/confirm', { checkoutId: 'cs_test_1' });
  const start = torontoEpoch(date, slot.time);
  assert.equal(await runReminders(start - 30 * 3600000), 0, 'too early');
  assert.equal(await runReminders(start - 25 * 3600000), 1);
  assert.match(messages.at(-1).subject, /Reminder: your Noble detail tomorrow/);
  assert.match(messages.at(-1).text, /manage=/);
  assert.equal(await runReminders(start - 24.5 * 3600000), 0, 'sent only once');

  const today = dateNow();
  const record = { kind: 'booking', status: 'confirmed', data: { date: today, slot: { time: '180000' } }, reminders: { day: 'x' } };
  assert.equal(dueReminder(record, torontoEpoch(today, '060000')), null, 'not before 7 AM');
  assert.equal(dueReminder(record, torontoEpoch(today, '080000')), 'morning');
  assert.equal(dueReminder({ ...record, status: 'cancelled' }, torontoEpoch(today, '080000')), null);
});

const person = { fullName: 'Mia Member', phone: '6135550188', email: 'Mia@Example.com' };
const paidClub = { payment_status: 'paid', amount_total: 1695, currency: 'cad', subscription: 'sub_member', customer: 'cus_member' };

test('join the Royal Club without booking: checkout, activation, emails, then member prices', async () => {
  const { call, complete, messages, stripeCalls, webhook, sessions } = setup();
  assert.equal((await call('/membership/join', { ...person, phone: '12' })).status, 400);
  assert.equal((await call('/membership/join', { ...person, email: 'nope' })).status, 400);
  const started = await call('/membership/join', person);
  assert.equal(started.status, 200);
  const checkout = stripeCalls.find(c => c.path === '/v1/checkout/sessions').body;
  assert.equal(checkout.mode, 'subscription');
  assert.equal(checkout.customer_email, 'mia@example.com');
  assert.equal(checkout['line_items[0][price_data][unit_amount]'], '1695');
  assert.equal(checkout['line_items[0][price_data][recurring][interval]'], 'year');
  assert.equal(checkout['adaptive_pricing[enabled]'], 'false');
  assert.equal(checkout.success_url, 'https://noble.test/royal-club?checkout={CHECKOUT_SESSION_ID}');
  // Nothing is granted or sent before the payment.
  assert.equal((await call('/membership/confirm', { checkoutId: 'cs_test_1' })).status, 402);
  assert.equal((await call('/session')).body.membershipActive, false);
  assert.equal((await call('/session')).body.signedIn, false);
  assert.equal(messages.length, 0);

  complete('cs_test_1', paidClub);
  assert.deepEqual((await call('/membership/confirm', { checkoutId: 'cs_test_1' })).body, { active: true, email: 'mia@example.com' });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].to[0], 'mia@example.com');
  assert.match(messages[0].text, /officially a Royal Club member/);
  assert.equal(messages[1].to[0], 'owner@example.com');
  assert.match(messages[1].subject, /New Royal Club member · Mia Member/);
  assert.match(messages[1].text, /6135550188/);
  assert.deepEqual(stripeCalls.find(c => c.path === '/v1/customers/cus_member').body, { name: 'Mia Member', phone: '6135550188' });
  // The return page, webhook and hourly job can all run; only one set of emails goes out.
  assert.equal(await webhook({ type: 'checkout.session.completed', data: { object: sessions.get('cs_test_1') } }), 200);
  await call('/membership/confirm', { checkoutId: 'cs_test_1' });
  await sweepMemberships();
  assert.equal(messages.length, 2);

  // Member prices apply on the next booking.
  assert.deepEqual((await call('/session')).body, { royalClubEnabled: true, paymentsEnabled: true, signedIn: true, membershipActive: true });
  process.env.BOOKING_PAYMENTS_ENABLED = 'false';
  const date = weekday(6);
  const booking = await call('/bookings', request(date, catalog.slots(date)[0].id, { contact: person }));
  assert.equal(booking.body.membershipActive, true);
  assert.equal(booking.body.total, 159);
  // Joining twice is refused.
  const again = await call('/membership/join', person);
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already has an active/);
});

test('a second join attempt closes the first checkout, so nobody pays twice', async () => {
  const { call, sessions } = setup();
  await call('/membership/join', person);
  await call('/membership/join', person);
  assert.deepEqual([...sessions.values()].map(s => s.status), ['expired', 'open']);
});

test('a paid membership still activates when the tab is closed or email is down', async () => {
  const { call, complete, messages, webhook, sessions, state } = setup();
  await call('/membership/join', person);
  complete('cs_test_1', paidClub);
  state.mailDown = true;
  assert.equal((await call('/membership/confirm', { checkoutId: 'cs_test_1' })).status, 200, 'an email problem never looks like a failed payment');
  assert.equal((await call('/session')).body.membershipActive, true);
  assert.equal(await webhook({ type: 'checkout.session.completed', data: { object: sessions.get('cs_test_1') } }), 503, 'Stripe is told to retry');
  state.mailDown = false;
  await sweepMemberships();
  assert.equal(messages.length, 2);
  await sweepMemberships();
  assert.equal(messages.length, 2);
});

test('booking payments and wrong amounts can never activate a membership', async () => {
  const { call, complete, messages } = setup();
  const date = weekday(3);
  await call('/bookings', request(date, catalog.slots(date)[0].id, { paymentMethod: 'pay' }));
  complete('cs_test_1', paidClub);
  assert.equal((await call('/membership/confirm', { checkoutId: 'cs_test_1' })).status, 400);
  await call('/membership/join', person);
  complete('cs_test_2', { ...paidClub, amount_total: 100 });
  await call('/membership/confirm', { checkoutId: 'cs_test_2' });
  assert.equal(messages.length, 0);
});
