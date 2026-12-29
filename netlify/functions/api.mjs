import {
    createHmac,
    randomBytes,
    randomInt,
    timingSafeEqual,
} from "node:crypto";
import {
    booking,
    catalog,
    contact,
    dateNow,
    email,
    fail,
    pastSlot,
    quote,
    release,
    reserve,
    text,
    validDate,
    checkMobileSeason,
} from "./lib/rules.mjs";
import {
    CLUB_AMOUNT,
    PHONE,
    addToDay,
    canChange,
    changeDeadline,
    changeNote,
    confirmMembership,
    confirmPayment,
    describe,
    expireHold,
    getRecord,
    hash,
    json,
    manageUrl,
    notifyBooking,
    paymentText,
    paymentsEnabled,
    removeFromDay,
    required,
    saveRecord,
    sendMail,
    siteOrigin,
    startClubCheckout,
    store,
    stripe,
} from "./lib/core.mjs";

async function rateLimit(key, max, seconds) {
    const limits = store("limits"),
        period = Math.floor(Date.now() / (seconds * 1000));
    for (let i = 0; i < 8; i++) {
        const name = hash(key) + "-" + period;
        const current = await limits.getWithMetadata(name, { type: "json" });
        if ((current?.data?.count || 0) >= max)
            fail("Too many requests. Please try again later.", 429);
        const changed = await limits.setJSON(
            name,
            { count: (current?.data?.count || 0) + 1 },
            current ? { onlyIfMatch: current.etag } : { onlyIfNew: true },
        );
        if (changed.modified) return;
    }
    fail("Please try again in a moment.", 429);
}
async function getSession(request) {
    const token = request.headers
        .get("cookie")
        ?.match(/(?:^|;\s*)noble_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const id = token ? hash(token) : "";
    const data = id ? await store("sessions").get(id, { type: "json" }) : null;
    return data && data.expires > Date.now() ? { id, ...data } : null;
}
// Find an active Royal Club subscription paid with this email, in any tab or on any device.
async function findSubscription(address) {
    const customers = await stripe(
        "/customers?" + new URLSearchParams({ email: address, limit: "10" }),
    );
    for (const customer of customers.data || []) {
        const subs = await stripe(
            "/subscriptions?" +
                new URLSearchParams({
                    customer: customer.id,
                    status: "active",
                    limit: "10",
                }),
        );
        const club = subs.data?.find((sub) =>
            sub.items?.data?.some(
                (item) =>
                    item.price?.unit_amount === CLUB_AMOUNT &&
                    item.price?.currency === "cad" &&
                    item.price?.recurring?.interval === "year",
            ),
        );
        if (club) return club.id;
    }
    return null;
}
// The member's active Royal Club subscription from Stripe, or null.
async function memberSubscription(session) {
    if (!session?.verified || !session?.email) return null;
    const members = store("members"),
        key = hash(session.email);
    const membership = await members.get(key, { type: "json" });
    // Never trust browser flags. Recheck subscription status at booking time too.
    if (membership) {
        const sub = await stripe(
            "/subscriptions/" + encodeURIComponent(membership.subscription),
        );
        if (sub.status === "active") return sub;
    }
    // The email is verified, so a payment made under it belongs to this member
    // even if checkout finished in another tab, browser or device.
    const subscription = await findSubscription(session.email);
    if (!subscription) return null;
    await members.setJSON(key, { subscription });
    return await stripe("/subscriptions/" + encodeURIComponent(subscription));
}
async function memberActive(session) {
    return !!(await memberSubscription(session));
}
function membershipSummary(sub) {
    if (!sub) return null;
    // Newer Stripe API versions keep the billing period on the subscription item.
    const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
    return {
        active: true,
        periodEnd: end ? end * 1000 : null,
        renews: !sub.cancel_at_period_end && !sub.cancel_at,
    };
}
async function refreshCheckout(session) {
    if (!session?.checkoutId) return;
    const paid = await stripe(
        "/checkout/sessions/" + encodeURIComponent(session.checkoutId),
    );
    if (
        paid.status === "complete" &&
        paid.payment_status === "paid" &&
        paid.amount_total === CLUB_AMOUNT &&
        paid.currency === "cad" &&
        paid.customer_email?.toLowerCase() === session.email &&
        paid.subscription
    ) {
        await store("members").setJSON(hash(session.email), {
            subscription: paid.subscription,
        });
        session.verified = true;
        const { id, ...data } = session;
        await store("sessions").setJSON(id, data);
        await welcomeMember(paid);
    }
}
// Welcome email and owner notification. The payment already went through, so an email
// problem must not look like a failed purchase: the hourly job tries again.
async function welcomeMember(paid) {
    if (paid.metadata?.club !== "1") return;
    try {
        await confirmMembership(paid);
    } catch (error) {
        console.error("Membership emails delayed:", error.name);
    }
}
// Join from the Royal Club page: no booking and no sign-in code needed first.
async function joinClub(input, session) {
    // Check email delivery before taking a payment.
    required("RESEND_API_KEY");
    required("BOOKING_FROM_EMAIL");
    required("BOOKING_OWNER_EMAIL");
    const site = required("SITE_ORIGIN").replace(/\/$/, "");
    const { fullName, phone, email: address } = contact(input);
    const alreadyMember = () =>
        fail("This email already has an active Royal Club membership. Log in to see your member prices.", 409);
    if (await findSubscription(address)) alreadyMember();
    // One open checkout per email, so two tabs can't charge the same person twice.
    const joins = store("club-joins"),
        key = hash(address);
    const previous = await joins.get(key, { type: "json" });
    if (previous) {
        const path = "/checkout/sessions/" + encodeURIComponent(previous.checkoutId);
        if ((await stripe(path)).status === "open") await stripe(path + "/expire", {});
    }
    const checkout = await startClubCheckout({
        address,
        details: { name: fullName, phone, source: "website" },
        successUrl: site + "/royal-club?checkout={CHECKOUT_SESSION_ID}",
        cancelUrl: site + "/royal-club?cancelled=1#join",
        key: "join-" + hash(JSON.stringify([address, fullName, phone, previous?.checkoutId || "first"])),
    });
    await joins.setJSON(key, { checkoutId: checkout.id });
    // Remember this browser: once the payment is verified, member prices apply here right away.
    const headers = {};
    if (!session?.verified || session.email !== address) {
        const created = await newSession(address);
        session = created.session;
        headers["Set-Cookie"] = cookie(created.token);
    }
    const { id, ...data } = session;
    await store("sessions").setJSON(id, { ...data, checkoutId: checkout.id });
    return json({ checkoutUrl: checkout.url }, 200, headers);
}
function cookie(token) {
    return `noble_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
}
async function newSession(address, verified = false) {
    const token = randomBytes(32).toString("hex"),
        id = hash(token);
    const data = {
        email: address,
        verified,
        expires: Date.now() + 30 * 86400000,
    };
    await store("sessions").setJSON(id, data);
    return { session: { id, ...data }, token };
}
// Guests can't book evening/weekend times beyond the priority window; members can.
function checkPriority(date, slot, member) {
    if (!slot.custom && !member && !catalog.guestCanBook(date, slot.time, dateNow()))
        fail(
            `Evening and weekend times more than ${catalog.priorityWindowDays} days away are reserved for Royal Club members. Choose another time or join Royal Club.`,
        );
}
// What the browser gets back after a booking: never the full stored record.
const receiptFor = (record) => ({
    ...record.receipt,
    status: record.status,
    payment: record.payment?.method || "later",
    paymentStatus: record.payment?.status,
    amountPaid: record.payment?.status === "paid" ? record.payment.amount : undefined,
    manageUrl: canChange(record) ? manageUrl(record) : undefined,
});
async function startCheckout(id, record) {
    const site = siteOrigin() || fail(`Online booking setup is incomplete. Please call ${PHONE}.`, 503);
    const p = record.payment;
    if (p.checkoutId) {
        const existing = await stripe("/checkout/sessions/" + encodeURIComponent(p.checkoutId));
        if (existing.status === "open") return existing.url;
        if (existing.status === "complete") return null;
    }
    const attempt = (p.attempt || 0) + 1;
    const common = {
        "metadata[request]": id,
        "metadata[reference]": record.reference,
        // Stripe's minimum is 30 minutes; the time slot is held until then.
        expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
        success_url: site + "/booking?checkout={CHECKOUT_SESSION_ID}",
        cancel_url: site + "/booking?checkout_cancelled=" + record.reference,
    };
    const appointment = `${record.data.date} · ${record.data.slot.label} · ${record.reference}`;
    let session;
    if (p.method === "pay")
        session = await stripe(
            "/checkout/sessions",
            {
                ...common,
                mode: "payment",
                customer_email: record.data.contact.email,
                "line_items[0][price_data][currency]": "cad",
                "line_items[0][price_data][unit_amount]": String(p.amount),
                "line_items[0][price_data][product_data][name]": "Noble Detailing appointment (including 13% HST)",
                "line_items[0][price_data][product_data][description]": appointment,
                "line_items[0][quantity]": "1",
                "payment_intent_data[metadata][request]": id,
                "payment_intent_data[description]": appointment,
            },
            `booking-${id}-${attempt}`,
        );
    else {
        // A Stripe customer keeps the saved card so it can be charged after the detail.
        const customer =
            p.customer ||
            (
                await stripe(
                    "/customers",
                    {
                        email: record.data.contact.email,
                        name: record.data.contact.fullName,
                        phone: record.data.contact.phone,
                        "metadata[booking]": record.reference,
                    },
                    `customer-${id}`,
                )
            ).id;
        session = await stripe(
            "/checkout/sessions",
            {
                ...common,
                mode: "setup",
                currency: "cad",
                customer,
                "setup_intent_data[metadata][request]": id,
                "setup_intent_data[description]": appointment,
                "custom_text[submit][message]":
                    "Your card is charged after your detail. The $50 fee for same-day cancellation or no-show may also be charged to this card.",
            },
            `booking-${id}-${attempt}`,
        );
        p.customer = customer;
    }
    await saveRecord(id, (current) => ({
        ...current,
        payment: { ...current.payment, customer: p.customer, checkoutId: session.id, attempt },
    }));
    await store("holds").setJSON(id, { created: Date.now(), checkoutId: session.id });
    return session.url;
}
async function submit(kind, input, session) {
    // Check delivery configuration before taking any capacity.
    required("RESEND_API_KEY");
    required("BOOKING_FROM_EMAIL");
    required("BOOKING_OWNER_EMAIL");
    const key = text(input.idempotencyKey, 80);
    if (!/^[\w-]{10,80}$/.test(key))
        fail("Invalid request key. Reload and try again.");
    const records = store("requests"),
        id = hash(key),
        signature = hash(JSON.stringify(input));
    let record = await records.get(id, { type: "json" });
    if (record && (record.signature !== signature || record.kind !== kind))
        fail("This request changed. Please submit again.", 409);
    if (!record) {
        const data = kind === "quote" ? quote(input) : booking(input);
        const membershipActive =
            kind === "booking" && (await memberActive(session));
        if (
            membershipActive &&
            data.contact.email.toLowerCase() !== session.email
        )
            fail(
                "Use your verified membership email to receive the member discount.",
            );
        const reference = "ND-" + randomBytes(6).toString("hex").toUpperCase();
        let receipt = { reference },
            payment;
        if (kind === "booking") {
            checkPriority(data.date, data.slot, membershipActive);
            receipt = {
                reference,
                ...catalog.price(data.vehicles, data.location, membershipActive),
                membershipActive,
                pending: !!data.slot.custom,
            };
            // The client asked for "review and pay, or put a card on file".
            const method = paymentsEnabled() ? input.paymentMethod : "later";
            if (!["pay", "card", "later"].includes(method) || (paymentsEnabled() && method === "later"))
                fail("Choose to pay now or save a card on file.");
            // Starting estimates (boats) and unconfirmed custom times can't be charged up front.
            if (method === "pay" && (data.slot.custom || data.vehicles.some((car) => car.vehicleType === 5)))
                fail("Boat bookings and custom time requests need a card on file instead of paying now.");
            payment = { method };
            if (method === "pay") payment.amount = catalog.withTaxCents(receipt.total);
        }
        record = {
            reference,
            kind,
            signature,
            data,
            receipt,
            status: payment && payment.method !== "later" ? "awaiting_payment" : "confirmed",
            ...(payment ? { payment, manageToken: randomBytes(24).toString("hex") } : {}),
            created: new Date().toISOString(),
            notified: false,
        };
        await records.setJSON(id, record, { onlyIfNew: true });
        record = await records.get(id, { type: "json" });
        if (record.signature !== signature || record.kind !== kind)
            fail("Request changed. Please retry.", 409);
        if (record.manageToken)
            await store("manage").setJSON(hash(record.manageToken), { id });
    }
    if (["expired", "cancelled"].includes(record.status))
        fail("This booking is no longer active. Please start a new booking.", 409);
    if (kind === "booking" && !record.data.slot.custom)
        await reserve(
            store("slots"),
            record.data.slot.id,
            id,
            record.data.vehicles.length,
        );
    if (record.status === "awaiting_payment") {
        const checkoutUrl = await startCheckout(id, record);
        if (checkoutUrl) return json({ reference: record.reference, checkoutUrl });
        // Already paid in another tab: finish it now.
        const paid = await stripe("/checkout/sessions/" + encodeURIComponent((await getRecord(id)).payment.checkoutId));
        record = await confirmPayment(id, paid);
        return json(receiptFor(record));
    }
    if (kind === "booking" && !record.data.slot.custom)
        await addToDay(record.data.date, id);
    record = await notifyBooking(id, record);
    return json(kind === "booking" ? receiptFor(record) : record.receipt);
}
// Stripe webhook signature check (https://docs.stripe.com/webhooks#verify-manually).
function verifyStripe(raw, header, secret) {
    const parts = Object.fromEntries(
        (header || "").split(",").map((part) => part.split("=", 2)),
    );
    const signed = createHmac("sha256", secret).update(`${parts.t}.${raw}`).digest("hex");
    const given = Buffer.from(parts.v1 || "", "hex"),
        expected = Buffer.from(signed, "hex");
    if (
        !parts.t ||
        Math.abs(Date.now() / 1000 - Number(parts.t)) > 300 ||
        given.length !== expected.length ||
        !timingSafeEqual(given, expected)
    )
        fail("Invalid signature.", 400);
}
async function stripeWebhook(raw, signature) {
    verifyStripe(raw, signature, required("STRIPE_WEBHOOK_SECRET"));
    const event = JSON.parse(raw);
    const object = event.data?.object || {};
    const id = object.metadata?.request;
    if (object.object === "checkout.session" && object.metadata?.club === "1") {
        if (event.type === "checkout.session.completed") await confirmMembership(object);
        return json({ received: true });
    }
    if (!id || object.object !== "checkout.session") return json({ received: true });
    if (event.type === "checkout.session.completed") await confirmPayment(id, object);
    if (event.type === "checkout.session.expired") await expireHold(id);
    return json({ received: true });
}
// --- Reschedule and cancel (secure link from the confirmation and reminder emails) ---
async function managed(token) {
    if (!/^[a-f0-9]{48}$/.test(token || "")) fail("This link is not valid.", 404);
    const entry = await store("manage").get(hash(token), { type: "json" });
    const record = entry && (await getRecord(entry.id));
    if (!record || record.manageToken !== token) fail("This link is not valid.", 404);
    return { id: entry.id, record };
}
function manageView(record) {
    const d = record.data;
    return {
        reference: record.reference,
        status: record.status,
        date: d.date,
        slot: { id: d.slot.id, label: d.slot.label, custom: !!d.slot.custom },
        vehicles: d.vehicles.map(({ model, packageId, vehicleType }) => ({ model, packageId, vehicleType, addons: {} })),
        location: d.location,
        address: typeof d.address === "string" ? d.address : Object.values(d.address).filter(Boolean).join(", "),
        total: record.receipt.total,
        membershipActive: record.receipt.membershipActive,
        payment: paymentText(record),
        canChange: canChange(record),
        changeDeadline: changeDeadline(record),
    };
}
async function reschedule(input) {
    const { id, record } = await managed(input.token);
    if (!canChange(record))
        fail(`Online changes close 24 hours before your appointment. Please call ${PHONE}.`, 409);
    const date = validDate(input.date);
    const slot = catalog.slots(date).find((item) => item.id === input.slotId);
    if (!slot || pastSlot(date, slot.time)) fail("Choose an available future time.");
    if (slot.id === record.data.slot.id) fail("Choose a different time.");
    checkPriority(date, slot, record.receipt.membershipActive);
    checkMobileSeason(record.data.location, date);
    const slots = store("slots"),
        old = record.data;
    await reserve(slots, slot.id, id, old.vehicles.length);
    const updated = await saveRecord(id, (current) => ({
        ...current,
        data: { ...current.data, date, slot },
        reminders: {},
        rescheduled: (current.rescheduled || 0) + 1,
    }));
    await release(slots, old.slot.id, id);
    if (old.date !== date) {
        await removeFromDay(old.date, id);
        await addToDay(date, id);
    }
    const change = `Moved from ${old.date} ${old.slot.label} to ${date} ${slot.label}.`;
    const key = `reschedule-${id}-${updated.rescheduled}`;
    await sendMail(`Booking rescheduled · ${updated.reference}`, `${change}\n\n${describe(updated)}`, "owner-" + key, undefined, old.contact.email);
    await sendMail(
        `Your booking was rescheduled · ${updated.reference}`,
        `Hello ${old.contact.fullName},\n\nYour appointment is now ${date} at ${slot.label}.\n\n${describe(updated)}\n\n${changeNote(updated)}\n\nNoble Detailing`,
        "customer-" + key,
        old.contact.email,
    );
    return json(manageView(updated));
}
async function cancel(input) {
    const { id, record } = await managed(input.token);
    if (!canChange(record))
        fail(`Online cancellation closes 24 hours before your appointment. Please call ${PHONE}.`, 409);
    const p = record.payment || {};
    // Cancelled with enough notice: refund an online payment in full, automatically.
    if (p.method === "pay" && p.status === "paid" && p.paymentIntent)
        await stripe("/refunds", { payment_intent: p.paymentIntent, "metadata[request]": id }, "refund-" + id);
    const updated = await saveRecord(id, (current) => ({
        ...current,
        status: "cancelled",
        cancelled: new Date().toISOString(),
        payment: current.payment?.status === "paid" ? { ...current.payment, status: "refunded" } : current.payment,
    }));
    await release(store("slots"), record.data.slot.id, id);
    await removeFromDay(record.data.date, id);
    const refund = p.status === "paid" ? `\n\nYour payment of CAD $${(p.amount / 100).toFixed(2)} was refunded to your card. It can take 5–10 business days to appear.` : "";
    await sendMail(`Booking cancelled · ${record.reference}`, describe(updated), "owner-cancel-" + id, undefined, record.data.contact.email);
    await sendMail(
        `Your booking was cancelled · ${record.reference}`,
        `Hello ${record.data.contact.fullName},\n\nYour appointment on ${record.data.date} at ${record.data.slot.label} is cancelled.${refund}\n\nWe hope to see you again soon. Book any time at ${siteOrigin()}/booking\n\nNoble Detailing`,
        "customer-cancel-" + id,
        record.data.contact.email,
    );
    return json(manageView(updated));
}
export default async function handler(request, context) {
    try {
        const path = new URL(request.url).pathname.replace(/^\/api/, "") || "/";
        if (
            request.method !== "POST" &&
            !(request.method === "GET" && path === "/session")
        )
            return json({ error: "Method not allowed" }, 405);
        const origin = new URL(request.url).origin;
        if (path === "/stripe-webhook" && request.method === "POST")
            return await stripeWebhook(await request.text(), request.headers.get("stripe-signature"));
        if (request.method === "POST") {
            if (
                request.headers.get("origin") !== origin ||
                !request.headers
                    .get("content-type")
                    ?.startsWith("application/json")
            )
                fail("Invalid request origin.", 403);
            if (Number(request.headers.get("content-length") || 0) > 20000)
                fail("Request too large.", 413);
        }
        const raw = request.method === "POST" ? await request.text() : "{}";
        if (raw.length > 20000) fail("Request too large.", 413);
        let input;
        try {
            input = JSON.parse(raw);
        } catch {
            fail("Invalid request.");
        }
        if (!input || typeof input !== "object" || Array.isArray(input))
            fail("Invalid request.");
        const ip = context.ip || "unknown";
        await rateLimit("api:" + ip, 120, 60);
        const royalClubEnabled = process.env.ROYAL_CLUB_ENABLED === "true";
        let session = royalClubEnabled ? await getSession(request) : null;
        if (path === "/session" && request.method === "GET") {
            await refreshCheckout(session);
            return json({
                royalClubEnabled,
                paymentsEnabled: paymentsEnabled(),
                signedIn: !!session?.verified,
                membershipActive: await memberActive(session),
            });
        }
        if (path === "/session/logout") {
            if (session) await store("sessions").delete(session.id);
            return json({ signedIn: false }, 200, {
                "Set-Cookie": "noble_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
            });
        }
        if (!royalClubEnabled && (path.startsWith("/session/") || path.startsWith("/membership/") || path.startsWith("/account")))
            fail("Royal Club is temporarily unavailable. You can still book as a guest.", 503);
        if (path === "/session/code") {
            const address = email(input.email);
            await rateLimit("code:" + ip, 5, 600);
            await rateLimit("email:" + address, 3, 600);
            const code = String(randomInt(100000, 1000000)),
                codeId = hash(address);
            const codes = store("codes");
            const record = {
                digest: hash(address + code),
                expires: Date.now() + 600000,
                attempts: 0,
            };
            await codes.setJSON(codeId, record);
            await sendMail(
                "Your Noble Detailing sign-in code",
                `Your sign-in code is ${code}. It expires in 10 minutes. If you did not request it, ignore this email.`,
                randomBytes(16).toString("hex"),
                address,
            );
            return json({ sent: true });
        }
        if (path === "/session/verify") {
            await rateLimit("verify:" + ip, 10, 600);
            const address = email(input.email),
                codes = store("codes"),
                codeId = hash(address);
            const record = await codes.getWithMetadata(codeId, {
                type: "json",
            });
            if (
                !record ||
                record.data.expires < Date.now() ||
                record.data.attempts >= 5 ||
                record.data.used
            )
                fail("Invalid or expired code.");
            const matches = timingSafeEqual(
                Buffer.from(hash(address + text(input.code, 6))),
                Buffer.from(record.data.digest),
            );
            const changed = await codes.setJSON(
                codeId,
                {
                    ...record.data,
                    attempts: record.data.attempts + 1,
                    used: matches,
                },
                { onlyIfMatch: record.etag },
            );
            if (!changed.modified || !matches) fail("Invalid or expired code.");
            const created = await newSession(address, true);
            return json(
                {
                    signedIn: true,
                    membershipActive: await memberActive(created.session),
                },
                200,
                { "Set-Cookie": cookie(created.token) },
            );
        }
        if (path === "/account") {
            if (!session?.verified) fail("Please sign in again.", 401);
            return json({
                email: session.email,
                membership: membershipSummary(await memberSubscription(session)),
            });
        }
        if (path === "/account/cancel" || path === "/account/resume") {
            await rateLimit("membership-change:" + ip, 10, 3600);
            if (!session?.verified) fail("Please sign in again.", 401);
            const sub = await memberSubscription(session);
            if (!sub) fail("There is no active Royal Club membership on this email.", 404);
            const cancel = path === "/account/cancel";
            // Cancelling stops the renewal; benefits stay until the paid year ends.
            const updated = await stripe(
                "/subscriptions/" + encodeURIComponent(sub.id),
                { cancel_at_period_end: String(cancel) },
                `club-${cancel ? "cancel" : "resume"}-${sub.id}-${Date.now()}`,
            );
            const summary = membershipSummary(updated);
            const until = summary.periodEnd
                ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", month: "long", day: "numeric", year: "numeric" }).format(new Date(summary.periodEnd))
                : "the end of your paid year";
            const key = `club-${cancel ? "cancelled" : "resumed"}-${sub.id}-${summary.periodEnd}`;
            await sendMail(
                cancel ? "Your Royal Club membership is cancelled" : "Your Royal Club membership will renew",
                cancel
                    ? `Hello,\n\nYour Royal Club membership is cancelled and will not renew. You keep your member prices until ${until}. You will not be charged again.\n\nChanged your mind? Sign in at ${siteOrigin()}/booking and open My account.\n\nNoble Detailing`
                    : `Hello,\n\nYour Royal Club membership is active again and renews on ${until} for $16.95 including HST.\n\nNoble Detailing`,
                key + "-customer",
                session.email,
            );
            await sendMail(
                `Royal Club ${cancel ? "cancelled" : "renewal restored"} · ${session.email}`,
                `${session.email} ${cancel ? "cancelled their Royal Club membership. Member prices continue until" : "restored their Royal Club renewal. Next renewal:"} ${until}.`,
                key + "-owner",
                undefined,
                session.email,
            );
            return json({ email: session.email, membership: summary });
        }
        if (path === "/account/portal") {
            await rateLimit("portal:" + ip, 10, 3600);
            if (!session?.verified) fail("Please sign in again.", 401);
            const sub = await memberSubscription(session);
            if (!sub) fail("There is no active Royal Club membership on this email.", 404);
            const site = required("SITE_ORIGIN").replace(/\/$/, "");
            let portal;
            try {
                // Stripe's own page lets members update their card, see receipts and cancel renewal.
                portal = await stripe("/billing_portal/sessions", {
                    customer: sub.customer,
                    return_url: site + "/booking?account=1",
                });
            } catch {
                fail(`Membership settings are unavailable right now. Please call ${PHONE}.`, 502);
            }
            return json({ portalUrl: portal.url });
        }
        if (path === "/membership/checkout") {
            await rateLimit("checkout:" + ip, 8, 3600);
            // Members sign in first, so the payment is tied to a verified email
            // and the discount follows them to any later visit or device.
            if (!session?.verified)
                fail("Sign in with your email before joining Royal Club.", 401);
            const address = session.email;
            if (await memberActive(session))
                fail(
                    "Your membership is already active. Check membership payment to continue.",
                );
            if (session.checkoutId) {
                const existing = await stripe(
                    "/checkout/sessions/" +
                        encodeURIComponent(session.checkoutId),
                );
                if (existing.status === "open")
                    return json({ checkoutUrl: existing.url });
                if (existing.status === "complete") {
                    await refreshCheckout(session);
                    fail(
                        "Membership payment already completed. Check your membership payment below.",
                    );
                }
            }
            const site = required("SITE_ORIGIN").replace(/\/$/, "");
            const checkout = await startClubCheckout({
                address,
                successUrl: site + "/booking/payment-return.html",
                cancelUrl: site + "/booking/payment-return.html?cancelled=1",
                key: "club-" + session.id + "-" + (session.checkoutId || "first"),
            });
            await store("sessions").setJSON(session.id, {
                email: session.email,
                verified: session.verified,
                expires: session.expires,
                checkoutId: checkout.id,
            });
            return json({ checkoutUrl: checkout.url });
        }
        if (path === "/membership/join") {
            await rateLimit("checkout:" + ip, 8, 3600);
            return await joinClub(input, session);
        }
        if (path === "/membership/confirm") {
            const checkoutId = text(input.checkoutId, 200);
            if (!/^cs_\w+$/.test(checkoutId)) fail("Invalid payment reference.");
            const paid = await stripe("/checkout/sessions/" + encodeURIComponent(checkoutId));
            if (paid.metadata?.club !== "1") fail("Invalid payment reference.");
            if (paid.status !== "complete" || paid.payment_status !== "paid")
                fail("Payment is not complete yet.", 402);
            await welcomeMember(paid);
            return json({ active: true, email: paid.customer_email });
        }
        if (path === "/availability") {
            if (!/^\d{4}-\d{2}$/.test(input.month || ""))
                fail("Invalid month.");
            const dates = {},
                count = input.vehicles?.length || 1;
            if (!Number.isInteger(count) || count < 1 || count > catalog.slotCapacity)
                fail(`An appointment can take up to ${catalog.slotCapacity} vehicles.`);
            // Evening/weekend priority: members (or a member's booking being rescheduled) see every time.
            const managing = input.manageToken && (await managed(input.manageToken)).record;
            const member = managing
                ? managing.receipt.membershipActive
                : await memberActive(session);
            const place = managing ? managing.data.location : input.location;
            const today = dateNow();
            await Promise.all(
                Array.from({ length: 31 }, async (_, index) => {
                    const day = index + 1;
                    const date =
                        input.month + "-" + String(day).padStart(2, "0");
                    try {
                        validDate(date);
                    } catch {
                        return;
                    }
                    if (place === "mobile" && !catalog.mobileOn(date)) return;
                    const available = await Promise.all(
                        catalog.slots(date).map(async (slot) => {
                            if (pastSlot(date, slot.time)) return null;
                            if (!member && !catalog.guestCanBook(date, slot.time, today)) return null;
                            const existing =
                                (await store("slots").get(slot.id, {
                                    type: "json",
                                })) || {};
                            return Object.values(existing).reduce(
                                (a, b) => a + b,
                                0,
                            ) +
                                count <=
                                catalog.slotCapacity
                                ? slot
                                : null;
                        }),
                    );
                    // Keep the date selectable even if only custom-time requests remain.
                    dates[date] = available.filter(Boolean);
                }),
            );
            return json({ dates });
        }
        if (path === "/bookings/confirm") {
            const checkoutId = text(input.checkoutId, 200);
            if (!/^cs_\w+$/.test(checkoutId)) fail("Invalid payment reference.");
            const paid = await stripe("/checkout/sessions/" + encodeURIComponent(checkoutId));
            const record = await confirmPayment(paid.metadata?.request || "", paid);
            return json(receiptFor(record));
        }
        if (path === "/manage") return json(manageView((await managed(input.token)).record));
        if (path === "/manage/reschedule") {
            await rateLimit("manage:" + ip, 10, 600);
            return await reschedule(input);
        }
        if (path === "/manage/cancel") {
            await rateLimit("manage:" + ip, 10, 600);
            return await cancel(input);
        }
        if (path === "/bookings" || path === "/quotes") {
            await rateLimit("submit:" + ip, 15, 3600);
            return await submit(
                path === "/quotes" ? "quote" : "booking",
                input,
                session,
            );
        }
        return json({ error: "Not found" }, 404);
    } catch (error) {
        if (!error.status) console.error("Booking API failed:", error.name);
        return json(
            {
                error: error.status
                    ? error.message
                    : `We could not complete this request. Please try again or call ${PHONE}.`,
            },
            error.status || 503,
        );
    }
}
export const config = { path: "/api/*" };
