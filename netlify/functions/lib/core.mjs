// Shared by the booking API (api.mjs) and the hourly reminder job (reminders.mjs).
import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";
import {
    catalog,
    dateNow,
    fail,
    release,
    torontoEpoch,
    update,
} from "./rules.mjs";

export const PHONE = "+1 (613) 879-9461";
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const store = (name) =>
    getStore({
        name: `noble-${process.env.CONTEXT || "production"}-${name}`,
        consistency: "strong",
    });
export const json = (body, status = 200, headers = {}) =>
    new Response(JSON.stringify(body), {
        status,
        headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            ...headers,
        },
    });
export function required(name) {
    const value = process.env[name];
    if (!value || value.includes("replace_me"))
        fail(`Online booking setup is incomplete. Please call ${PHONE}.`, 503);
    return value;
}
// Public website origin for links in emails and Stripe return pages. Netlify sets URL automatically.
export const siteOrigin = () =>
    (process.env.SITE_ORIGIN || process.env.URL || "").replace(/\/$/, "");
export const paymentsEnabled = () =>
    process.env.BOOKING_PAYMENTS_ENABLED === "true";

export async function stripe(path, data, key) {
    const response = await fetch("https://api.stripe.com/v1" + path, {
        method: data ? "POST" : "GET",
        headers: {
            Authorization: "Bearer " + required("STRIPE_SECRET_KEY"),
            ...(key ? { "Idempotency-Key": key } : {}),
            ...(data
                ? { "Content-Type": "application/x-www-form-urlencoded" }
                : {}),
        },
        body: data ? new URLSearchParams(data) : undefined,
        signal: AbortSignal.timeout(12000),
    });
    const result = await response.json();
    if (!response.ok) {
        const error = result?.error || {};
        // Keep Stripe diagnostics useful without ever logging credentials or customer data.
        console.error(
            "Stripe API rejected request:",
            JSON.stringify({
                status: response.status,
                type: error.type,
                code: error.code,
                param: error.param,
                requestId: response.headers.get("request-id"),
            }),
        );
        fail(
            "Secure payment service is unavailable. Try again or call " + PHONE + ".",
            503,
        );
    }
    return result;
}
export async function sendMail(subject, message, key, recipient, replyTo) {
    const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
            Authorization: "Bearer " + required("RESEND_API_KEY"),
            "Content-Type": "application/json",
            "Idempotency-Key": key,
        },
        body: JSON.stringify({
            from: required("BOOKING_FROM_EMAIL"),
            to: [recipient || required("BOOKING_OWNER_EMAIL")],
            subject,
            text: message,
            ...(replyTo ? { reply_to: replyTo } : {}),
        }),
        signal: AbortSignal.timeout(12000),
    });
    if (!response.ok)
        fail(
            `Your request is saved, but email delivery is delayed. Please retry to finish sending it or call ${PHONE}.`,
            503,
        );
}

// --- Booking records -------------------------------------------------------

export const requests = () => store("requests");
export const getRecord = (id) => requests().get(id, { type: "json" });
export const saveRecord = (id, change) => update(requests(), id, change);
export const appointmentStart = (record) =>
    torontoEpoch(record.data.date, record.data.slot.time);
// Online reschedule/cancel is allowed until 24 hours before arrival (the cancellation policy).
export const CHANGE_NOTICE_MS = 24 * 3600000;
export const changeDeadline = (record) =>
    appointmentStart(record) - CHANGE_NOTICE_MS;
export const canChange = (record, now = Date.now()) =>
    record.kind === "booking" &&
    record.status === "confirmed" &&
    !record.data.slot.custom &&
    now <= changeDeadline(record);
export const manageUrl = (record) =>
    record.manageToken && siteOrigin()
        ? `${siteOrigin()}/booking?manage=${record.manageToken}`
        : "";
const torontoTime = (ms) =>
    new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Toronto",
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    }).format(new Date(ms));
export const money = (cents) => "CAD $" + (cents / 100).toFixed(2);
export function paymentText(record) {
    const p = record.payment || { method: "later" };
    if (p.method === "pay")
        return p.status === "paid"
            ? `Paid online: ${money(p.amount)} including HST.`
            : p.status === "refunded"
              ? `Refunded: ${money(p.amount)} including HST.`
              : `Online payment pending: ${money(p.amount)} including HST.`;
    if (record.status === "cancelled" && p.method !== "pay")
        return p.method === "card" ? "Cancelled. Nothing was charged to the card on file." : "Cancelled. Nothing is owed.";
    if (p.method === "card")
        return p.status === "card_saved"
            ? "Card on file. Charged after the detail (plus HST). The $50 same-day cancellation or no-show fee may be charged to this card."
            : "Card on file pending.";
    return "Service payment due after the job.";
}
export function describe(record) {
    const d = record.data;
    const result = [
        `Reference: ${record.reference}`,
        `Type: ${record.kind}`,
        `Status: ${record.status === "cancelled" ? "Cancelled" : d.slot?.custom ? "Custom time request — confirm with customer" : record.kind === "quote" ? "Quote request — contact customer" : "Reserved"}`,
        `Name: ${d.contact.fullName}`,
        `Phone: ${d.contact.phone}`,
        `Email: ${d.contact.email}`,
        `Location: ${d.location}`,
        `Address: ${typeof d.address === "string" ? d.address : Object.values(d.address).filter(Boolean).join(", ")}`,
        `Date: ${d.date}`,
        `Time (America/Toronto): ${d.slot?.label || d.time}`,
        `Notes: ${d.contact.notes || "None"}`,
    ];
    if (record.kind === "quote")
        result.push(
            `Vehicle: ${d.year} ${d.make} ${d.model} (${d.vehicleType})`,
            `Paint colour: ${d.colour}`,
            `Paint concerns: ${d.condition}`,
        );
    else {
        d.vehicles.forEach((car, i) =>
            result.push(
                `Car ${i + 1}: ${car.model} · ${catalog.vehicles[car.vehicleType][0]} · ${catalog.packages[car.packageId][0]}`,
            ),
        );
        record.receipt.lines.forEach(([label, amount]) =>
            result.push(`${label}: CAD $${amount}`),
        );
        result.push(
            `Service total before HST: CAD $${record.receipt.total}`,
            paymentText(record),
            "Membership is paid separately.",
            "Boat prices, if selected, are starting estimates depending on size.",
        );
    }
    return result.join("\n");
}
// Customer-facing note about changing the booking, with the secure link while it is allowed.
export function changeNote(record, now = Date.now()) {
    const link = manageUrl(record);
    if (link && canChange(record, now))
        return `Need to reschedule or cancel? Use this link until ${torontoTime(changeDeadline(record))}:\n${link}`;
    return `Need to make a change? Call ${PHONE}. Same-day cancellation or no-show: $50.`;
}

// --- Day index: booking ids per date, so reminders don't scan every booking --

export const addToDay = (date, id) =>
    update(store("days"), date, (ids = []) =>
        ids.includes(id) ? undefined : [...ids, id],
    );
export const removeFromDay = (date, id) =>
    update(store("days"), date, (ids) =>
        ids?.includes(id) ? ids.filter((value) => value !== id) : undefined,
    );
export const dayIds = async (date) =>
    (await store("days").get(date, { type: "json" })) || [];

// --- Confirmation and payment ------------------------------------------------

export async function notifyBooking(id, record) {
    if (record.notified) return record;
    const kind = record.kind;
    // Email provider idempotency prevents duplicate messages on immediate retries.
    await sendMail(
        `${kind === "quote" ? "Paint correction quote" : record.data.slot.custom ? "Custom booking time request" : "New booking"} · ${record.reference}`,
        describe(record),
        "owner-" + id,
        undefined,
        record.data.contact.email,
    );
    if (kind === "booking")
        await sendMail(
            `${record.data.slot.custom ? "Booking request received" : "Booking confirmed"} · ${record.reference}`,
            `Hello ${record.data.contact.fullName},\n\n${record.data.slot.custom ? "We received your requested arrival time and will contact you to confirm it." : "Your detailing appointment is confirmed."}\n\n${describe(record)}\n\n${changeNote(record)}\n\nQuestions? Reply to this email or call ${PHONE}.\n\nNoble Detailing`,
            "customer-" + id,
            record.data.contact.email,
        );
    return saveRecord(id, (current) => ({ ...current, notified: true }));
}
// Called by the return page, the Stripe webhook and the hourly sweep. Safe to repeat.
export async function confirmPayment(id, session) {
    let record = await getRecord(id);
    if (!record || session.metadata?.request !== id)
        fail("Payment does not match a booking.", 400);
    if (record.status === "confirmed") return notifyBooking(id, record);
    const p = record.payment;
    const ok =
        record.status === "awaiting_payment" &&
        p?.checkoutId === session.id &&
        session.status === "complete" &&
        (p.method === "pay"
            ? session.payment_status === "paid" &&
              session.amount_total === p.amount &&
              session.currency === "cad"
            : session.mode === "setup" && !!session.setup_intent);
    if (!ok) fail("Payment is not complete yet.", 402);
    record = await saveRecord(id, (current) =>
        current.status !== "awaiting_payment"
            ? undefined
            : {
                  ...current,
                  status: "confirmed",
                  payment: {
                      ...current.payment,
                      status: p.method === "pay" ? "paid" : "card_saved",
                      paymentIntent: session.payment_intent || undefined,
                      setupIntent: session.setup_intent || undefined,
                      customer: session.customer || current.payment.customer,
                  },
              },
    );
    await store("holds").delete(id);
    if (!record.data.slot.custom) await addToDay(record.data.date, id);
    return notifyBooking(id, record);
}
// An unpaid hold expired or was abandoned: free the time slot.
export async function expireHold(id) {
    const record = await saveRecord(id, (current) =>
        current?.status === "awaiting_payment"
            ? { ...current, status: "expired" }
            : undefined,
    );
    if (record?.status === "expired" && !record.data.slot.custom)
        await release(store("slots"), record.data.slot.id, id);
    await store("holds").delete(id);
}
// Finish or release unpaid holds whose checkout has ended (backup for the Stripe webhook).
export async function sweepHolds(now = Date.now()) {
    const { blobs } = await store("holds").list();
    for (const { key: id } of blobs) {
        const hold = await store("holds").get(id, { type: "json" });
        if (!hold || now - hold.created < 35 * 60000) continue;
        try {
            const session = await stripe(
                "/checkout/sessions/" + encodeURIComponent(hold.checkoutId),
            );
            if (session.status === "complete") await confirmPayment(id, session);
            else if (session.status === "expired" || now - hold.created > 2 * 3600000)
                await expireHold(id);
        } catch (error) {
            console.error("Hold sweep failed:", error.name);
        }
    }
}
export const tomorrow = () => {
    const date = new Date(dateNow() + "T12:00:00Z");
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
};
