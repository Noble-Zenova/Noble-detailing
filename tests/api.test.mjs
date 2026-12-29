import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../netlify/functions/api.mjs';
import { catalog } from '../netlify/functions/lib/rules.mjs';

test('API verifies payments, enforces capacity, retries email safely, and delivers quotes', async () => {
  const originalFetch = globalThis.fetch, originalContext = globalThis.netlifyBlobsContext;
  const savedEnv = { ...process.env };
  const objects = new Map(), messages = [], checkouts = [], portals = [];
  let version = 0, cancelAtPeriodEnd = false, paymentComplete = false, rejectNextOwnerEmail = false;
  globalThis.netlifyBlobsContext = Buffer.from(JSON.stringify({ siteID: 'test-site', token: 'test-token', edgeURL: 'https://blobs.test', uncachedEdgeURL: 'https://blobs.test' })).toString('base64');
  Object.assign(process.env, { CONTEXT: 'test', ROYAL_CLUB_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_fake', RESEND_API_KEY: 're_fake', BOOKING_FROM_EMAIL: 'bookings@example.com', BOOKING_OWNER_EMAIL: 'owner@example.com', SITE_ORIGIN: 'https://noble.test' });
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url), method = (options.method || 'GET').toUpperCase();
    if (parsed.hostname === 'blobs.test') {
      const key = parsed.pathname, current = objects.get(key), headers = new Headers(options.headers);
      if (method === 'DELETE') { objects.delete(key); return new Response(null, { status: 204 }); }
      if (method === 'GET') return current ? new Response(current.body, { headers: { etag: current.etag } }) : new Response(null, { status: 404 });
      if ((headers.has('if-match') && headers.get('if-match') !== current?.etag) || (headers.get('if-none-match') === '*' && current)) return new Response(null, { status: 412 });
      const etag = String(++version);
      objects.set(key, { body: options.body, etag });
      return new Response(null, { headers: { etag } });
    }
    if (parsed.hostname === 'api.stripe.com') {
      if (method === 'POST' && parsed.pathname === '/v1/billing_portal/sessions') {
        portals.push(new URLSearchParams(options.body));
        return Response.json({ url: 'https://billing.stripe.com/p/session/test' });
      }
      if (method === 'POST' && parsed.pathname === '/v1/subscriptions/sub_test') {
        const cancel = new URLSearchParams(options.body).get('cancel_at_period_end') === 'true';
        cancelAtPeriodEnd = cancel;
        return Response.json({ id: 'sub_test', status: 'active', customer: 'cus_test', cancel_at_period_end: cancel, items: { data: [{ current_period_end: 1800000000 }] } });
      }
      if (method === 'POST') {
        checkouts.push(new URLSearchParams(options.body));
        return Response.json({ id: 'cs_test_checkout', url: 'https://checkout.stripe.com/test' });
      }
      if (parsed.pathname.includes('/checkout/sessions/')) return Response.json({ status: paymentComplete ? 'complete' : 'open', payment_status: paymentComplete ? 'paid' : 'unpaid', amount_total: 1695, currency: 'cad', customer_email: 'test@example.com', subscription: 'sub_test' });
      if (parsed.pathname.includes('/subscriptions/')) return Response.json({ id: 'sub_test', status: 'active', customer: 'cus_test', cancel_at_period_end: cancelAtPeriodEnd, items: { data: [{ current_period_end: 1800000000 }] } });
      if (parsed.pathname === '/v1/customers') return Response.json({ data: paymentComplete && parsed.searchParams.get('email') === 'test@example.com' ? [{ id: 'cus_test' }] : [] });
      if (parsed.pathname === '/v1/subscriptions') return Response.json({ data: [{ id: 'sub_test', items: { data: [{ price: { unit_amount: 1695, currency: 'cad', recurring: { interval: 'year' } } }] } }] });
    }
    if (parsed.hostname === 'api.resend.com') {
      const body = JSON.parse(options.body);
      if (rejectNextOwnerEmail && body.to[0] === 'owner@example.com') { rejectNextOwnerEmail = false; return Response.json({ error: 'temporary failure' }, { status: 500 }); }
      messages.push(body);
      return Response.json({ id: 'mail-' + messages.length });
    }
    throw new Error('Unexpected network call: ' + url);
  };
  try {
    let cookie = '';
    const call = async (path, body) => {
      const response = await handler(new Request('https://noble.test/api' + path, { method: body ? 'POST' : 'GET', headers: { origin: 'https://noble.test', 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined }), { ip: '127.0.0.1' });
      if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return { status: response.status, body: await response.json() };
    };
    // Joining requires a verified sign-in, so the payment is tied to that email.
    assert.equal((await call('/membership/checkout', { email: 'test@example.com' })).status, 401);
    const signIn = async () => {
      assert.equal((await call('/session/code', { email: 'test@example.com' })).status, 200);
      const code = messages.at(-1).text.match(/code is (\d{6})/)[1];
      return call('/session/verify', { email: 'test@example.com', code });
    };
    assert.deepEqual((await signIn()).body, { signedIn: true, membershipActive: false });
    messages.length = 0;
    assert.equal((await call('/membership/checkout', { email: 'test@example.com' })).status, 200);
    assert.equal(checkouts[0].get('customer_email'), 'test@example.com');
    assert.equal(checkouts[0].get('line_items[0][price_data][unit_amount]'), '1695');
    assert.equal(checkouts[0].get('line_items[0][price_data][recurring][interval]'), 'year');
    assert.deepEqual((await call('/session')).body, { royalClubEnabled: true, paymentsEnabled: false, signedIn: true, membershipActive: false });
    const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const input = { vehicles: [{ packageId: 2, vehicleType: 0, model: 'Toyota Camry', addons: {} }], location: 'shop', date, slotId: catalog.slots(date)[0].id, contact: { fullName: 'Customer', phone: '6135550123', email: 'test@example.com' }, cancellationAccepted: true, membershipActive: true, idempotencyKey: 'first-booking-12345' };
    const first = await call('/bookings', input);
    assert.equal(first.status, 200);
    assert.equal(first.body.membershipActive, false);
    assert.equal(first.body.total, 239);
    assert.equal(messages[0].to[0], 'owner@example.com');
    const availability = vehicles => call('/availability', { month: date.slice(0, 7), vehicles });
    const hasSlot = (result, slotId = input.slotId) => result.body.dates[date].some(slot => slot.id === slotId);
    const nextSlotId = catalog.slots(date)[1].id;
    assert.ok(hasSlot(await availability(input.vehicles)));
    assert.ok(!hasSlot(await availability([...input.vehicles, ...input.vehicles])));
    assert.ok(hasSlot(await availability([...input.vehicles, ...input.vehicles]), nextSlotId));
    paymentComplete = true;
    assert.equal((await call('/session')).body.membershipActive, true);
    const member = await call('/bookings', { ...input, idempotencyKey: 'second-booking-12345' });
    assert.equal(member.body.total, 239);
    assert.equal(member.body.membershipActive, true);
    // Paid in another tab or device: a fresh sign-in still finds the membership in Stripe.
    for (const key of objects.keys()) if (key.includes('members')) objects.delete(key);
    cookie = '';
    assert.deepEqual((await signIn()).body, { signedIn: true, membershipActive: true });
    messages.pop(); // drop the sign-in code email
    // My account: membership status and Stripe's own page to update the card or cancel renewal.
    assert.deepEqual((await call('/account', {})).body, { email: 'test@example.com', membership: { active: true, periodEnd: 1800000000000, renews: true } });
    const portal = await call('/account/portal', {});
    assert.equal(portal.body.portalUrl, 'https://billing.stripe.com/p/session/test');
    assert.equal(portals[0].get('customer'), 'cus_test');
    assert.equal(portals[0].get('return_url'), 'https://noble.test/booking?account=1');
    // Cancelling stops renewal but keeps member prices until the paid year ends; it can be undone.
    const cancelled = await call('/account/cancel', {});
    assert.deepEqual(cancelled.body.membership, { active: true, periodEnd: 1800000000000, renews: false });
    assert.match(messages.at(-2).subject, /membership is cancelled/);
    assert.equal(messages.at(-2).to[0], 'test@example.com');
    assert.match(messages.at(-2).text, /will not renew/);
    assert.match(messages.at(-1).subject, /Royal Club cancelled/);
    assert.equal((await call('/session')).body.membershipActive, true);
    assert.equal((await call('/account', {})).body.membership.renews, false);
    assert.equal((await call('/account/resume', {})).body.membership.renews, true);
    assert.match(messages.at(-2).subject, /will renew/);
    messages.splice(-4); // the cancel and resume emails
    const signedInCookie = cookie;
    assert.deepEqual((await call('/session/logout', {})).body, { signedIn: false });
    assert.equal(cookie, 'noble_session=');
    cookie = signedInCookie; // the old cookie no longer works after log out
    assert.equal((await call('/session')).body.signedIn, false);
    assert.equal((await call('/account', {})).status, 401);
    assert.equal((await call('/account/portal', {})).status, 401);
    assert.equal((await call('/account/cancel', {})).status, 401);
    cookie = '';
    assert.deepEqual((await signIn()).body, { signedIn: true, membershipActive: true });
    messages.pop();
    rejectNextOwnerEmail = true;
    const thirdPayload = { ...input, vehicles: [...input.vehicles, ...input.vehicles], slotId: nextSlotId, idempotencyKey: 'third-booking-12345' };
    assert.equal((await call('/bookings', thirdPayload)).status, 503);
    assert.equal((await call('/bookings', thirdPayload)).status, 200);
    assert.equal((await call('/bookings', thirdPayload)).status, 200);
    // Each booking emails the owner and then the customer.
    assert.equal(messages.length, 6);
    assert.equal(messages[1].to[0], input.contact.email);
    assert.match(messages[1].subject, /Booking confirmed/);
    assert.equal((await call('/bookings', { ...input, idempotencyKey: 'fourth-booking-12345' })).status, 409);
    const remaining = await availability(input.vehicles);
    assert.ok(!hasSlot(remaining));
    assert.ok(!hasSlot(remaining, nextSlotId));
    delete process.env.ROYAL_CLUB_ENABLED;
    delete process.env.STRIPE_SECRET_KEY;
    assert.deepEqual((await call('/session')).body, { royalClubEnabled: false, paymentsEnabled: false, signedIn: false, membershipActive: false });
    assert.equal((await call('/membership/checkout', { email: 'test@example.com' })).status, 503);
    const guest = await call('/bookings', { ...input, slotId: catalog.slots(date)[2].id, idempotencyKey: 'guest-booking-no-payment' });
    assert.equal(guest.status, 200);
    assert.equal(guest.body.total, 239);
    assert.equal(guest.body.membershipActive, false);
    assert.match(messages.at(-2).subject, /New booking/);
    assert.equal(messages.at(-2).reply_to, input.contact.email);
    assert.equal(messages.at(-1).to[0], input.contact.email);
    assert.match(messages.at(-1).subject, /Booking confirmed/);
    const q = await call('/quotes', { ...input.contact, vehicleType: 'Sedan', year: '2020', make: 'Toyota', model: 'Camry', colour: 'Black', condition: 'Swirls', location: 'mobile', address: '123 Main Street, Ottawa', date: catalog.nextMobileDate(date), time: '15:00', notes: 'Call first', idempotencyKey: 'quote-request-12345' });
    assert.equal(q.status, 200);
    assert.match(messages.at(-1).text, /Paint concerns: Swirls/);
    assert.match(messages.at(-1).text, /Notes: Call first/);
    assert.match(messages.at(-1).subject, /Paint correction quote/);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.netlifyBlobsContext = originalContext;
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
  }
});
